// Tiny assembler + emulator for the 8-bit accumulator machine (指令集草案 v0.1).
export const OPS = { HLT: 0, LDI: 1, LDA: 2, STA: 3, ADD: 4, SUB: 5, AND: 6, OR: 7, SHL: 8, SHR: 9, ADI: 10, JMP: 11, JZ: 12, JC: 13, IN: 14, OUT: 15 };
const NAMES = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k]));

export function assemble(src) {
  const lines = src.split('\n');
  const labels = {}, items = [];
  lines.forEach((raw, ln) => {
    const text = raw.replace(/;.*/, '').trim();
    let rest = text;
    const m = rest.match(/^([A-Za-z_][\w]*):\s*(.*)$/);
    if (m) { labels[m[1]] = items.length; rest = m[2]; }
    if (!rest) return;
    const [op, arg] = rest.split(/\s+/);
    items.push({ op: op.toUpperCase(), arg, ln });
  });
  const words = [], lineOf = [];
  for (const it of items) {
    if (!(it.op in OPS)) throw new Error(`第 ${it.ln + 1} 行：不认识 ${it.op}`);
    let n = 0;
    if (it.arg !== undefined) n = it.arg in labels ? labels[it.arg] : Number(it.arg);
    if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`第 ${it.ln + 1} 行：操作数不对`);
    words.push((OPS[it.op] << 8) | n);
    lineOf.push(it.ln);
  }
  return { words, lineOf, lines };
}

export function makeMachine(words, ramInit = {}) {
  const ram = new Array(64).fill(0);
  for (const [k, v] of Object.entries(ramInit)) ram[+k] = v & 255;
  return { pc: 0, a: 0, z: false, c: false, ram, out: [15, 15, 15, 0], halted: false, retired: 0, words };
}

// Execute one instruction. Returns what happened, so the page can light the right parts.
export function step(m) {
  if (m.halted) return null;
  const pc = m.pc;
  const w = m.words[pc] ?? 0;
  const op = w >> 8, n = w & 255, name = NAMES[op];
  const ev = { pc, op: name, n, parts: ['pc', 'rom', 'decoder'], write: null };
  let next = (pc + 1) & 127;
  const setA = (v) => { m.a = v & 255; m.z = m.a === 0; };
  switch (op) {
    case 0: m.halted = true; next = pc; ev.parts.push('clock'); break;
    case 1: setA(n); ev.parts.push('a_flags'); break;
    case 2: setA(m.ram[n & 63]); ev.parts.push('ram', 'a_flags'); break;
    case 3: m.ram[n & 63] = m.a; ev.write = { ram: n & 63 }; ev.parts.push('ram'); break;
    case 4: { const r = m.a + m.ram[n & 63]; m.c = r > 255; setA(r); ev.parts.push('ram', 'arithmetic', 'a_flags'); break; }
    case 5: { const r = m.a - m.ram[n & 63]; m.c = r < 0; setA(r); ev.parts.push('ram', 'arithmetic', 'a_flags'); break; }
    case 6: setA(m.a & m.ram[n & 63]); ev.parts.push('ram', 'logic', 'a_flags'); break;
    case 7: setA(m.a | m.ram[n & 63]); ev.parts.push('ram', 'logic', 'a_flags'); break;
    case 8: m.c = !!(m.a & 128); setA(m.a << 1); ev.parts.push('shifter', 'a_flags'); break;
    case 9: m.c = !!(m.a & 1); setA(m.a >> 1); ev.parts.push('shifter', 'a_flags'); break;
    case 10: { const r = m.a + n; m.c = r > 255; setA(r); ev.parts.push('arithmetic', 'a_flags'); break; }
    case 11: next = n & 127; ev.jump = true; break;
    case 12: if (m.z) { next = n & 127; ev.jump = true; } break;
    case 13: if (m.c) { next = n & 127; ev.jump = true; } break;
    case 14: setA(0); ev.parts.push('keyboard', 'a_flags'); break;
    case 15: m.out[n & 3] = m.a; ev.write = { out: n & 3 }; ev.parts.push('display'); break;
  }
  m.pc = next;
  m.retired++;
  return ev;
}

export function runToEnd(words, ramInit, max = 5000) {
  const m = makeMachine(words, ramInit);
  while (!m.halted && m.retired < max) step(m);
  return m;
}
