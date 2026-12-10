"""Publish static data by reading existing artifacts, without executing source jobs.

Use the repository .venv; nbtlib counts the copied Sponge v3 model blocks.
"""
import argparse
import ast
import hashlib
import json
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

SITE = Path(__file__).resolve().parent
BOARD = {
    'board_run': ('运行控制', [448, 0], '分发启动与复位信号，控制整机运行。'),
    'board_phases': ('相位分发', [448, 96], '将八个相位信号分发至各模块。'),
    'board_operand': ('操作数通路', [448, 192], '在内存、立即数与键盘之间选择运算输入。'),
    'board_result': ('结果通路', [448, 288], '在加减、逻辑与移位结果之间选择输出。'),
}
WAITING = '尚未在整机上运行'
# Whole-machine programs and the goal card each one completes. calc_dec2 is the
# faster calculator ROM (decimal conversion in hardware); it counts toward calc.
PROGRAM_GOALS = {'mul': 'mul', 'fact': 'fact', 'calc': 'calc', 'calc_dec2': 'calc'}
# Judge outcomes that are not a verdict on the module: a dry run executes no
# case, an infrastructure error means the server, not the module, failed.
NOT_A_RESULT = ('DRY_RUN', 'INFRA_ERROR')


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def phase_rt(repo):
    # Parse the constant without importing or executing the harness.
    tree = ast.parse((repo / 'harness/constants.py').read_text(encoding='utf-8'))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == 'PHASE_RT' for t in node.targets
        ):
            value = ast.literal_eval(node.value)
            if isinstance(value, int) and value > 0:
                return value
    raise ValueError('harness/constants.py 缺少有效的 PHASE_RT')


# Newest whole-machine report first: the colour rebuild with the decimal converter.
REPORTS = ('codex-out/site-data/MODULES-A-BOARD-REPORT.md', 'MODULES-A-BOARD-REPORT.md')
STATISTICS = 'codex-out/site-data/machine-statistics.json'


def board_report(repo):
    return next(rel for rel in REPORTS if (repo / rel).is_file())


def floor_plan(repo):
    # The allowed report snapshot is already machine-local: +3000 X/Z is absent.
    report = (repo / board_report(repo)).read_text(encoding='utf-8')
    section = report.split('### Real-size floor plan', 1)[1].split('\n### ', 1)[0]
    rows = {}
    for line in section.splitlines():
        cols = [c.strip() for c in line.strip().strip('|').split('|')]
        if len(cols) >= 4 and cols[1].startswith('[') and cols[2].startswith('['):
            rows[cols[0]] = {'origin': json.loads(cols[2]), 'size': json.loads(cols[1]),
                             'rotation': int(cols[3])}
    if not rows:
        raise ValueError('Real-size floor plan 没有有效的模块坐标')
    return rows


def hardware_program(event):
    """Only accept whole-machine events with explicit hardware provenance."""
    if event.get('kind') != 'program':
        return False
    if event.get('slot_id') not in (None, 'machine', 'board', 'cpu', 'whole_machine'):
        return False
    actor = str(event.get('actor', '')).lower()
    detail = event.get('detail')
    if not isinstance(detail, dict) or detail.get('program') not in PROGRAM_GOALS:
        return False
    evidence = str(event.get('evidence', detail.get('evidence', ''))).lower()
    if ('emulat' in actor or 'simulat' in actor
            or evidence in ('emulator', 'simulation', 'reference', 'offline')):
        return False
    # Legacy documented harness events use slot_id=null and actor=harness.
    return evidence in ('server', 'live', 'hardware') or actor == 'harness'


def filtered_events(path):
    good, dropped = [], 0
    if not path.exists():
        return good, dropped
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        if not line.strip():
            continue
        try:
            event = json.loads(line)
            if not isinstance(event, dict):
                raise ValueError('事件不是对象')
        except ValueError:
            print(f'events.jsonl 第 {number} 行不是合法事件，跳过')
            dropped += 1
            continue
        sid = str(event.get('slot_id') or '')
        detail = event.get('detail') if isinstance(event.get('detail'), dict) else {}
        if (sid in ('emulator', 'not1') or sid.startswith(('example_', 'wire1'))
                or (event.get('kind') == 'program' and not hardware_program(event))
                or str(detail.get('status', '')).upper() in NOT_A_RESULT
                or str(detail.get('evidence', '')).lower() == 'dry-run'):
            dropped += 1
            continue
        good.append(event)
    return good, dropped


