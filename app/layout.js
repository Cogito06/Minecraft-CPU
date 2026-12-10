// Screen-space layout shared by camera framing and labels.
export const intersects = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;

export function clearFrame(width, height, obstacles, aspect) {
  const xs = [...new Set([12, width - 12, ...obstacles.flatMap(r => [Math.max(12, r.left - 12), Math.min(width - 12, r.right + 12)])])].sort((a,b) => a-b);
  const ys = [...new Set([12, height - 12, ...obstacles.flatMap(r => [Math.max(12, r.top - 12), Math.min(height - 12, r.bottom + 12)])])].sort((a,b) => a-b);
  let best = { left: 12, top: 12, right: width - 12, bottom: height - 12 }, score = 0;
  for (const left of xs) for (const right of xs) for (const top of ys) for (const bottom of ys) {
    if (right <= left || bottom <= top) continue;
    const r = { left, right, top, bottom };
    const fit = Math.min((right-left)/aspect, bottom-top);
    if (fit > score && !obstacles.some(o => intersects(r, o))) { best = r; score = fit; }
  }
  return best;
}

// Fit the projected convex silhouette in the space around the overlays. A
// diagonal board can extend below the heading and beside the goal cards at once.
export function silhouetteFrame(width, height, obstacles, points) {
  const sorted = points.map(p => ({ x: p.x-width/2, y: p.y-height/2 }))
    .sort((a,b) => a.x-b.x || a.y-b.y);
  const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half = list => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
      out.push(p);
    }
    out.pop(); return out;
  };
  const hull = [...half(sorted), ...half([...sorted].reverse())];
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...hull.map((p,i) => {
    const q = hull[(i+1)%hull.length], n = Math.hypot(q.y-p.y, q.x-p.x);
    return { x: (q.y-p.y)/n, y: (p.x-q.x)/n };
  })];
  const ranges = axes.map(a => {
    const values = hull.map(p => p.x*a.x+p.y*a.y);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  const blocks = obstacles.map(r => axes.map(a => {
    const values = [r.left-14,r.right+14].flatMap(x => [r.top-14,r.bottom+14].map(y => x*a.x+y*a.y));
    return { min: Math.min(...values), max: Math.max(...values) };
  }));
  const find = zoom => {
    const left = 16-ranges[0].min*zoom, right = width-16-ranges[0].max*zoom;
    const top = 16-ranges[1].min*zoom, bottom = height-16-ranges[1].max*zoom;
    if (right < left || bottom < top) return null;
    const candidates = (lo,hi,ideal) => {
      const values = [Math.max(lo,Math.min(hi,ideal)),lo,hi];
      for (let v=lo+20; v<hi; v+=20) values.push(v);
      return values.sort((a,b) => Math.abs(a-ideal)-Math.abs(b-ideal));
    };
    for (const y of candidates(top,bottom,height*0.56)) for (const x of candidates(left,right,width*0.48)) {
      const overlaps = blocks.some(block => axes.every((a,i) => {
        const offset = x*a.x+y*a.y;
        return ranges[i].min*zoom+offset < block[i].max && ranges[i].max*zoom+offset > block[i].min;
      }));
      if (!overlaps) return { zoom, x, y };
    }
    return null;
  };
  let lo = 0, hi = Math.min((width-32)/(ranges[0].max-ranges[0].min), (height-32)/(ranges[1].max-ranges[1].min));
  let best = null;
  for (let i=0; i<13; i++) {
    const mid = (lo+hi)/2, fit = find(mid);
    if (fit) { lo=mid; best=fit; } else hi=mid;
  }
  if (best) return best;
  // Retain a conservative fallback for unusually small or fully covered stages.
  const free = clearFrame(width,height,obstacles,(ranges[0].max-ranges[0].min)/(ranges[1].max-ranges[1].min));
  const zoom = Math.max(0.001,Math.min((free.right-free.left)/(ranges[0].max-ranges[0].min),(free.bottom-free.top)/(ranges[1].max-ranges[1].min))*0.94);
  return { zoom, x: (free.left+free.right-(ranges[0].min+ranges[0].max)*zoom)/2, y: (free.top+free.bottom-(ranges[1].min+ranges[1].max)*zoom)/2 };
}

const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const segHits = (a, b, r) => { // does the segment a-b touch the rectangle r?
  if (Math.max(a.x, b.x) < r.left || Math.min(a.x, b.x) > r.right || Math.max(a.y, b.y) < r.top || Math.min(a.y, b.y) > r.bottom) return false;
  const s = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => Math.sign(cross(a.x, a.y, b.x, b.y, x, y)));
  return s.some(v => v !== s[0]);
};
// The stem leaves the label on the side that faces the part.
export const stemStart = (x, y, h, foot) => ({ x, y: foot.y < y - h / 2 ? y - h : y });

