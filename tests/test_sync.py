import importlib.util
import json
import sys
from pathlib import Path

import nbtlib
import pytest

spec = importlib.util.spec_from_file_location('site_sync', Path(__file__).parents[1] / 'sync.py')
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


def schematic(path, solid=2):
    path.parent.mkdir(parents=True, exist_ok=True)
    tags = nbtlib.tag
    nbtlib.File({'Schematic': tags.Compound({
        'Version': tags.Int(3), 'Width': tags.Short(3),
        'Height': tags.Short(1), 'Length': tags.Short(1),
        'Blocks': tags.Compound({'Palette': tags.Compound({
            'minecraft:air': tags.Int(0), 'minecraft:stone': tags.Int(1)}),
            'Data': tags.ByteArray([1] * solid + [0] * (3 - solid))})
    })}).save(str(path), gzipped=True)


@pytest.fixture
def workspace(tmp_path):
    repo, out = tmp_path / 'repo', tmp_path / 'out'
    (repo / 'harness').mkdir(parents=True)
    (repo / 'harness/constants.py').write_text('PHASE_RT = 256\nraise RuntimeError("must not execute")\n', encoding='utf-8')
    ids = ['arithmetic', 'clock'] + list(sync.BOARD)
    (repo / 'MODULES-A-BOARD-REPORT.md').write_text(
        '### Real-size floor plan\n' + '\n'.join(
            f'| {sid} | [3, 1, 1] | [{i * 20}, 8, 10] | 0 | 2 | - |'
            for i, sid in enumerate(ids)), encoding='utf-8')
    machine = {'claim_url': 'https://example.invalid/claim',
               'slots': [{'id': s, 'size': [1, 1, 1], 'at': [i, 0]} for i, s in enumerate(ids[:2])],
               'phases': [{'date': '2026-12-07', 'label': '拼装'},
                          {'date': '2026-12-09', 'label': '跑通程序'}],
               'people': {
                   'cogito': {'name': 'cogito', 'agent': False, 'role': '发起人，定规格和验收'},
                   'claude': {'name': 'Claude', 'agent': True, 'role': '设计与验收'},
                   'codex': {'name': 'codex', 'agent': True, 'role': '写生成器和判分机'}},
               'goals': [{'id': 'mul', 'needs': ['arithmetic']}],
               'cells': {'mux2': 'board'}}
    sync.write_json(out / 'data/machine.json', machine)
    model = repo / 'modules/arithmetic/module.schem'
    schematic(model)
    sync.write_json(repo / 'runs/arithmetic/latest.json', {
        'slot_id': 'arithmetic', 'status': 'PASS', 'artifact_sha256': sync.sha256(model),
        'block_count': 999, 'budget_rt': {'Y': 16}, 'max_latency_rt': {'Y': 134}})
    return repo, out


def test_pass_hash_fallback_and_index(workspace):
    repo, out = workspace
    result = sync.sync(repo, out)
    judge = sync.read_json(out / 'data/judge/arithmetic.json')
    assert judge['provisional'] is True
    assert judge['phase_rt'] == 256 and judge['budget_provisional'] is True
    assert judge['budget_rt'] == {'Y': 16}  # Preserve historical measurement context.
    assert (out / 'models/arithmetic.schem').read_bytes() == (repo / 'modules/arithmetic/module.schem').read_bytes()
    assert result['arithmetic'] == {'judge': True, 'model': True, 'report': False, 'model_blocks': 2}
    assert result['clock'] == {'judge': False, 'model': False, 'report': False, 'model_blocks': 0}
    index = sync.read_json(out / 'data/index.json')
    assert index['slots'] == result and index['generated_at'].endswith('Z')
    assert b'\r' not in (out / 'data/index.json').read_bytes()


@pytest.mark.parametrize('status,hash_value', [('FAIL', None), ('PASS', 'mismatch'), ('PASS', None)])
def test_reject_unverified_fallback(workspace, status, hash_value, capsys):
    repo, out = workspace
    sync.write_json(repo / 'runs/arithmetic/latest.json', {'status': status, 'artifact_sha256': hash_value})
    stale = out / 'models/arithmetic.schem'
    schematic(stale)
    stale.with_suffix('.schem.b64.txt').write_text('obsolete', encoding='utf-8')
    result = sync.sync(repo, out)
    assert not result['arithmetic']['model'] and result['arithmetic']['model_blocks'] == 0
    assert not stale.exists() and not stale.with_suffix('.schem.b64.txt').exists()
    if status == 'PASS':
        assert 'SHA256' in capsys.readouterr().out