def model_blocks(path):
    import nbtlib
    root = nbtlib.load(str(path))
    root = root.get('Schematic', root)
    blocks = root['Blocks']
    palette = {int(v): k.split('[', 1)[0] for k, v in blocks['Palette'].items()}
    air = {'minecraft:air', 'minecraft:cave_air', 'minecraft:void_air'}
    import numpy as np
    data = np.asarray(blocks['Data']).view(np.uint8)
    air_ids = [v for v, name in palette.items() if name in air]
    if len(palette) <= 128:  # every index fits in one VarInt byte: just tally the bytes
        if int(root['Width']) * int(root['Height']) * int(root['Length']) != data.size:
            raise ValueError(f'{path}: 方块数组尺寸不符')
        tally = np.bincount(data, minlength=256)
        if tally[128:].any():
            raise ValueError(f'{path}: 无效的方块 VarInt')
        return int(data.size - sum(int(tally[v]) for v in air_ids))
    ends = np.flatnonzero((data & 128) == 0)  # VarInt: the last byte of each value has no high bit
    if data.size and (ends.size == 0 or ends[-1] != data.size - 1):
        raise ValueError(f'{path}: 无效的方块 VarInt')
    starts = np.concatenate(([0], ends[:-1] + 1)) if ends.size else ends
    if ends.size and (ends - starts).max() > 4:
        raise ValueError(f'{path}: 无效的方块 VarInt')
    if ends.size != int(root['Width']) * int(root['Height']) * int(root['Length']):
        raise ValueError(f'{path}: 方块数组尺寸不符')
    pos = np.arange(data.size) - np.repeat(starts, ends - starts + 1)
    values = np.add.reduceat((data & 127).astype(np.int64) << (7 * pos), starts) if ends.size else ends
    count = int(values.size - np.isin(values, air_ids).sum())
    return count


def tested_copy(out, sid, digest):
    """Where a tested model is kept by fingerprint; --clean never removes these."""
    safe = ''.join(c for c in str(digest or '') if c in '0123456789abcdef')
    return out / 'model-archive' / f'{sid}-{safe or "none"}.schem'


def clean_outputs(out):
    # Verify absolute targets before any deletion; never follow a redirection.
    targets = [out / 'data/events.jsonl'] + [out / p for p in
               ('data/judge', 'models', 'data/reports', 'data/cells')]
    for path in targets:
        junction = getattr(path, 'is_junction', lambda: False)()
        if not path.resolve().is_relative_to(out) or path.is_symlink() or junction:
            raise ValueError(f'拒绝清理重定向路径：{path}')
    for path in targets:
        if path.is_dir():
            shutil.rmtree(path)
        elif path.exists():
            path.unlink()


def update_machine(machine, layout, events, source='MODULES-A-BOARD-REPORT.md'):
    machine['slots'] = [s for s in machine['slots']
                        if s['id'] != 'board' and not s['id'].startswith('cell_')]
    ids = {s['id'] for s in machine['slots']}
    for sid, (name, at, blurb) in BOARD.items():
        if sid not in ids:
            machine['slots'].append({'id': sid, 'name': name, 'at': at,
                                     'size': [68, 32, 64], 'blurb': blurb})
    for slot in machine['slots']:
        # A module newer than the report's floor plan keeps the placement
        # recorded in machine.json (see its real.note).
        if slot['id'] in layout:
            slot['real'] = layout[slot['id']]
        elif not (slot.get('real') or {}).get('origin'):
            raise ValueError(f"{slot['id']} 在 floor plan 里没有坐标，machine.json 也没有 real")
        slot.pop('claim_url', None)
    machine['real_source'] = source + '#real-size-floor-plan'
    machine['real_offset'] = [0, 0, 0]
    machine['cells'] = {k: ('board_operand' if v == 'board' else v)
                        for k, v in machine.get('cells', {}).items()}
    people = machine.setdefault('people', {})
    for actor in sorted({e['actor'] for e in events if e.get('actor')}):
        people.setdefault(actor, {'name': actor})
    for phase in machine.get('phases', []):
        if phase['label'] == '拼装':
            phase['planned'] = not any(e.get('kind') == 'integrated' for e in events)
        elif phase['label'] == '跑通程序':
            phase['planned'] = not any(hardware_program(e) for e in events)
        else:
            phase.setdefault('planned', False)
    for goal in machine.get('goals', []):
        goal['needs'] = list(dict.fromkeys(goal['needs'] + list(BOARD)))


