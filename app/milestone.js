import { goalView } from './goal-view.js';
import * as D from './data.js';
import { assemble, makeMachine, step } from './cpu.js';
import { boardLayout, packSlots } from './layout.js';

const root = document.getElementById('ms');
const goalId = new URLSearchParams(location.search).get('goal');
const data = await D.loadAll();
const M = data.machine;
const goal = M.goals.find((g) => g.id === goalId);
let ms = null;
try { if (goal) { const r = await fetch(`data/milestones/${encodeURIComponent(goalId)}.json`, { cache: 'no-cache' }); if (r.ok) ms = await r.json(); } } catch { /* none */ }
if (!goal) { root.innerHTML = '<p class="crumb"><a href="index.html">← 返回整机</a></p><h1>没有这个目标</h1>'; throw new Error('no goal'); }

const state = D.stateAt(data);
const g = state.goals.find((x) => x.id === goalId);
const slotById = Object.fromEntries(M.slots.map((s) => [s.id, s]));
const idx = M.goals.findIndex((x) => x.id === goalId);
const nextGoal = M.goals[idx + 1];
D.applyPageMetadata('milestone', goal.name || goal.label);

const P = (arr) => (arr || []).map((t) => `<p>${D.md(t.replace(/下方回放/g, '回放'))}</p>`).join('');
const pad3 = (n) => String(n).padStart(3, ' ');

/* ---------- facts ---------- */
const ev = g.event;
const assembly = goal.needs.map((id) => {
  const evs = data.events.filter((e) => e.slot_id === id);
  const integ = evs.find((e) => e.kind === 'integrated');
  const who = [...new Set(evs.map((e) => e.actor).filter((a) => a && !D.person(M, a).hidden))];
  return { id, slot: slotById[id], integ, who, status: state.slots[id].status };
}).sort((a, b) => (a.integ?.t ?? Infinity) - (b.integ?.t ?? Infinity));

const duration = D.programDuration(ev?.detail?.rt_elapsed);
const statsHTML = ev ? `<div class="ms-stats">
  <div><b>${D.esc(D.programResult(ev) ?? '—')}</b><span>算出的结果</span></div>
  <div><b>${D.esc(ev.detail?.retired ?? '—')}</b><span>条指令执行完毕</span></div>
  <div><b>${D.esc(duration.prefix + duration.value)}<small> ${D.esc(duration.unit)}</small></b><span>${D.esc(D.text('timeInWorld'))}</span></div>
  <div><b>${goal.needs.length}<small> 个</small></b><span>${D.esc(D.text('partsWorking'))} · ${D.esc(D.buildersText(data))}</span></div></div>` : '';

const solved = D.solvedExpressions(data.events, goal.id);
const solvedHTML = solved.length ? `<p class="ms-solved">整机实测结果：${solved.map((x) => `<b>${D.esc(x)}</b>`).join('、')}</p>` : '';
const badge = g.done ? `<span class="badge">${D.fmtProgramDate(ev)}在整机上运行通过</span>` : `<span class="badge pre">${D.esc(D.text('pendingGoal'))}</span>`;
const by = ms?.authors?.length ? `<span class="av ${ms.authors[0].agent ? 'agent' : ''}" style="background:hsl(${D.hue(ms.authors[0].name)} 55% 42%)">${D.initials(ms.authors[0].name)}</span><span>${D.authorsLine(ms.authors)}${g.done ? ' · ' + D.fmtProgramDate(ev) : ''}</span>` : '';

/* ---------- console ---------- */
let prog = null;
try { prog = ms?.program ? assemble(ms.program) : null; } catch (e) { console.warn(e); }

const consoleHTML = prog ? `<section class="console" id="console" aria-label="模拟器逐步回放">
  <div class="c-head"><span class="c-title"><i class="c-led"></i>${D.esc(D.text('replayTitle'))}</span>
    <span class="c-ctl"><button id="cPlay">❚❚ 暂停</button><span class="c-speed" id="cSpeed"><button data-s="1">1×</button><button data-s="4" class="on">4×</button><button data-s="16">16×</button></span><button id="cReset" aria-label="重来">↺</button></span></div>
  <div class="c-grid">
    <pre class="c-code" id="cCode">${prog.lines.map((l, i) => `<span class="ln" data-l="${i}"><em>${String(i + 1).padStart(2, ' ')}</em>${D.esc(l) || ' '}</span>`).join('')}</pre>
    <div class="c-core">
      <div class="c-cap">${D.esc(ms.readout === 'display' ? D.text('displayReadout') : D.text('accumulatorReadout'))}</div>
      <div class="c-big" id="cBig"></div>
      <div class="c-bits" id="cBits"></div>
      <div class="c-flags"><span>${D.esc(D.text('pcReadout'))} <b id="cPC">0</b></span><span><i id="cZ"></i>${D.esc(D.text('zeroFlag'))}</span><span><i id="cC"></i>${D.esc(D.text('carryFlag'))}</span></div>
      <div class="c-ram" id="cRam">${(ms.watch || []).map((a) => `<div data-a="${a}"><small>${D.esc(D.text('memoryReadout'))}[${a}]<span>${D.esc(ms.watch_names?.[a] || '')}</span></small><b>0</b></div>`).join('')}</div>
    </div>
    <div class="c-map" id="cMap"></div>
  </div>
  <div class="c-foot"><span id="cStep"></span><div class="c-bar"><i id="cBar"></i></div></div>
</section>` : '';