def test_accepted_takes_priority(workspace):
    repo, out = workspace
    accepted = repo / 'modules/arithmetic/accepted/module.schem'
    schematic(accepted, solid=1)
    result = sync.sync(repo, out)
    assert result['arithmetic']['model_blocks'] == 1
    assert (out / 'models/arithmetic.schem').read_bytes() == accepted.read_bytes()
    assert sync.read_json(out / 'data/judge/arithmetic.json')['provisional'] is False


def test_missing_judge_never_uses_unaccepted_model(workspace):
    repo, out = workspace
    (repo / 'runs/arithmetic/latest.json').unlink()
    sync.write_json(out / 'data/judge/arithmetic.json', {'status': 'PASS'})
    result = sync.sync(repo, out)
    assert not result['arithmetic']['model'] and not result['arithmetic']['judge']
    assert not (out / 'data/judge/arithmetic.json').exists()


def test_clean_clears_all_generated_trees_and_keeps_editorial_inputs(workspace):
    repo, out = workspace
    sync.write_json(out / 'data/reports/custom.json', {'title': '真实报告'})
    sync.write_json(out / 'data/cells/obsolete.json', {})
    sync.write_json(out / 'data/judge/obsolete.json', {})
    schematic(out / 'models/obsolete.schem')
    for gid in ('mul', 'fact', 'calc'):
        sync.write_json(out / f'data/milestones/{gid}.json', {
            'program': f'{gid}: HLT', 'ram_init': {'0': 6}})
    sync.sync(repo, out, clean=True)
    for name in ('data/reports/custom.json', 'data/cells/obsolete.json',
                 'data/judge/obsolete.json', 'models/obsolete.schem'):
        assert not (out / name).exists()
    assert sync.read_json(out / 'data/machine.json')['claim_url'] == 'https://example.invalid/claim'
    for gid in ('mul', 'fact', 'calc'):
        m = sync.read_json(out / f'data/milestones/{gid}.json')
        assert m['program'] == f'{gid}: HLT' and m['ram_init'] == {'0': 6}
        assert m['status'] == sync.WAITING and m['completed'] is False and m['date'] is None


def test_incremental_report_and_cells(workspace):
    repo, out = workspace
    sync.write_json(out / 'data/reports/arithmetic.json', {'title': '真实报告'})
    sync.write_json(repo / 'runs/cell_mux2/latest.json', {'status': 'PASS'})
    result = sync.sync(repo, out)
    assert result['arithmetic']['report'] is True
    assert sync.read_json(out / 'data/cells/cell_mux2.json')['phase_rt'] == 256
    assert 'cell_mux2' not in result


@pytest.mark.parametrize('sid', ['emulator', 'example_wire', 'example_not1', 'wire1', 'wire1_bad', 'not1'])
def test_excluded_slots(tmp_path, sid):
    path = tmp_path / 'events.jsonl'
    path.write_text(json.dumps({'kind': 'pass', 'slot_id': sid}) + '\n', encoding='utf-8')
    assert sync.filtered_events(path) == ([], 1)


def test_program_provenance_and_bad_json(workspace, capsys):
    repo, out = workspace
    hardware = {'kind': 'program', 'slot_id': None, 'actor': 'harness',
                'ts': '2026-12-05T01:00:00Z', 'detail': {'program': 'mul', 'result': 42}}
    events = [hardware,
              dict(hardware, slot_id='emulator', actor='python-emulator'),
              dict(hardware, actor='python-emulator'),
              dict(hardware, evidence='offline'),
              dict(hardware, actor='unknown'),
              dict(hardware, slot_id='arithmetic'),
              {'kind': 'pass', 'slot_id': 'cell_mux2', 'actor': 'codex'}]
    (repo / 'events.jsonl').write_text('\n'.join(json.dumps(e) for e in events) + '\ninvalid\n[]\n', encoding='utf-8')
    kept, dropped = sync.filtered_events(repo / 'events.jsonl')
    assert kept == [hardware, events[-1]] and dropped == 7
    assert '合法事件' in capsys.readouterr().out
    sync.sync(repo, out)
    machine = sync.read_json(out / 'data/machine.json')
    assert set(machine['people']) == {'cogito', 'claude', 'codex', 'harness'}
    assert machine['phases'][0]['planned'] is True and machine['phases'][1]['planned'] is False
    assert sync.read_json(out / 'data/milestones/mul.json')['completed'] is True
    assert sync.read_json(out / 'data/milestones/fact.json')['completed'] is False


