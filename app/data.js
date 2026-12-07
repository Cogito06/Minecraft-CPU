import { configureSite, site, text, programGoal, loadMachine } from './site.js';
export { site, text, programName, programGoal, applyPageMetadata } from './site.js';

// Load the page data and work out the state of every part at a given moment.

async function json(url, fallback) {
  try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw 0; return await r.json(); }
  catch { return fallback; }
}
async function jsonl(url) {
  try {
    const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) return [];
    return (await r.text()).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

export async function loadAll(base = '') {
  const machine = await loadMachine(base);
  configureSite(machine);
  const ids = machine.slots.map((s) => s.id);
  const index = await json(base + 'data/index.json', { slots: {} });
  const known = new Set([...ids, ...site().machineEventSlots]);
  const cells = machine.cells || {};
  const events = (await jsonl(base + 'data/events.jsonl')).map((e) => {
    const ev = { ...e, t: Date.parse(e.ts) };
    // a cell (cell_adder8 …) is a smaller piece that a part is built from: show it under its parent part
    const m = /^cell_(.+)$/.exec(e.slot_id || '');
    if (m) { ev.cell = m[1]; ev.slot_id = cells[m[1]] || null; }
    return ev;
  }).filter((e) => !isNaN(e.t) && !/^(emulator|example_|wire1|not1)/.test(e.slot_id || '') && !notAResult(e) && (e.kind === 'program' ? isMachineProgram(e) : known.has(e.slot_id))).sort((a, b) => a.t - b.t);
  const reports = {}, judge = {};
  await Promise.all(ids.map(async (id) => {
    const available = index.slots?.[id] || {};
    const pair = await Promise.all([
      available.report ? json(`${base}data/reports/${id}.json`, null) : null,
      available.judge ? json(`${base}data/judge/${id}.json`, null) : null,
    ]);
    [reports[id], judge[id]] = pair;
  }));
  const realLayout = new URLSearchParams(location.search).get('layout') === 'real';
  for (const s of machine.slots) {
    s.measuredSize = s.real?.size || judge[s.id]?.size || s.size;
    s.elevation = 0;
    if (realLayout && s.real?.origin && s.real?.size) {
      s.at = [s.real.origin[0], s.real.origin[2]];
      s.size = [...s.real.size];
      if (Math.abs(s.real.rotation || 0) % 180 === 90) [s.size[0], s.size[2]] = [s.size[2], s.size[0]];
      s.elevation = s.real.origin[1];
    }
  }
  if (!realLayout) {
    layout(machine.slots);
    fitSlots(machine.slots);
  }
  return { machine, events, reports, judge, index, realLayout };
}

// A dry run executes no case; an infrastructure error is the server failing,
// not the module. Neither is a result, so neither appears on the page.
const notAResult = (e) => ['DRY_RUN', 'INFRA_ERROR'].includes(String(e.detail?.status || '').toUpperCase())
  || String(e.detail?.evidence || '').toLowerCase() === 'dry-run';

// Only the physical machine can complete a goal. Unknown sources stay unverified.
export function isMachineProgram(e) {
  const slot = e.slot_id;
  const evidence = String(e.evidence || e.detail?.evidence || '').toLowerCase();
  return e.kind === 'program' && (slot == null || site().machineEventSlots.includes(slot))
    && typeof e.detail?.program === 'string'
    && !/emulat|simulat/i.test(`${e.actor || ''} ${e.detail?.source || ''}`)
    && !['emulator', 'simulation', 'reference', 'offline'].includes(evidence)
    && (['server', 'live', 'hardware'].includes(evidence) || e.actor === 'harness')
    && e.status !== 'FAIL' && e.detail?.status !== 'FAIL';
}

// What the machine printed. Older runs store it as result, the calculator as display.
export const programResult = (e) => e?.detail?.result ?? e?.detail?.display;
// Every distinct expression the machine got right for one goal, oldest first ("7×6=42").
export function solvedExpressions(events, goalId) {
  return [...new Set(events.filter((e) => isMachineProgram(e) && programGoal(e.detail?.program) === goalId && e.detail?.expression)
    .map((e) => `${String(e.detail.expression).replace(/\*/g, '×').replace(/\//g, '÷').replace(/=$/, '')}=${programResult(e) ?? '?'}`))];
}

export const claimURL = (machine) => machine.claim_url || '#';
// Clock already has an offline build. The published model index currently
// excludes it because it has no server judge result yet.
// Offline work without a judge record is described by site.offlineSlots.
// A slot is available only when there is no evidence of work at any time.
export function canClaim(data, id) {
  const entry = data.index.slots?.[id];
  return !(data.machine.site?.offlineSlots ?? site().offlineSlots).includes(id) && !entry?.started && !entry?.module && !entry?.judge && !entry?.model && !data.judge[id]
    && !data.events.some(e => e.slot_id === id);
}
export function latencyText(j, value) { return text('latency', { value, unit: text('timeUnit'), phaseLabel: text('phaseLabel'), phase: j?.phase_rt ?? site().display.phaseTicks }); }

// keep machine.json positions unless real sizes make parts overlap; then re-pack row by row
function fitSlots(slots) {
  // Keep the established centres; lend long circuits some of the surrounding gap.
  for (const s of slots) {
    const [w, h, d] = s.size, [mw, , md] = s.measuredSize;
    const ratio = Math.min(3, Math.max(mw / md, md / mw));
    const long = Math.sqrt(w * d * ratio), short = Math.sqrt(w * d / ratio);
    const target = w > d ? [long, short] : [short, long];
    target[0] = Math.min(w * 1.35, target[0]);
    target[1] = Math.min(d * 1.35, target[1]);
    for (let mix = 1; mix >= 0; mix -= 0.1) {
      const nw = Math.round(w + (target[0] - w) * mix), nd = Math.round(d + (target[1] - d) * mix);
      const at = [s.at[0] + (w - nw) / 2, s.at[1] + (d - nd) / 2];
      if (slots.some(b => b !== s && at[0] < b.at[0] + b.size[0] + 6 && b.at[0] < at[0] + nw + 6 && at[1] < b.at[1] + b.size[2] + 6 && b.at[1] < at[1] + nd + 6)) continue;
      s.at = at; s.size = [nw, h, nd]; break;
    }
  }
}

function layout(slots, gap = 12) {
  const hit = (a, b) => a.at[0] < b.at[0] + b.size[0] + 4 && b.at[0] < a.at[0] + a.size[0] + 4 && a.at[1] < b.at[1] + b.size[2] + 4 && b.at[1] < a.at[1] + a.size[2] + 4;
  if (!slots.some((a, i) => slots.some((b, j) => j > i && hit(a, b)))) return;
  const rows = [...new Set(slots.map((s) => s.at[1]))].sort((a, b) => a - b).map((z) => slots.filter((s) => s.at[1] === z).sort((a, b) => a.at[0] - b.at[0]));
  let z = rows[0][0].at[1];
  for (const row of rows) {
    let x = row[0].at[0];
    for (const s of row) { s.at = [x, z]; x += s.size[0] + gap; }
    z += Math.max(...row.map((s) => s.size[2])) + gap;
  }
}



export function person(machine, actor) {
  const p = (machine.people || {})[actor];
  return { id: actor, name: p?.name || actor, agent: !!p?.agent, role: p?.role || '', hidden: !!p?.hidden };
}

// Status of each slot as of time t.
// open → claimed (building) → precheck → pass → integrated
const RANK = { open: 0, claimed: 1, precheck: 2, pass: 3, integrated: 4 };
export function stateAt(data, t = Infinity) {
  const { machine, events } = data;
  const slots = {};
  for (const s of machine.slots) slots[s.id] = { status: 'open', builders: new Set(), since: null, last: null };
  const programs = {};
  for (const e of events) {
    if (e.t > t) break;
    if (e.kind === 'program') { const p = programGoal(e.detail?.program); if (isMachineProgram(e) && p) programs[p] = e; continue; }
    const s = slots[e.slot_id]; if (!s) continue;
    if (e.actor && !person(machine, e.actor).hidden) s.builders.add(e.actor);
    if (e.cell) { if (s.status === 'open') { s.status = 'claimed'; s.since = e.t; } continue; } // work on a cell means the part is being built; its result doesn't set the part's status
    s.last = e;
    const st = e.kind === 'claimed' ? 'claimed' : e.kind;
    if (RANK[st] !== undefined && RANK[st] > RANK[s.status]) { s.status = st; s.since = e.t; }
  }
  for (const [id, s] of Object.entries(slots)) {
    const j = data.judge[id];
    s.provisional = !!j?.provisional;
    s.passed = j?.status === 'PASS';
    s.untested = !j;
    if (t === Infinity || t >= Date.parse(j?.ran_at || '') || t >= events.at(-1)?.t) {
      if (j?.status === 'PASS' && RANK[s.status] < RANK.pass) s.status = 'pass';
    }
  }
  const goals = machine.goals.map((g) => {
    const missing = g.needs.filter((id) => slots[id] && slots[id].status !== 'integrated');
    const done = programs[g.id];
    return { ...g, done: !!done, event: done, missing };
  });
  return { slots, goals, programs };
}

export const solid = (st) => st === 'pass' || st === 'integrated';

export function statusText(s) {
  if (!s) return '尚未实测';
  if (s.untested && s.status !== 'integrated') return '尚未实测';
  // A server PASS reads the same whether the shown model is the tested file
  // (provisional) or the accepted copy of it.
  if ((s.provisional || s.passed) && (s.status === 'pass' || s.status === 'precheck')) return '实测通过';
  switch (s.status) {
    case 'integrated': return '已并入整机';
    case 'pass': return '测试通过';
    case 'precheck': return '预检通过 · 待并入';
    case 'claimed': return `${s.builders.size} 人建造中`;
    default: return '待认领';
  }
}

export function stats(data) {
  const ppl = new Set(), agents = new Set();
  for (const actor of Object.keys(data.machine.people || {})) {
    const p = person(data.machine, actor);
    if (!p.hidden) (p.agent ? agents : ppl).add(actor);
  }
  let submissions = 0;
  for (const e of data.events) {
    if (!e.actor) continue;
    const p = person(data.machine, e.actor);
    if (p.hidden) continue;
    (p.agent ? agents : ppl).add(e.actor);
    if (e.kind === 'precheck' || e.kind === 'fail' || e.kind === 'pass') submissions++;
  }
  return { people: ppl.size, agents: agents.size, submissions };
}

// Program durations keep their minute precision until they exceed two hours.
export function programDuration(rt) {
  const minutes = rt == null ? NaN : Number(rt) / site().display.ticksPerMinute;
  const hours = minutes > 120;
  return {
    value: Number.isFinite(minutes) && minutes >= 0 ? (hours ? (minutes / 60).toFixed(1) : String(Math.round(minutes))) : '—',
    unit: text(hours ? 'durationHours' : 'durationMinutes'),
    prefix: hours ? text('approximately') + ' ' : '',
  };
}

export function buildersText(data) {
  const { people, agents } = stats(data);
  return [[people, 'peopleCount'], [agents, 'agentCount']]
    .filter(([count]) => count > 0).map(([count, key]) => text(key, { count })).join(' · ');
}

// Completion time belongs to the physical run, which may precede publication.
export function programFinishedAt(event) {
  for (const key of ['finished_at', 'completed_at', 'ran_at', 'ended_at']) {
    const value = event?.detail?.[key];
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) continue;
    const t = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value + 'Z');
    if (Number.isFinite(t)) return t;
  }
  return Date.parse(event?.ts);
}