function mapHTML() {
  // the same board as the home page's floor plan, so every map agrees
  const slots = M.slots.map((s) => ({ ...s, at: [...s.at], size: [...s.size] }));
  if (!boardLayout(slots, [])) packSlots(slots, M.groups, document.documentElement.dataset.theme !== 'dark');
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const s of slots) { minX = Math.min(minX, s.at[0]); minZ = Math.min(minZ, s.at[1]); maxX = Math.max(maxX, s.at[0] + s.size[0]); maxZ = Math.max(maxZ, s.at[1] + s.size[2]); }
  const W = maxX - minX, H = maxZ - minZ;
  return `<div class="c-plan" style="aspect-ratio:${W}/${H}">${slots.map((s) => {
    const used = goal.needs.includes(s.id);
    const st = state.slots[s.id].status;
    return `<div class="${used ? 'u' : ''} ${D.solid(st) ? 's' : ''}" data-id="${s.id}" style="left:${(s.at[0] - minX) / W * 100}%;top:${(s.at[1] - minZ) / H * 100}%;width:${s.size[0] / W * 100}%;height:${s.size[2] / H * 100}%"><span>${D.esc(s.name)}</span></div>`;
  }).join('')}</div><p class="c-mapcap">高亮处为当前步骤中工作的模块</p>`;
}

/* ---------- ladder (mul) ---------- */
const ladder = ms?.ladder;
const ladderHTML = ladder ? `<div class="ladder" id="ladder" aria-label="${D.esc(ladder.label)}">${Array.from({ length: ladder.rungs || 7 }, (_, i) => `<div class="rung" data-i="${i}">${'<i></i>'.repeat(ladder.unit)}<span>${(i + 1) * ladder.unit}</span></div>`).join('')}</div><p class="cap" style="text-align:left;margin-top:6px">${D.esc(ladder.label)}，和上面的回放同步。</p>` : '';

/* ---------- assembly list ---------- */
const asmHTML = `<ol class="assembly">${assembly.map((a) => {
  const names = a.who.map((w) => D.person(M, w)).map((p) => `${D.esc(p.name)}${p.agent ? '<span class="ag">（agent）</span>' : ''}`).join('、');
  const when = a.integ ? D.fmtDate(a.integ.t) : D.statusText(state.slots[a.id]);
  return `<li class="${a.integ || D.solid(a.status) ? 'ok' : 'wait'}"><span class="when">${when}</span><a href="part.html?id=${encodeURIComponent(a.id)}"><b>${D.esc(a.slot?.name || a.id)}</b></a><span class="who">${names || (D.canClaim(data, a.id) ? `<a href="${D.esc(D.claimURL(M))}">${D.esc(D.text('claimWaiting'))}</a>` : '')}</span></li>`;
}).join('')}${g.done ? `<li class="goal-row"><span class="when">${D.fmtProgramDate(ev)}</span><b>整机运行通过 ${D.esc(goal.label)}</b><span class="who"></span></li>` : ''}</ol>`;

root.innerHTML = `
  <p class="crumb"><a href="index.html">${D.esc(D.text('breadcrumb'))}</a> · 阶段报告</p>
  <h1>${D.esc(g.done ? (ms?.title || goal.label) : `${goal.name || goal.label} · 程序与进展`)}</h1>
  <div class="byline">${by}${badge}</div>
  ${g.done && ms?.lede ? `<p class="lede-ms">${D.esc(ms.lede)}</p>` : `<p class="lede-ms">${D.esc(D.text('pendingLede'))}</p>`}
  <div class="goal-world" id="goalWorld"></div>
  ${consoleHTML}
  ${statsHTML}
  ${solvedHTML}
  <div class="ms-body">
    ${g.done && ms?.why ? `<h2>意义</h2>${P(ms.why)}` : ''}
    ${ms?.how ? `<h2>算法</h2>${P(ms.how)}${ladderHTML}` : ''}
    <h2>${g.done ? '参与的模块' : '所需模块'}</h2>${asmHTML}
    ${ms?.next ? `<h2>下一步</h2><p>${D.md(ms.next)}</p>` : ''}
    ${nextGoal ? `<a class="next-goal" href="milestone.html?goal=${encodeURIComponent(nextGoal.id)}"><small>下一站</small><b>${D.esc(nextGoal.label)}</b><span>→</span></a>` : ''}
    <p class="foot"><a href="index.html">← 返回整机</a></p>
  </div>`;