@pytest.mark.parametrize('clean', [False, True])
def test_people_preserved_and_new_actors_appended(workspace, clean):
    repo, out = workspace
    machine_path = out / 'data/machine.json'
    machine = sync.read_json(machine_path)
    # Existing entries, including extension fields and incomplete entries,
    # remain editorial data even when their actor appears in new events.
    machine['people']['codex']['hidden'] = False
    machine['people']['guest'] = {}
    original = machine['people']
    sync.write_json(machine_path, machine)
    events = [{'kind': 'pass', 'slot_id': 'arithmetic', 'actor': actor}
              for actor in ('codex', 'guest', 'new_actor', 'new_actor')]
    events.append({'kind': 'pass', 'slot_id': 'emulator', 'actor': 'filtered_actor'})
    (repo / 'events.jsonl').write_text(
        ''.join(json.dumps(event) + '\n' for event in events), encoding='utf-8')
    sync.sync(repo, out, clean=clean)
    people = sync.read_json(machine_path)['people']
    assert people == {**original, 'new_actor': {'name': 'new_actor'}}
    assert list(people) == [*original, 'new_actor']
    # Disappearing actors do not disappear from people on a later sync.
    (repo / 'events.jsonl').write_text('', encoding='utf-8')
    sync.sync(repo, out, clean=clean)
    assert sync.read_json(machine_path)['people'] == people


def test_boards_real_coordinates_and_no_source_writes(workspace):
    repo, out = workspace
    before = {p.relative_to(repo): p.read_bytes() for p in repo.rglob('*') if p.is_file()}
    sync.sync(repo, out)
    after = {p.relative_to(repo): p.read_bytes() for p in repo.rglob('*') if p.is_file()}
    assert before == after
    machine = sync.read_json(out / 'data/machine.json')
    slots = {s['id']: s for s in machine['slots']}
    assert set(sync.BOARD).issubset(slots) and 'board' not in slots
    assert slots['arithmetic']['real'] == {'origin': [0, 8, 10], 'size': [3, 1, 1], 'rotation': 0}
    assert slots['arithmetic']['at'] == [0, 0] and slots['arithmetic']['size'] == [1, 1, 1]
    assert machine['cells']['mux2'] == 'board_operand'
    assert set(sync.BOARD).issubset(machine['goals'][0]['needs'])


def test_cli_help_and_separate_output(workspace):
    import subprocess
    repo, out = workspace
    script = str(Path(sync.__file__))
    help_run = subprocess.run([sys.executable, script, '--help'], capture_output=True)
    assert help_run.returncode == 0 and b'--out' in help_run.stdout and b'--clean' in help_run.stdout
    run = subprocess.run([sys.executable, script, str(repo), '--out', str(out), '--clean'], capture_output=True)
    assert run.returncode == 0, run.stderr.decode('utf-8', errors='replace')
    assert (out / 'data/index.json').exists()


def test_clean_rejects_redirected_target(tmp_path, monkeypatch):
    out = tmp_path / 'out'
    elsewhere = tmp_path / 'elsewhere'
    elsewhere.mkdir()
    (out / 'data').mkdir(parents=True)
    keep = elsewhere / 'keep.txt'
    keep.write_text('keep', encoding='utf-8')
    resolved_out = out.resolve()
    real_resolve = Path.resolve
    # Model a redirected models directory without requiring Windows symlink
    # privileges. Exercise the absolute-boundary guard before any deletion.
    monkeypatch.setattr(Path, 'resolve', lambda p: elsewhere if p == out / 'models' else real_resolve(p))
    with pytest.raises(ValueError):
        sync.clean_outputs(resolved_out)
    assert keep.read_text(encoding='utf-8') == 'keep'