// `stems` are the stems already drawn ({a, b}); `foot` is where this label's stem ends.
export function placeLabel(p, w, h, width, height, obstacles, distance, foot = null, stems = [], gap = 7) {
  // Reserve the hover scale too, so every painted pixel stays inside the frame.
  const pad = 10 + w * 0.03;
  const x = Math.min(width - w/2 - pad, Math.max(w/2 + pad, p.x));
  // Nearest free spot first: straight up or down, then to either side, then further out.
  // A spot where a stem and a label would cross counts as much further away.
  const step = h + 8, side = w * 0.6 + 10;
  let best = null;
  for (const dy of [0, -step, step, -2 * step, 2 * step, -3 * step, 3 * step]) for (const dx of [0, -side / 2, side / 2, -side, side, -2 * side, 2 * side]) {
    const xx = Math.min(width - w/2 - pad, Math.max(w/2 + pad, x + dx));
    const y = Math.max(h + 10, Math.min(height - 10, p.y + dy));
    if (Math.hypot(xx - p.x, y - p.y) > distance) continue;
    let cost = Math.hypot(dx, dy * 1.3);
    if (best && cost >= best.cost) continue;
    // Hover scales from the centre; reserve that painted footprint as well.
    const r = { left: xx-w*0.53, right: xx+w*0.53, top: y-h*1.03, bottom: y+h*0.03 };
    if (obstacles.some(o => intersects(r, o, gap))) continue;
    if (foot) {
      const a = stemStart(xx, y, h, foot);
      cost += 90 * (stems.filter(q => segHits(q.a, q.b, r)).length + obstacles.filter(o => segHits(a, foot, o)).length);
      if (foot.x > r.left && foot.x < r.right && foot.y > r.top && foot.y < r.bottom) cost += 40;
    }
    if (!best || cost < best.cost) best = { x: xx, y, rect: r, cost };
  }
  return best;
}

// Slot diagram: pack the parts into balanced columns so the board is a full,
// even rectangle. Wide parts span several columns at the top. Presentation only.
// Shared by the home page (3D board, floor plan) and the part pages' position map.
export function packSlots(slots, groups, day) {
  // A compact block, like one city: parts of the same kind stand together
  // as a district, with only a narrow street between neighbours.
  // (day: wider streets, so each one can carry a bundle of copper traces)
  const g = day ? 22 : 3, ws = slots.map(s => s.size[0]);
  const cw = ws.slice().sort((a, b) => ws.filter(v => v === b).length - ws.filter(v => v === a).length)[0];
  const span = s => Math.max(1, Math.round((s.size[0] + g) / (cw + g)));
  const groupRank = Object.fromEntries((groups || []).map((x, i) => [x.id, i]));
  const rank = s => groupRank[s.group] ?? 99;
  let best = null;
  for (let k = 3; k <= 8; k++) {
    const h = Array(k).fill(0), last = Array(k).fill(null), at = {};
    const items = [...slots].sort((a, b) => rank(a) - rank(b) || span(b) - span(a) || b.size[2] - a.size[2]);
    for (const s of items) {
      const n = Math.min(k, span(s));
      let bestC = 0, bestCost = Infinity;
      for (let c = 0; c + n <= k; c++) {
        const top = Math.max(...h.slice(c, c + n));
        const waste = h.slice(c, c + n).reduce((t, v) => t + top - v, 0);
        const near = last.slice(Math.max(0, c - 1), c + n + 1).includes(s.group);
        const cost = top + waste * 1.5 + (last.slice(c, c + n).includes(s.group) ? 0 : near ? 70 : 220);
        if (cost < bestCost) { bestCost = cost; bestC = c; }
      }
      const top = Math.max(...h.slice(bestC, bestC + n));
      at[s.id] = [bestC * (cw + g) + (n * cw + (n - 1) * g - s.size[0]) / 2, top];
      for (let i = bestC; i < bestC + n; i++) { h[i] = top + s.size[2] + g; last[i] = s.group; }
    }
    const H = Math.max(...h) - g, W = k * (cw + g) - g;
    const score = (H - Math.min(...h) + g) * 1.2 + Math.abs(W / H - 1.3) * 140;
    if (!best || score < best.score) best = { score, at, h, k, H };
  }
  for (const s of slots) s.at = best.at[s.id];
  // No empty lots: the last part in each short column grows to the block's edge.
  for (let c = 0; c < best.k; c++) {
    const x = c * (cw + g);
    const inCol = slots.filter(s => span(s) === 1 && Math.abs(s.at[0] - (x + (cw - s.size[0]) / 2)) < 1);
    const last = inCol.sort((a, b) => b.at[1] - a.at[1])[0];
    if (last) last.size = [last.size[0], last.size[1], best.H - last.at[1]];
  }
}