goalView(document.getElementById('goalWorld'), data, goal);

/* ---------- run the replay ---------- */
if (prog) {
  document.getElementById('cMap').innerHTML = mapHTML();
  const bits = document.getElementById('cBits');
  bits.innerHTML = Array.from({ length: 8 }, (_, i) => `<i data-b="${7 - i}"></i>`).join('');
  const total = (() => { const m = makeMachine(prog.words, ms.ram_init); let n = 0; while (!m.halted && n < 5000) { step(m); n++; } return m.retired; })();
  let m, speed = 4, playing = true, timer = null, lastEv = null;
  const plan = document.querySelectorAll('.c-plan > div');
  const lines = document.querySelectorAll('#cCode .ln');
  const code = document.getElementById('cCode');
  const render = (evt) => {
    const big = ms.readout === 'display'
      ? m.out.slice(0, 3).reverse().map((d) => (d <= 9 ? String(d) : ' ')).join('')
      : pad3(m.a);
    document.getElementById('cBig').innerHTML = D.sevenSeg(big);
    bits.querySelectorAll('i').forEach((el) => el.classList.toggle('on', !!(m.a >> +el.dataset.b & 1)));
    document.getElementById('cPC').textContent = String(m.pc).padStart(2, '0');
    document.getElementById('cZ').classList.toggle('on', m.z);
    document.getElementById('cC').classList.toggle('on', m.c);
    document.querySelectorAll('#cRam > div').forEach((el) => {
      const a = +el.dataset.a; el.querySelector('b').textContent = m.ram[a];
      el.classList.toggle('flash', evt?.write?.ram === a);
    });
    const cur = evt ? prog.lineOf[evt.pc] : prog.lineOf[m.pc];
    lines.forEach((l) => l.classList.toggle('cur', +l.dataset.l === cur));
    const curEl = lines[cur]; if (curEl) { const top = curEl.offsetTop - code.clientHeight / 2; code.scrollTo({ top, behavior: 'smooth' }); }
    plan.forEach((p) => p.classList.toggle('on', !!evt?.parts.includes(p.dataset.id)));
    document.getElementById('cStep').textContent = m.halted ? `运行完毕 · 共 ${m.retired} 条指令` : `第 ${m.retired} 条 / 共 ${total} 条`;
    document.getElementById('cBar').style.width = (m.retired / total * 100) + '%';
    if (ladder) document.querySelectorAll('#ladder .rung').forEach((r) => r.classList.toggle('on', m.ram[ladder.addr] >= (+r.dataset.i + 1) * ladder.unit));
  };
  const reset = () => { m = makeMachine(prog.words, ms.ram_init); lastEv = null; render(null); };
  const tick = () => {
    if (!playing) return;
    if (m.halted) { playing = false; document.getElementById('cPlay').textContent = '▶ 再看一遍'; document.getElementById('console').classList.add('done'); return; }
    lastEv = step(m); render(lastEv);
    timer = setTimeout(tick, 900 / speed);
  };
  const play = () => { clearTimeout(timer); if (m.halted) reset(); playing = true; document.getElementById('console').classList.remove('done'); document.getElementById('cPlay').textContent = '❚❚ 暂停'; tick(); };
  const pause = () => { playing = false; clearTimeout(timer); document.getElementById('cPlay').textContent = '▶ 继续'; };
  document.getElementById('cPlay').addEventListener('click', () => (playing ? pause() : play()));
  document.getElementById('cReset').addEventListener('click', () => { reset(); play(); });
  document.querySelectorAll('#cSpeed button').forEach((b) => b.addEventListener('click', () => {
    speed = +b.dataset.s; document.querySelectorAll('#cSpeed button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  reset();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { while (!m.halted) step(m); render(null); pause(); document.getElementById('cPlay').textContent = '▶ 回放'; }
  else {
    // start when the console scrolls into view
    playing = false;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) { io.disconnect(); setTimeout(play, 500); } }, { threshold: 0.3 });
    io.observe(document.getElementById('console'));
  }
}