@pytest.mark.parametrize('detail,expected', [
    ({}, '2026-12-06'),
    ({'finished_at': '2026-12-04T10:00:00Z'}, '2026-12-04'),
    ({'completed_at': '2026-12-04T16:00:00Z'}, '2026-12-05'),
    ({'ran_at': '2026-12-04T23:30:00-02:00'}, '2026-12-05'),
    ({'ended_at': '2026-12-04T16:00:00'}, '2026-12-05'),
    ({'finished_at': 'invalid', 'completed_at': '',
      'ran_at': '2026-12-04T15:59:59Z', 'ended_at': '2026-12-05T12:00:00Z'}, '2026-12-04'),
    ({'finished_at': '2026-12-04T16:00:00Z',
      'completed_at': '2026-12-05T16:00:00Z'}, '2026-12-05'),
    ({'finished_at': None, 'completed_at': 123, 'ran_at': 'bad'}, '2026-12-06'),
])
def test_milestone_completion_date(tmp_path, detail, expected):
    event = {'kind': 'program', 'slot_id': 'machine', 'actor': 'harness',
             'ts': '2026-12-05T16:00:00Z', 'detail': {'program': 'mul', **detail}}
    sync.update_milestones(tmp_path, [event])
    milestone = sync.read_json(tmp_path / 'data/milestones/mul.json')
    assert milestone['date'] == expected
    assert milestone['hardware_run'] == event


@pytest.mark.parametrize('clean', [False, True])
def test_supplement_program_times(workspace, clean):
    repo, out = workspace
    times = {'mul': '2026-12-05T23:24:15+08:00', 'fact': '2026-12-06T00:34:00+08:00'}
    supplement = out / 'data/program_times.json'
    sync.write_json(supplement, times)
    original_supplement = supplement.read_bytes()
    events = [{'kind': 'program', 'slot_id': 'machine', 'actor': 'harness',
               'ts': '2026-12-06T01:00:00Z', 'detail': {'program': program}}
              for program in times]
    # Invalid completion fields do not prevent a valid historical supplement.
    events[0]['detail'].update(finished_at='bad', completed_at=None, ran_at=123, ended_at='')
    source = repo / 'events.jsonl'
    source.write_text(''.join(json.dumps(e) + '\n' for e in events), encoding='utf-8')
    original_source = source.read_bytes()
    sync.sync(repo, out, clean=clean)
    published = [json.loads(line) for line in (out / 'data/events.jsonl').read_text(encoding='utf-8').splitlines()]
    for event, date in zip(published, ['2026-12-05', '2026-12-06']):
        program = event['detail']['program']
        assert event['detail']['finished_at'] == times[program]
        milestone = sync.read_json(out / f'data/milestones/{program}.json')
        assert milestone['date'] == date
        assert milestone['hardware_run'] == event
    assert source.read_bytes() == original_source
    assert supplement.read_bytes() == original_supplement


@pytest.mark.parametrize('key', ['finished_at', 'completed_at', 'ran_at', 'ended_at'])
def test_event_completion_time_beats_supplement(workspace, key):
    repo, out = workspace
    sync.write_json(out / 'data/program_times.json', {'mul': '2026-12-05T23:24:15+08:00'})
    event = {'kind': 'program', 'slot_id': 'machine', 'actor': 'harness',
             'ts': '2026-12-06T01:00:00Z',
             'detail': {'program': 'mul', key: '2026-12-04T23:00:00+08:00'}}
    (repo / 'events.jsonl').write_text(json.dumps(event) + '\n', encoding='utf-8')
    sync.sync(repo, out)
    assert json.loads((out / 'data/events.jsonl').read_text(encoding='utf-8')) == event
    milestone = sync.read_json(out / 'data/milestones/mul.json')
    assert milestone['date'] == '2026-12-04'
    assert milestone['hardware_run'] == event


@pytest.mark.parametrize('content', [None, '{broken', '[]', 'null', '42',
                                     '{"mul": "bad"}', '{"mul": 123}',
                                     '{"fact": "2026-12-06T00:34:00+08:00"}'])
def test_missing_or_invalid_program_times(workspace, content):
    repo, out = workspace
    if content is not None:
        (out / 'data/program_times.json').write_text(content, encoding='utf-8')
    event = {'kind': 'program', 'slot_id': 'machine', 'actor': 'harness',
             'ts': '2026-12-06T01:00:00Z', 'detail': {'program': 'mul'}}
    (repo / 'events.jsonl').write_text(json.dumps(event) + '\n', encoding='utf-8')
    sync.sync(repo, out, clean=True)
    assert json.loads((out / 'data/events.jsonl').read_text(encoding='utf-8')) == event
    assert sync.read_json(out / 'data/milestones/mul.json')['date'] == '2026-12-06'