// A schematic board drawn like a die plan. Parts that share many wires stand
// together: the A register in the middle of the data block, with the RAM, the
// adder, logic and shifter, the decimal converter and the display around it;
// the program chain (clock, counter, program store, decoder) down the right.
// Every wire is routed through the streets between parts by a small grid
// router, never over a part, never along the board's outer edge.
// Returns null when the module list is not the one this plan was drawn for,
// so a new module falls back to packSlots and automatic copper routing.
export const PLAN = {
  // x extents of the columns; y extents of the rows (block units, multiples of 4)
  cols: [[0, 68], [100, 168], [208, 276], [316, 384], [424, 492]],
  rows: [[0, 64], [88, 152], [192, 256], [288, 352]],
  // id: [first column, last column, first row, last row]
  cells: {
    ram: [0, 1, 0, 1], dec_bcd: [0, 0, 2, 2], display: [0, 0, 3, 3],
    a_flags: [1, 1, 2, 2], shifter: [1, 1, 3, 3],
    board_operand: [2, 2, 0, 0], logic: [2, 2, 1, 1], board_result: [2, 2, 2, 2], arithmetic: [2, 2, 3, 3],
    board_run: [3, 3, 0, 0], board_phases: [3, 3, 1, 1], clock: [4, 4, 0, 0], pc: [4, 4, 1, 1], rom: [4, 4, 2, 3],
  },
  // the decoder and the keyboard share one column, 16 apart
  stack: { col: 3, rows: [2, 3], ids: ['decoder', 'keyboard'], depths: [96, 48], gap: 16 },
};
const G = 4; // routing grid, in blocks
let BEND = 20, CROSS = 40, HUG = 3;
export const tune = (b, c, h = HUG) => { BEND = b; CROSS = c; HUG = h; };

export function boardLayout(slots, links, plan = PLAN) {
  const byId = Object.fromEntries(slots.map(s => [s.id, s]));
  const planned = [...Object.keys(plan.cells), ...plan.stack.ids];
  if (planned.length !== slots.length || !planned.every(id => byId[id])) return null;
  for (const [id, [c0, c1, r0, r1]] of Object.entries(plan.cells)) {
    const s = byId[id], x0 = plan.cols[c0][0], x1 = plan.cols[c1][1], z0 = plan.rows[r0][0], z1 = plan.rows[r1][1];
    s.at = [x0, z0]; s.size = [x1 - x0, s.size[1], z1 - z0];
  }
  {
    const { col, rows, ids, depths, gap } = plan.stack, [x0, x1] = plan.cols[col];
    let z = plan.rows[rows[0]][0];
    ids.forEach((id, k) => { const s = byId[id]; s.at = [x0, z]; s.size = [x1 - x0, s.size[1], depths[k]]; z += depths[k] + gap; });
  }
  const W = plan.cols.at(-1)[1], H = plan.rows.at(-1)[1];
  return { ...routeBoard(slots, links || [], W, H, plan), width: W, height: H };
}