def last_verdict(runs, judge):
    """A dry run (nothing executed) is not a verdict: fall back to the newest run
    that actually ran cases, so a module never loses its last real result."""
    if judge is None or (judge.get('status') not in NOT_A_RESULT and judge.get('cases_run', 1)):
        return judge
    real = []
    for summary in runs.glob('*/summary.json'):
        try:
            run = read_json(summary)
        except (OSError, ValueError):
            continue
        if isinstance(run, dict) and run.get('status') not in (None, *NOT_A_RESULT) and run.get('cases_run', 1):
            real.append((iso_instant(run.get('ran_at')) or datetime.min.replace(tzinfo=timezone.utc), run))
    return max(real, key=lambda r: r[0])[1] if real else judge


def iso_instant(value):
    """Parse an ISO time using the site's convention: zone-less means UTC."""
    if not isinstance(value, str) or 'T' not in value:
        return None
    try:
        instant = datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError:
        return None
    return instant if instant.tzinfo is not None else instant.replace(tzinfo=timezone.utc)


def detail_finished_at(detail):
    for key in ('finished_at', 'completed_at', 'ran_at', 'ended_at'):
        instant = iso_instant(detail.get(key))
        if instant is not None:
            return instant
    return None


def supplement_program_times(events, path):
    """Enrich output events only; malformed or absent editorial data is optional."""
    try:
        times = read_json(path)
    except (OSError, ValueError):
        return
    if not isinstance(times, dict):
        return
    for event in events:
        if not hardware_program(event):
            continue
        detail = event['detail']
        value = times.get(detail['program'])
        if detail_finished_at(detail) is None and iso_instant(value) is not None:
            detail['finished_at'] = value


def program_finished_at(event):
    """Use the first valid completion time, falling back to the event timestamp."""
    instant = detail_finished_at(event.get('detail') or {})
    if instant is None:
        instant = iso_instant(event.get('ts'))
    if instant is not None:
        return instant
    raise ValueError('program 事件缺少有效的 ISO 时间')


def program_date(event):
    return program_finished_at(event).astimezone(timezone(timedelta(hours=8))).date().isoformat()


def update_milestones(out, events):
    texts = {
        'mul': ('以循环计算 6×7', '将 6 累加 7 次，使 A 寄存器得到 42。下方可逐步回放程序，观察内存与寄存器的变化。',
                ['机器以加法与跳转实现乘法：每轮累加一个 6，直至乘数减为 0。', '整机运行依赖时钟、控制、存储与运算通路的协同。'],
                ['RAM[0] 存 6，RAM[1] 存 7，RAM[2] 保存累加结果。', '下方回放展示程序的逐条执行，整机结果以实际运行记录为准。']),
        'fact': ('以同一组模块计算 5!', '程序以嵌套循环计算 1×2×3×4×5，目标结果为 120。下方可逐步回放。',
                 ['更换程序，同一组运算与存储模块即可完成另一种计算。'],
                 ['外层由 5 递减至 1，内层以重复加法实现乘法。', '回放中可观察因子、内层计数与累乘结果的变化。']),
        'calc': ('计算器：把结果送到数码管', '整机已用键盘按出算式，把答案亮在数码管上。下方回放的是较早的一段显示程序：把 12+34 的结果拆成十位和个位。',
                 ['键盘与数码管用于输入算式、读取十进制结果。',
                  '快速版改由十进制转换模块直接拆出百、十、个位，同一道 7×6 执行的指令约少一半。'],
                 ['程序反复减去 10 以得到十位，余数即为个位。', '此回放展示显示转换；整机上用键盘按出的算式见运行记录。']),
    }
    for gid, text in texts.items():
        path = out / 'data/milestones' / f'{gid}.json'
        source = path if path.exists() else SITE / 'data/milestones' / f'{gid}.json'
        milestone = read_json(source)
        completed = [e for e in events if hardware_program(e) and PROGRAM_GOALS[e['detail']['program']] == gid]
        latest = completed[-1] if completed else None
        milestone.update(status='已在整机上运行通过' if latest else WAITING,
                         completed=bool(latest), date=program_date(latest) if latest else None,
                         hardware_run=latest, authors=[])
        # Preserve program, RAM, watch, readout and ladder for the JS replay.
        milestone['title'], milestone['lede'], milestone['why'], milestone['how'] = text
        write_json(path, milestone)