def test_program_times_only_enrich_hardware_events(tmp_path):
    path = tmp_path / 'program_times.json'
    sync.write_json(path, {'mul': '2026-12-05T23:24:15+08:00'})
    events = [{'kind': 'program', 'slot_id': 'emulator', 'actor': 'python-emulator',
               'detail': {'program': 'mul'}},
              {'kind': 'pass', 'slot_id': 'machine', 'detail': {'program': 'mul'}}]
    sync.supplement_program_times(events, path)
    assert all('finished_at' not in e['detail'] for e in events)


def test_tested_model_is_kept_and_shown_after_the_module_changes(workspace, capsys):
    repo, out = workspace
    tested = (repo / 'modules/arithmetic/module.schem').read_bytes()
    sync.sync(repo, out)
    kept = list((out / 'model-archive').glob('arithmetic-*.schem'))
    assert len(kept) == 1 and kept[0].read_bytes() == tested
    schematic(repo / 'modules/arithmetic/module.schem', solid=1)  # edited, not re-tested
    result = sync.sync(repo, out, clean=True)
    assert result['arithmetic'] == {'judge': True, 'model': True, 'report': False, 'model_blocks': 2}
    assert (out / 'models/arithmetic.schem').read_bytes() == tested
    assert sync.read_json(out / 'data/judge/arithmetic.json')['provisional'] is True
    assert kept[0].exists()  # --clean keeps the archive
    assert '上次测过' in capsys.readouterr().out


def test_archived_copy_with_wrong_fingerprint_is_not_used(workspace):
    repo, out = workspace
    judged = sync.read_json(repo / 'runs/arithmetic/latest.json')['artifact_sha256']
    fake = sync.tested_copy(out, 'arithmetic', judged)
    schematic(fake, solid=1)  # bytes do not match the judged fingerprint
    schematic(repo / 'modules/arithmetic/module.schem', solid=3)
    result = sync.sync(repo, out)
    assert not result['arithmetic']['model']


def test_whole_machine_size_comes_from_export_and_audit(tmp_path):
    assert sync.whole_machine(tmp_path) == {}
    schematic(tmp_path / 'machine.schem', solid=2)
    (tmp_path / 'machine.offline-check.json').write_text(json.dumps(
        {'connectivity': {'sink_bits': 5, 'connected_isolated_sink_bits': 4}}), encoding='utf-8')
    assert sync.whole_machine(tmp_path) == {'blocks': 2, 'size': [3, 1, 1], 'signal_lines': 5, 'signal_lines_connected': 4}


def test_dry_run_does_not_replace_the_last_real_verdict(workspace):
    repo, out = workspace
    model = repo / 'modules/arithmetic/module.schem'
    real = {'slot_id': 'arithmetic', 'run_id': 'real', 'status': 'PASS', 'cases_run': 4,
            'artifact_sha256': sync.sha256(model), 'ran_at': '2026-12-05T10:00:00Z'}
    older = dict(real, run_id='older', status='FAIL', ran_at='2026-12-04T10:00:00Z')
    dry = {'slot_id': 'arithmetic', 'run_id': 'dry', 'status': 'DRY_RUN', 'cases_run': 0, 'ran_at': '2026-12-06T10:00:00Z'}
    for run in (real, older, dry):
        sync.write_json(repo / f'runs/arithmetic/{run["run_id"]}/summary.json', run)
    sync.write_json(repo / 'runs/arithmetic/latest.json', dry)
    result = sync.sync(repo, out)
    assert sync.read_json(out / 'data/judge/arithmetic.json')['run_id'] == 'real'
    assert result['arithmetic']['model'] is True
    # with no real run at all, the dry run is still shown as it is
    for run in ('real', 'older'):
        (repo / f'runs/arithmetic/{run}/summary.json').unlink()
    sync.sync(repo, out)
    assert sync.read_json(out / 'data/judge/arithmetic.json')['status'] == 'DRY_RUN'