// Group the real module links into wires to draw: the data outputs of each
// module form one tree (the A register's output is the A bus with six sinks);
// all control links share one thin tree.
export function wireTrees(links) {
  const trees = [], bySrc = {};
  for (const l of links) {
    if (l.kind !== 'data') continue;
    const t = bySrc[l.from] || (bySrc[l.from] = { id: 'd:' + l.from, kind: 'data', root: l.from, terms: [l.from], links: [] });
    if (!t.terms.includes(l.to)) t.terms.push(l.to);
    t.links.push(l);
  }
  // widest fan-out first, so the A bus gets the main street
  trees.push(...Object.values(bySrc).sort((a, b) => b.terms.length - a.terms.length || b.links[0].bits - a.links[0].bits));
  const ctrl = links.filter(l => l.kind === 'ctrl');
  if (ctrl.length) {
    const deg = {};
    for (const l of ctrl) { deg[l.from] = (deg[l.from] || 0) + 1; deg[l.to] = (deg[l.to] || 0) + 1; }
    const root = Object.keys(deg).sort((a, b) => deg[b] - deg[a])[0];
    trees.push({ id: 'c', kind: 'ctrl', root, terms: [root, ...Object.keys(deg).filter(k => k !== root)], links: ctrl });
  }
  return trees;
}