def schem_size(path):
    """Width × height × length of a schematic, in blocks."""
    import nbtlib
    root = nbtlib.load(str(path))
    root = root.get('Schematic', root)
    return [int(root['Width']), int(root['Height']), int(root['Length'])]


def whole_machine(repo):
    """Size of the whole assembled machine, from its exported schematic and offline audit."""
    info = {}
    stats = repo / STATISTICS
    if stats.is_file():
        new = read_json(stats).get('new') or {}
        if new.get('non_air_blocks'):
            info['blocks'] = int(new['non_air_blocks'])
            info['size'] = list(new['board_frame_size'])
            if new.get('occupied_size'):
                info['occupied'] = list(new['occupied_size'])
            report = (repo / board_report(repo)).read_text(encoding='utf-8')
            import re
            m = re.search(r'(\d+)/(\d+) connected isolated sink bits', report)
            if m:
                info['signal_lines'], info['signal_lines_connected'] = int(m.group(2)), int(m.group(1))
            info['source'] = STATISTICS
            return info
    schem, audit = repo / 'machine.schem', repo / 'machine.offline-check.json'
    if schem.is_file():
        try:
            info['blocks'] = model_blocks(schem)
            info['size'] = schem_size(schem)
        except Exception as e:  # an unreadable export just leaves the number out
            print(f'整机方块数读不出来：{e}')
    if audit.is_file():
        c = read_json(audit).get('connectivity', {})
        if c.get('sink_bits') is not None:
            info['signal_lines'] = c['sink_bits']
            info['signal_lines_connected'] = c.get('connected_isolated_sink_bits')
    return info


# Newest whole-machine layout first: the colour rebuild with the decimal
# converter, then the original board layout.
LAYOUTS = ('codex-out/site-data/layout.board.json', 'layout.board.json')


ADDRESS_PINS = ('ADDR', 'TARGET')


def module_links(repo, ids):
    """Module-to-module connections, read from the real netlist of the newest layout.

    One entry per (source module, sink module): the nets between them, their
    total bits, and 'data' when any net is 4 bits or wider, else 'ctrl'.
    'role' adds what the wires carry, read from the pins they end on: 'addr'
    when a wide net ends on an address pin (ADDR, or the jump TARGET of the
    program counter), else the same as 'kind'.
    """
    for rel in LAYOUTS:
        path = repo / rel
        if not path.is_file():
            continue
        nets = read_json(path).get('nets') or []
        found = {n['source'].split('.')[0] for n in nets} | {
            k.split('.')[0] for n in nets for k in n['sinks']}
        if not set(ids) <= found:
            continue
        pairs = {}
        for n in nets:
            a = n['source'].split('.')[0]
            for b in dict.fromkeys(k.split('.')[0] for k in n['sinks']):
                if a == b or a not in ids or b not in ids:
                    continue
                e = pairs.setdefault((a, b), {'from': a, 'to': b, 'bits': 0, 'nets': [], 'widest': 0, 'addr': False})
                e['bits'] += int(n.get('width', 1))
                e['widest'] = max(e['widest'], int(n.get('width', 1)))
                e['nets'].append(n['id'])
                if int(n.get('width', 1)) >= 4 and any(
                        k.split('.')[0] == b and k.split('.')[-1] in ADDRESS_PINS for k in n['sinks']):
                    e['addr'] = True
        links = []
        for e in pairs.values():
            e['kind'] = 'data' if e.pop('widest') >= 4 else 'ctrl'
            e['role'] = 'addr' if e.pop('addr') else e['kind']
            links.append(e)
        links.sort(key=lambda e: (e['from'], e['to']))
        return links, rel
    return None, None