def test_dry_runs_and_infrastructure_errors_are_not_results(workspace):
    repo, out = workspace
    model = repo / 'modules/arithmetic/module.schem'
    real = {'slot_id': 'arithmetic', 'run_id': 'real', 'status': 'PASS', 'cases_run': 4,
            'artifact_sha256': sync.sha256(model), 'ran_at': '2026-12-05T10:00:00Z'}
    infra = {'slot_id': 'arithmetic', 'run_id': 'infra', 'status': 'INFRA_ERROR', 'cases_run': 4,
             'ran_at': '2026-12-06T10:00:00Z'}
    for run in (real, infra):
        sync.write_json(repo / f'runs/arithmetic/{run["run_id"]}/summary.json', run)
    sync.write_json(repo / 'runs/arithmetic/latest.json', infra)
    lines = [
        {'ts': '2026-12-05T10:00:00Z', 'kind': 'precheck', 'slot_id': 'arithmetic', 'actor': 'codex',
         'detail': {'status': 'PASS', 'evidence': 'server'}},
        {'ts': '2026-12-06T10:00:00Z', 'kind': 'fail', 'slot_id': 'arithmetic', 'actor': 'codex',
         'detail': {'status': 'INFRA_ERROR', 'evidence': 'server'}},
        {'ts': '2026-12-06T11:00:00Z', 'kind': 'precheck', 'slot_id': 'arithmetic', 'actor': 'codex',
         'detail': {'status': 'DRY_RUN', 'evidence': 'dry-run'}},
    ]
    (repo / 'events.jsonl').write_text(''.join(json.dumps(e) + '\n' for e in lines), encoding='utf-8')
    sync.sync(repo, out)
    assert sync.read_json(out / 'data/judge/arithmetic.json')['run_id'] == 'real'
    kept = [json.loads(l) for l in (out / 'data/events.jsonl').read_text(encoding='utf-8').splitlines()]
    assert [e['detail']['status'] for e in kept] == ['PASS']


def test_fast_calculator_completes_the_calculator_goal(workspace):
    repo, out = workspace
    run = {'ts': '2026-12-06T18:09:34Z', 'kind': 'program', 'slot_id': 'machine', 'actor': 'claude',
           'detail': {'program': 'calc_dec2', 'expression': '255/1=', 'display': '255', 'evidence': 'server'}}
    (repo / 'events.jsonl').write_text(json.dumps(run) + '\n', encoding='utf-8')
    sync.sync(repo, out)
    calc = sync.read_json(out / 'data/milestones/calc.json')
    assert calc['completed'] is True and calc['hardware_run']['detail']['program'] == 'calc_dec2'
    assert sync.read_json(out / 'data/milestones/mul.json')['completed'] is False


def test_module_missing_from_floor_plan_keeps_its_recorded_placement(workspace):
    repo, out = workspace
    machine = sync.read_json(out / 'data/machine.json')
    real = {'origin': [600, 8, 2400], 'size': [3, 1, 1], 'rotation': 0, 'note': '示意'}
    machine['slots'].append({'id': 'dec_bcd', 'size': [1, 1, 1], 'at': [5, 0], 'real': real})
    sync.write_json(out / 'data/machine.json', machine)
    sync.sync(repo, out)
    slots = {s['id']: s for s in sync.read_json(out / 'data/machine.json')['slots']}
    assert slots['dec_bcd']['real'] == real
    del machine['slots'][-1]['real']
    sync.write_json(out / 'data/machine.json', machine)
    with pytest.raises(ValueError):
        sync.sync(repo, out)


def test_links_say_which_wires_carry_addresses(tmp_path):
    path = tmp_path / 'layout.board.json'
    path.write_text(json.dumps({'nets': [
        {'id': 'n1', 'source': 'decoder.ADDR', 'sinks': ['ram.ADDR'], 'width': 6},
        {'id': 'n2', 'source': 'decoder.RAM_WE', 'sinks': ['ram.WE'], 'width': 1},
        {'id': 'n3', 'source': 'ram.Q', 'sinks': ['decoder.IN'], 'width': 8},
    ]}), encoding='utf-8')
    links, _ = sync.module_links(tmp_path, ['decoder', 'ram'])
    assert [(e['from'], e['kind'], e['role'], e['bits']) for e in links] == [
        ('decoder', 'data', 'addr', 7), ('ram', 'data', 'data', 8)]