function routeBoard(slots, links, W, H, plan) {
  const NX = Math.ceil(W / G), NZ = Math.ceil(H / G), N = NX * NZ;
  const idx = (i, j) => j * NX + i;
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E S W N
  const blocked = new Uint8Array(N);   // 1 part, 2 ring around a part (pins only)
  const owner = new Int16Array(N).fill(-1), ori = new Uint8Array(N); // ori: 1 H, 2 V, 3 bend/joint
  const ringOf = new Int16Array(N).fill(-1);
  const box = {};
  slots.forEach((s, k) => {
    const i0 = Math.round(s.at[0] / G), i1 = Math.round((s.at[0] + s.size[0]) / G), j0 = Math.round(s.at[1] / G), j1 = Math.round((s.at[1] + s.size[2]) / G);
    box[s.id] = { k, i0, i1, j0, j1 };
    for (let j = Math.max(0, j0 - 1); j < Math.min(NZ, j1 + 1); j++) for (let i = Math.max(0, i0 - 1); i < Math.min(NX, i1 + 1); i++) {
      const inside = i >= i0 && i < i1 && j >= j0 && j < j1;
      if (inside) blocked[idx(i, j)] = 1;
      else if (!blocked[idx(i, j)]) { blocked[idx(i, j)] = 2; ringOf[idx(i, j)] = k; }
      else if (blocked[idx(i, j)] === 2 && ringOf[idx(i, j)] !== k) ringOf[idx(i, j)] = -2; // shared ring: no pins
    }
  });
  // pins: ring cells along a side, away from the corners; dir points out of the part
  const pinsOf = (id) => {
    const b = box[id], out = [];
    for (let i = b.i0 + 2; i < b.i1 - 2; i++) { out.push({ i, j: b.j0 - 1, d: 3 }, { i, j: b.j1, d: 1 }); }
    for (let j = b.j0 + 2; j < b.j1 - 2; j++) { out.push({ i: b.i0 - 1, j, d: 2 }, { i: b.i1, j, d: 0 }); }
    return out.filter(p => p.i >= 0 && p.j >= 0 && p.i < NX && p.j < NZ && ringOf[idx(p.i, p.j)] === b.k);
  };
  const usedPins = {}; // id -> [{i,j}]
  const pinFree = (id, p, gapCells) => owner[idx(p.i, p.j)] < 0 && !(usedPins[id] || []).some(q => Math.abs(q.i - p.i) + Math.abs(q.j - p.j) < gapCells);
  const edgeCost = (i, j) => (i < 1 || j < 1 || i >= NX - 1 || j >= NZ - 1 ? 40 : 0);
  const extra = new Float32Array(N); for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) extra[idx(i, j)] = edgeCost(i, j);
  const joints = []; // per tree: Set of joint cells

  // Dijkstra over (cell, heading). Sources: pin states. Goal: a free pin of `toId`, or a straight cell of tree t.
  function search(t, starts, toId, gapCells, alsoRoot) {
    const S = N * 4, dist = new Float32Array(S).fill(Infinity), prev = new Int32Array(S).fill(-1);
    const heap = [];
    const push = (st, d) => { let k = heap.length; heap.push([d, st]); while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= d) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    const goalPins = new Map();
    for (const id of [toId, alsoRoot]) if (id) for (const p of pinsOf(id)) if (pinFree(id, p, gapCells)) goalPins.set(idx(p.i, p.j), p);
    for (const p of starts) { const st = idx(p.i, p.j) * 4 + p.d; dist[st] = 0; push(st, 0); }
    const startSet = new Set(starts.map(p => idx(p.i, p.j)));
    let goal = -1;
    while (heap.length) {
      const [d, st] = pop(); if (d > dist[st]) continue;
      const c = st >> 2, h = st & 3, i = c % NX, j = (c / NX) | 0;
      if (owner[c] === t && !startSet.has(c)) { goal = st; break; }
      if (goalPins.has(c) && !startSet.has(c)) { goal = st; break; }
      const crossing = owner[c] >= 0 && owner[c] !== t; // must leave a crossing straight on
      const fromPin = startSet.has(c) || blocked[c] === 2;
      for (let nd = 0; nd < 4; nd++) {
        if (nd === (h + 2) % 4) continue;
        if ((crossing || fromPin) && nd !== h) continue;
        const a = i + DIRS[nd][0], b = j + DIRS[nd][1]; if (a < 0 || b < 0 || a >= NX || b >= NZ) continue;
        const n = idx(a, b);
        let cost = 1 + (nd !== h ? BEND : 0) + extra[n];
        if (blocked[n] === 1) continue;
        for (const side of [1, 3]) { // don't run along a part's edge
          const sd = (nd + side) % 4, x = a + DIRS[sd][0], z = b + DIRS[sd][1];
          if (x >= 0 && z >= 0 && x < NX && z < NZ && blocked[idx(x, z)] === 2 && blocked[n] !== 2) cost += HUG;
        }
        // keep a clear lane between neighbouring wires running side by side
        for (const side of [1, 3]) {
          const sd = (nd + side) % 4;
          for (const [step, pen] of [[1, 4], [2, 1]]) {
            const x = a + DIRS[sd][0] * step, z = b + DIRS[sd][1] * step;
            if (x < 0 || z < 0 || x >= NX || z >= NZ) continue;
            const m = idx(x, z);
            if (owner[m] >= 0 && owner[m] !== t && ori[m] === (nd % 2 ? 2 : 1)) cost += pen;
          }
        }
        if (blocked[n] === 2) { // only into a goal pin, head-on
          const gp = goalPins.get(n); if (!gp || nd !== (gp.d + 2) % 4 || nd !== h) continue;
        }
        if (owner[n] === t) { // join the own tree: head-on into a straight run, away from other joints
          if (nd !== h || ori[n] === 3 || ori[n] === (nd % 2 ? 2 : 1)) continue;
          if (joints[t] && [...joints[t]].some(q => Math.abs(q % NX - a) + Math.abs(((q / NX) | 0) - b) < 3)) continue;
        } else if (owner[n] >= 0) { // cross another wire at right angles only
          if (ori[n] === 3 || ori[n] === (nd % 2 ? 2 : 1) || nd !== h) continue;
          cost += CROSS;
        }
        const ns = n * 4 + nd, nd2 = d + cost;
        if (nd2 < dist[ns]) { dist[ns] = nd2; prev[ns] = st; push(ns, nd2); }
      }
    }
    if (goal < 0) return null;
    const cells = []; for (let st = goal; st >= 0; st = prev[st]) cells.push(st >> 2);
    cells.reverse(); cells.cost = dist[goal];
    return cells;
  }

  const trees = wireTrees(links);
  const pieces = [], joins = [], hops = [], pads = [], treeCells = [];
  const center = (c) => [(c % NX) * G + G / 2, ((c / NX) | 0) * G + G / 2];
  const pinPoint = (c, id) => { // where the wire meets the part's edge
    const b = box[id], i = c % NX, j = (c / NX) | 0;
    const [x, z] = center(c);
    return j < b.j0 ? [x, b.j0 * G] : j >= b.j1 ? [x, b.j1 * G] : i < b.i0 ? [b.i0 * G, z] : [b.i1 * G, z];
  };
  const pinRec = {}; // tree index -> id -> pin cell
  trees.forEach((tr, t) => {
    const gap = tr.kind === 'data' ? 3 : 2;
    joints[t] = new Set(); pinRec[t] = {};
    const cellsOf = new Map(); // cell -> neighbouring cells along this tree's wires
    const mark = (path, isFirst) => {
      for (let k = 0; k < path.length; k++) {
        const c = path[k];
        if (!cellsOf.has(c)) cellsOf.set(c, new Set());
        if (k) { cellsOf.get(c).add(path[k - 1]); cellsOf.get(path[k - 1]).add(c); }
        if (owner[c] >= 0 && owner[c] !== t) { // a crossing
          const [x, z] = center(c);
          const mine = ori[c] === 1 ? 'V' : 'H', other = trees[owner[c]].kind;
          const iOver = tr.kind === other ? mine === 'V' : tr.kind === 'data';
          hops.push({ x, z, over: iOver ? mine : (mine === 'V' ? 'H' : 'V'), overKind: iOver ? tr.kind : other, underKind: iOver ? other : tr.kind });
          continue;
        }
        if (owner[c] === t && k === path.length - 1 && !isFirst) { ori[c] = 3; joints[t].add(c); joins.push({ tree: tr.id, kind: tr.kind, at: center(c) }); continue; }
        const p = path[k - 1], n = path[k + 1];
        const dirOf = (a, b) => (Math.abs(a - b) === 1 ? 1 : 2);
        const o = p === undefined ? dirOf(c, n) : n === undefined ? dirOf(p, c) : dirOf(p, c) === dirOf(c, n) ? dirOf(c, n) : 3;
        owner[c] = t; ori[c] = o;
      }
    };
    const pinState = (id) => pinsOf(id).filter(p => pinFree(id, p, gap));
    const notePin = (id, c) => { (usedPins[id] ||= []).push({ i: c % NX, j: (c / NX) | 0 }); (pinRec[t][id] ||= []).push(c); const at = pinPoint(c, id), [cx, cz] = center(c); pads.push({ id, kind: tr.kind, at, n: [Math.sign(cx - at[0]), Math.sign(cz - at[1])] }); };
    const dist = (a, b) => { const A = box[a], B = box[b]; return Math.abs((A.i0 + A.i1) - (B.i0 + B.i1)) + Math.abs((A.j0 + A.j1) - (B.j0 + B.j1)); };
    const far = tr.terms.slice(1).sort((a, b) => dist(tr.root, b) - dist(tr.root, a));
    // Try a few trunks (root to one far part) and both branch orders; keep the
    // cheapest whole tree.
    const attempt = (firstId, near) => {
      const others = far.filter(id => id !== firstId);
      if (near) others.reverse();
      const first = search(t, pinState(tr.root), firstId, gap);
      if (!first) return Infinity;
      let total = first.cost;
      notePin(tr.root, first[0]); notePin(firstId, first[first.length - 1]); mark(first, true);
      pieces.push({ tree: tr.id, kind: tr.kind, trunk: true, cells: first, ends: [tr.root, firstId] });
      for (const id of others) {
        const path = search(t, pinState(id), null, gap, tr.root);
        if (!path) { total += 1e6; (tr.failed ||= []).push(id); continue; }
        total += path.cost;
        notePin(id, path[0]);
        const end = path[path.length - 1];
        if (owner[end] !== t) { notePin(tr.root, end); mark(path, true); } else mark(path, false);
        pieces.push({ tree: tr.id, kind: tr.kind, trunk: false, cells: path, ends: [id] });
      }
      return total;
    };
    const snap = () => ({ owner: owner.slice(), ori: ori.slice(), joints: new Set(joints[t]), used: JSON.stringify(usedPins),
      n: [pieces.length, joins.length, hops.length, pads.length], pinRec: JSON.stringify(pinRec[t]), cells: new Map([...cellsOf].map(([k, v]) => [k, new Set(v)])), failed: tr.failed });
    const restore = (z) => {
      owner.set(z.owner); ori.set(z.ori); joints[t] = new Set(z.joints);
      for (const k of Object.keys(usedPins)) delete usedPins[k]; Object.assign(usedPins, JSON.parse(z.used));
      pieces.length = z.n[0]; joins.length = z.n[1]; hops.length = z.n[2]; pads.length = z.n[3];
      pinRec[t] = JSON.parse(z.pinRec); cellsOf.clear(); for (const [k, v] of z.cells) cellsOf.set(k, new Set(v)); tr.failed = z.failed;
    };
    let best = null;
    const firsts = far.slice(0, tr.kind === 'ctrl' ? 3 : far.length);
    for (const f of firsts) for (const near of far.length > 2 ? [false, true] : [false]) {
      const z = snap(); const cost = attempt(f, near); restore(z);
      if (!best || cost < best.cost) best = { f, near, cost };
    }
    attempt(best.f, best.near);
    treeCells[t] = cellsOf;
  });

  // polylines: pins sit on the part's edge, every other point at a cell centre
  const ownerId = (c) => slots.find(s => { const b = box[s.id]; const i = c % NX, j = (c / NX) | 0; return i >= b.i0 - 1 && i <= b.i1 && j >= b.j0 - 1 && j <= b.j1 && ringOf[c] === b.k; })?.id;
  const toPts = (cells, ends) => {
    const pts = cells.map(center);
    const a = ends?.[0] ?? ownerId(cells[0]), b = ends?.[1] ?? ownerId(cells.at(-1));
    if (a && blocked[cells[0]] === 2) pts[0] = pinPoint(cells[0], a);
    if (b && blocked[cells.at(-1)] === 2) pts[pts.length - 1] = pinPoint(cells.at(-1), b);
    return pts.filter((p, k) => k === 0 || k === pts.length - 1 || !((pts[k - 1][0] === p[0] && pts[k + 1][0] === p[0]) || (pts[k - 1][1] === p[1] && pts[k + 1][1] === p[1])));
  };
  const out = pieces.map(p => ({ tree: p.tree, kind: p.kind, trunk: p.trunk, ends: p.trunk ? p.ends : [trees.find(t => t.id === p.tree).root, p.ends[0]], pts: toPts(p.cells, p.trunk ? p.ends : [p.ends[0], null]) }));

  // one route per real link: the path between its two pins inside its tree
  const routes = [], failed = [], load = [];
  for (const l of links) {
    const t = trees.findIndex(tr => tr.links.includes(l)); if (t < 0) continue;
    const A = pinRec[t]?.[l.from], B = pinRec[t]?.[l.to];
    if (!A || !B) { failed.push(l); continue; }
    const adj = treeCells[t], targets = new Set(B);
    const prev = new Map(A.map(a => [a, -1])), q = [...A];
    let b = null;
    while (q.length) {
      const c = q.shift(); if (targets.has(c)) { b = c; break; }
      // a part with several pins on this tree joins them through itself
      const viaPart = Object.values(pinRec[t]).find(list => list.includes(c)) || [];
      for (const n of [...(adj.get(c) || []), ...viaPart]) { if (prev.has(n)) continue; prev.set(n, c); q.push(n); }
    }
    if (b == null) { failed.push(l); continue; }
    const cells = []; for (let c = b; c !== -1; c = prev.get(c)) cells.push(c);
    cells.reverse();
    // a hop through a part (between two of its pins) starts a new polyline
    const runs = [[cells[0]]];
    for (let k = 1; k < cells.length; k++) {
      const p = cells[k - 1], c = cells[k];
      if (Math.abs(p - c) !== 1 && Math.abs(p - c) !== NX) runs.push([c]); else runs.at(-1).push(c);
    }
    const parts = runs.filter(r => r.length > 1).map(r => toPts(r));
    routes.push({ ends: [l.from, l.to], tree: trees[t].id, kind: l.kind, role: l.role || l.kind, bits: l.bits, nets: l.nets, pts: parts[0], more: parts.slice(1) });
    const ld = load[t] ||= new Map();
    for (const c of cells) ld.set(c, (ld.get(c) || 0) + 1);
  }
  // The main bus: where a wire carries more than one link it is the trunk
  // (drawn thick); the short stubs to single parts are branches.
  const mainBus = trees.find(t => t.kind === 'data')?.id, mt = trees.findIndex(t => t.id === mainBus);
  const drawn = [];
  pieces.forEach((p, k) => {
    const o = out[k];
    if (p.tree !== mainBus) { drawn.push({ ...o, trunk: false }); return; }
    const ld = load[mt] || new Map(), runs = [];
    p.cells.forEach((c, i) => {
      const hot = (ld.get(c) || 0) > 1;
      if (!runs.length || runs.at(-1).hot !== hot) runs.push({ hot, cells: i ? [p.cells[i - 1], c] : [c] });
      else runs.at(-1).cells.push(c);
    });
    for (const r of runs) if (r.cells.length > 1) drawn.push({ ...o, trunk: r.hot, pts: toPts(r.cells) });
  });
  return { pieces: drawn, joins, hops, pads, routes, mainBus, trees: trees.map(t => ({ id: t.id, kind: t.kind, root: t.root, terms: t.terms, failed: t.failed || [] })), failed };
}