export function fmtProgramDate(event, withTime = false) {
  const d = new Date(programFinishedAt(event) + 8 * 3600e3);
  const s = `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
  return withTime ? `${s} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : s;
}

export function fmtDate(t, withTime = false) {
  const d = new Date(t);
  const s = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return withTime ? `${s} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : s;
}

export function relDay(t, now) {
  const day = (x) => { const d = new Date(x); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const n = Math.round((day(now) - day(t)) / 864e5);
  if (n <= 0) return '今天';
  if (n === 1) return '昨天';
  if (n === 2) return '前天';
  return fmtDate(t);
}

export function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
export function md(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'); }

export function initials(name) { return (name || '?').replace(/[^A-Za-z0-9一-鿿]/g, '').slice(0, 1).toUpperCase() || '?'; }
export function hue(name) { let h = 0; for (const c of name || '') h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

export function authorsLine(list) {
  return (list || []).map((a) => `${esc(a.name)}${a.agent ? '<span class="ag">（agent）</span>' : ''}`).join(' 和 ');
}

// 7-segment digits as inline SVG
export const SEGS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', E: 'adefg', ' ': '', '-': 'g' };
export function sevenSeg(text) {
  const P = { a: [2, 0, 10, 2], b: [12, 2, 2, 10], c: [12, 14, 2, 10], d: [2, 24, 10, 2], e: [0, 14, 2, 10], f: [0, 2, 2, 10], g: [2, 12, 10, 2] };
  const out = [...text].map((ch, i) => {
    const on = SEGS[ch] ?? '';
    return Object.entries(P).map(([k, [x, y, w, h]]) => `<rect x="${i * 20 + x}" y="${y}" width="${w}" height="${h}" rx="0.6" class="${on.includes(k) ? 'on' : 'off'}"/>`).join('');
  }).join('');
  return `<svg class="seg" viewBox="-2 -2 ${text.length * 20} 30" aria-label="${esc(text)}">${out}</svg>`;
}