def sync(repo, out, clean=False):
    repo, out = Path(repo).resolve(), Path(out).resolve()
    if out == repo or repo.is_relative_to(out):
        raise ValueError('输出目录必须与源仓库分离，或位于源仓库的子目录')
    machine_path = out / 'data/machine.json'
    machine = read_json(machine_path if machine_path.exists() else SITE / 'data/machine.json')
    rt, layout = phase_rt(repo), floor_plan(repo)
    events, dropped = filtered_events(repo / 'events.jsonl')
    supplement_program_times(events, out / 'data/program_times.json')
    update_machine(machine, layout, events, board_report(repo))
    links, links_source = module_links(repo, [s['id'] for s in machine['slots']])
    if links:
        machine['links'], machine['links_source'] = links, links_source
        # the data connections double as the simple bus list (night view, real layout)
        machine['buses'] = [[e['from'], e['to']] for e in links if e['kind'] == 'data']
    if clean:
        clean_outputs(out)
    for folder in ('data/judge', 'data/cells', 'data/reports', 'models'):
        (out / folder).mkdir(parents=True, exist_ok=True)
    write_json(machine_path, machine)
    index, provisional_count = {}, 0
    for slot in machine['slots']:
        sid = slot['id']
        latest = repo / 'runs' / sid / 'latest.json'
        judge = last_verdict(repo / 'runs' / sid, read_json(latest) if latest.exists() else None)
        model = out / 'models' / f'{sid}.schem'
        # Withdraw stale data even without --clean, including old b64 variants.
        model.unlink(missing_ok=True)
        model.with_suffix('.schem.b64.txt').unlink(missing_ok=True)
        target_judge = out / 'data/judge' / f'{sid}.json'
        target_judge.unlink(missing_ok=True)
        accepted = repo / 'modules' / sid / 'accepted/module.schem'
        candidate = repo / 'modules' / sid / 'module.schem'
        selected, provisional, model_bytes = None, False, None
        if accepted.exists():
            selected = accepted
        elif judge and judge.get('status') == 'PASS' and candidate.exists():
            # Hash and publish one byte snapshot: source jobs may replace the
            # module while sync is running.
            model_bytes = candidate.read_bytes()
            actual = hashlib.sha256(model_bytes).hexdigest()
            kept = tested_copy(out, sid, judge.get('artifact_sha256'))
            if actual == judge.get('artifact_sha256'):
                selected, provisional = candidate, True
                if not kept.exists():
                    kept.parent.mkdir(parents=True, exist_ok=True)
                    kept.write_bytes(model_bytes)
            elif kept.is_file() and sha256(kept) == judge.get('artifact_sha256'):
                # The module was edited after its test. Keep showing the version
                # that was tested, never the untested new file.
                model_bytes = kept.read_bytes()
                selected, provisional = kept, True
                print(f'{sid}: 文件已改、还没重新测，继续展示上次测过的模型（{judge.get("artifact_sha256")[:12]}）')
            else:
                print(f'{sid}: SHA256 不一致，不拷模型（判分 {judge.get("artifact_sha256")}；文件 {actual}）')
        else:
            print(f'{sid}: 无 accepted 模型且缺少 PASS/匹配产物，不拷模型')
        blocks = 0
        if selected:
            model.write_bytes(model_bytes if provisional else selected.read_bytes())
            blocks = model_blocks(model)
        if judge:
            judge.update(provisional=provisional, phase_rt=rt, budget_provisional=True)
            write_json(target_judge, judge)
        provisional_count += provisional
        index[sid] = {'judge': bool(judge), 'model': selected is not None,
                      'report': (out / f'data/reports/{sid}.json').is_file(), 'model_blocks': blocks}
    for latest in sorted((repo / 'runs').glob('cell_*/latest.json')):
        judge = read_json(latest)
        judge.update(phase_rt=rt, budget_provisional=True, provisional=False)
        write_json(out / 'data/cells' / f'{latest.parent.name}.json', judge)
    (out / 'data/events.jsonl').write_text(
        ''.join(json.dumps(e, ensure_ascii=False) + '\n' for e in events), encoding='utf-8', newline='\n')
    update_milestones(out, events)
    write_json(out / 'data/index.json', {
        'slots': index, 'machine': whole_machine(repo),
        'generated_at': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')})
    print(f'同步完成：{len(index)} 槽；judge {sum(v["judge"] for v in index.values())}；'
          f'模型 {sum(v["model"] for v in index.values())}（provisional {provisional_count}）；'
          f'报告 {sum(v["report"] for v in index.values())}')
    print(f'事件：保留 {len(events)}，过滤/跳过 {dropped}；整机 program {sum(hardware_program(e) for e in events)}')
    print(f'模型非空气方块：{sum(v["model_blocks"] for v in index.values())}；phase_rt={rt}；输出 {out}')
    return index


def main():
    parser = argparse.ArgumentParser(description='把真实判分、模型和事件同步到静态站点（不连接服务器）')
    parser.add_argument('repo', nargs='?', type=Path, default=SITE.parent, help='只读源仓库路径')
    parser.add_argument('--out', type=Path, default=SITE, help='输出目录，默认 sync.py 所在目录')
    parser.add_argument('--clean', action='store_true', help='先清理 events、judge、models、reports、cells')
    args = parser.parse_args()
    sync(args.repo, args.out, args.clean)


if __name__ == '__main__':
    main()