// round each corner of an orthogonal polyline with a small 45-degree cut
export function chamfer(pts, r) {
  if (pts.length < 3) return pts.map(p => p.slice());
  const out = [pts[0].slice()];
  for (let k = 1; k < pts.length - 1; k++) {
    const [a, p, b] = [pts[k - 1], pts[k], pts[k + 1]];
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const c = Math.min(r, la / 2, lb / 2);
    out.push([p[0] + (a[0] - p[0]) / la * c, p[1] + (a[1] - p[1]) / la * c], [p[0] + (b[0] - p[0]) / lb * c, p[1] + (b[1] - p[1]) / lb * c]);
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

// Small tags beside the main wires: what each one carries (data, address or
// control, as machine.json's links say). Only wires shared by several links and
// the address wires get one; a tag sits on a stretch that carries nothing
// else, in free street space. No room, no tag.
export function wireTags(slots, { routes, pads }, w, h) {
  const key = (x, z) => `${x},${z}`, at = new Map();
  const walk = (pts, fn) => { for (let k = 1; k < pts.length; k++) {
    const [x0, z0] = pts[k - 1], [x1, z1] = pts[k], n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2));
    for (let t = 0; t <= n; t++) fn(x0 + (x1 - x0) * t / n, z0 + (z1 - z0) * t / n);
  } };
  const groups = new Map();
  for (const r of routes) {
    const g = `${r.tree}|${r.role}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
    for (const pts of [r.pts, ...r.more]) walk(pts, (x, z) => { const k = key(x, z); if (!at.has(k)) at.set(k, new Set()); at.get(k).add(g); });
  }
  const wires = [...at].map(([k, who]) => [...k.split(',').map(Number), who]);
  const boxes = [...slots.map(s => ({ left: s.at[0], right: s.at[0] + s.size[0], top: s.at[1], bottom: s.at[1] + s.size[2] })),
    ...pads.map(p => ({ left: p.at[0] - 1.6, right: p.at[0] + 1.6, top: p.at[1] - 1.6, bottom: p.at[1] + 1.6 }))];
  const tags = [];
  // a tag keeps further from other wires than from its own, so it can't be misread
  const free = (b, g) => !boxes.some(o => intersects(b, o, 1)) && !wires.some(([x, z, who]) => { const m = who.has(g) ? 2 : 6; return x > b.left - m && x < b.right + m && z > b.top - m && z < b.bottom + m; });
  for (const [g, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const role = list[0].role;
    // one tag per separate wire: the address wire splits towards two parts
    const spots = role === 'addr' ? list.map(r => [r]) : list.length > 1 ? (role === 'ctrl' ? [list, list] : [list]) : [];
    for (const links of spots) {
      let best = null;
      for (const r of links) for (const pts of [r.pts, ...r.more]) for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1], pts[k]], flat = a[1] === b[1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.round(len / 2);
        for (let t = 0; t <= n; t++) {
          const x = a[0] + (b[0] - a[0]) * t / n, z = a[1] + (b[1] - a[1]) * t / n;
          if ([...(at.get(key(x, z)) || [])].some(o => o !== g)) continue;
          for (const side of [-1, 1]) {
            const cx = flat ? x : x + side * (w / 2 + 3.5), cz = flat ? z + side * (h / 2 + 3) : z;
            const box = { left: cx - w / 2, right: cx + w / 2, top: cz - h / 2, bottom: cz + h / 2 };
            const near = Math.min(Infinity, ...tags.map(q => Math.hypot(q.x - cx, q.z - cz)));
            if (near < 30 || !free(box, g)) continue;
            // the middle of a long stretch, away from the tags already placed
            const cost = Math.abs(t / n - 0.5) * 30 - Math.min(len, 120) * 0.3 - (Number.isFinite(near) ? Math.min(near, 160) * 0.2 : 0);
            if (!best || cost < best.cost) best = { cost, x: cx, z: cz, role, box };
          }
        }
      }
      if (best) { tags.push(best); boxes.push(best.box); }
    }
  }
  return tags.map(({ x, z, role }) => ({ x, z, role }));
}
