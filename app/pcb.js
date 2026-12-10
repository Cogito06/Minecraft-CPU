// Day look: dress the board as a printed circuit, built from blocks.
//  - every plate gets a lower apron step around it, with small lamps along the
//    edge and access hatches in the corners;
//  - the plate top carries a die-shot hint in a darker shade of its own colour:
//    storage as a grid of cells, arithmetic as stripes, control as random logic;
//  - each real bus in machine.json is routed through the streets as a bundle of
//    copper strands with 45-degree bends, ending in rows of gold vias.
import * as THREE from '../vendor/three.module.js';
import { blockMaterial } from './blocks.js';

const box = new THREE.BoxGeometry(1, 1, 1);
function instanced(list, mat) {
  const mesh = new THREE.InstancedMesh(box, mat, Math.max(1, list.length)), m4 = new THREE.Matrix4();
  list.forEach((q, i) => { m4.makeScale(q.w, q.h, q.d); m4.setPosition(q.x, q.y, q.z); mesh.setMatrixAt(i, m4); });
  mesh.count = list.length; mesh.receiveShadow = true;
  return mesh;
}

// slots: [{ id, group, at:[x,z], size:[w,h,d] }], pads: id -> [x0,z0,x1,z1]
export function dressBoard(scene, { slots, buses, routes, pads, toneOf, kindOf, block: C, padH, board }) {
  const group = new THREE.Group(); scene.add(group);
  const APRON = C * 1.5, stepH = padH * 0.5;
  const aprons = {};

  // 1. apron steps, lamps and hatches
  const lamp = blockMaterial({ color: 0xf4ead0, kind: 'concrete', size: C, jitter: 0.05, emissive: 0xffdc9a, emissiveIntensity: 0.55 });
  const hatch = blockMaterial({ color: 0xb4b0a6, kind: 'stone', size: C, jitter: 0.08, metalness: 0.35, roughness: 0.55 });
  const lamps = [], hatches = [];
  for (const s of slots) {
    const [x0, z0, x1, z1] = pads[s.id];
    const a = [x0 - APRON, z0 - APRON, x1 + APRON, z1 + APRON];
    aprons[s.id] = a;
    const tone = toneOf(s);
    const top = blockMaterial({ color: tone.clone().multiplyScalar(0.62), kind: kindOf(s), size: C, jitter: 0.25, patch: 0.25, seam: 0.5,
      rim: a, rimDark: 0.3 });
    const side = blockMaterial({ color: tone.clone().lerp(new THREE.Color(0x2a2c30), 0.6), kind: 'bricks', size: C, jitter: 0.1 });
    const step = new THREE.Mesh(new THREE.BoxGeometry(a[2] - a[0], stepH, a[3] - a[1]), [side, side, top, side, side, side]);
    step.position.set((a[0] + a[2]) / 2, stepH / 2, (a[1] + a[3]) / 2);
    step.receiveShadow = true; step.userData.slot = s.id; group.add(step);
    // lamps every few blocks along the two long sides of the apron, set into its middle
    const yL = stepH + 0.12 * C, mid = APRON / 2;
    const every = C * 6;
    for (let x = x0 + every / 2; x < x1 - C; x += every) {
      lamps.push({ x, y: yL, z: z0 - mid, w: C, h: 0.3 * C, d: C * 0.6 }, { x, y: yL, z: z1 + mid, w: C, h: 0.3 * C, d: C * 0.6 });
    }
    for (let z = z0 + every / 2; z < z1 - C; z += every) {
      lamps.push({ x: x0 - mid, y: yL, z, w: C * 0.6, h: 0.3 * C, d: C }, { x: x1 + mid, y: yL, z, w: C * 0.6, h: 0.3 * C, d: C });
    }
    for (const [cx, cz] of [[a[0], a[1]], [a[2], a[1]], [a[0], a[3]], [a[2], a[3]]]) {
      const hx = cx + (cx < x0 ? APRON / 2 : -APRON / 2), hz = cz + (cz < z0 ? APRON / 2 : -APRON / 2);
      hatches.push({ x: hx, y: stepH + 0.1 * C, z: hz, w: APRON * 0.8, h: 0.2 * C, d: APRON * 0.8 });
    }
    // die-shot hint on the plate itself: a pale shade of the plate's own colour, coarse enough to read from the hero view
    const pale = tone.clone().lerp(new THREE.Color(0xf4efe4), 0.5);
    const ink = blockMaterial({ color: pale, kind: kindOf(s), size: C, jitter: 0.15, emissive: pale, emissiveIntensity: 0.12 });
    const pts = [], yI = padH + 0.15 * C, hI = 0.3 * C;
    const ix0 = x0 + C * 2, ix1 = x1 - C * 2, iz0 = z0 + C * 2, iz1 = z1 - C * 2;
    if (s.group === 'memory') {            // cell array: squares on a regular pitch
      const p = C * 5;
      for (let x = ix0; x + C * 3 <= ix1; x += p) for (let z = iz0; z + C * 3 <= iz1; z += p) pts.push({ x: x + C * 1.5, y: yI, z: z + C * 1.5, w: C * 3, h: hI, d: C * 3 });
    } else if (s.group === 'compute') {    // datapath slices: long stripes, one per bit
      const p = C * 5;
      for (let z = iz0; z + C * 2 <= iz1; z += p) pts.push({ x: (ix0 + ix1) / 2, y: yI, z: z + C, w: ix1 - ix0, h: hI, d: C * 2 });
    } else if (s.group === 'control') {    // random logic: scattered blocks of mixed size
      let seed = s.id.split('').reduce((t, ch) => t * 31 + ch.charCodeAt(0), 7) % 2147483646 + 1;
      const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
      const n = Math.round((ix1 - ix0) * (iz1 - iz0) / (C * C) * 0.1);
      for (let i = 0; i < n; i++) {
        const w = C * (2 + Math.floor(rnd() * 3)), d = C * (1 + Math.floor(rnd() * 3));
        const x = ix0 + Math.floor(rnd() * ((ix1 - ix0 - w) / C)) * C, z = iz0 + Math.floor(rnd() * ((iz1 - iz0 - d) / C)) * C;
        pts.push({ x: x + w / 2, y: yI, z: z + d / 2, w, h: hI, d });
      }
    } else {                                // i/o and paths: a frame of pads round the edge
      for (let x = ix0; x + C <= ix1; x += C * 3) pts.push({ x: x + C / 2, y: yI, z: iz0 + C / 2, w: C, h: hI, d: C }, { x: x + C / 2, y: yI, z: iz1 - C / 2, w: C, h: hI, d: C });
    }
    if (pts.length) { const art = instanced(pts, ink); art.userData.slot = s.id; art.userData.art = true; group.add(art); }
  }
  group.add(instanced(lamps, lamp), instanced(hatches, hatch));

  // 2. bus routing on a block grid through the streets
  const gx0 = board.x, gz0 = board.z, NX = Math.floor(board.w / C), NZ = Math.floor(board.d / C);
  const STRANDS = [-2, 0, 2].map(k => k * C);           // three strands, one block apart
  const clear = C * 2.5 + 0.01;                          // centreline clearance from an apron
  const blocked = new Uint8Array(NX * NZ);
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
    const x = gx0 + (i + 0.5) * C, z = gz0 + (j + 0.5) * C;
    if (i < 2 || j < 2 || i >= NX - 2 || j >= NZ - 2) { blocked[i * NZ + j] = 1; continue; }
    for (const s of slots) { const a = aprons[s.id]; if (x > a[0] - clear && x < a[2] + clear && z > a[1] - clear && z < a[3] + clear) { blocked[i * NZ + j] = 1; break; } }
  }
  const used = new Float32Array(NX * NZ);
  const cellOf = (x, z) => [Math.floor((x - gx0) / C), Math.floor((z - gz0) / C)];
  const centre = (i, j) => [gx0 + (i + 0.5) * C, gz0 + (j + 0.5) * C];
  // a port: the middle of the side of a slot that faces the other end, just outside the clearance
  function ports(s, toward) {
    const a = aprons[s.id], cx = (a[0] + a[2]) / 2, cz = (a[1] + a[3]) / 2;
    const dx = toward[0] - cx, dz = toward[1] - cz;
    const sides = [
      { n: [1, 0], edge: [a[2], cz], score: dx },
      { n: [-1, 0], edge: [a[0], cz], score: -dx },
      { n: [0, 1], edge: [cx, a[3]], score: dz },
      { n: [0, -1], edge: [cx, a[1]], score: -dz },
    ].sort((p, q) => q.score - p.score);
    const out = [];
    for (const p of sides) {
      const k = clear + C;
      const [i, j] = cellOf(p.edge[0] + p.n[0] * k, p.edge[1] + p.n[1] * k);
      if (i >= 0 && j >= 0 && i < NX && j < NZ && !blocked[i * NZ + j]) out.push({ ...p, i, j });
    }
    return out;
  }
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function route(from, to) {
    // A* over (cell, direction); turns cost, 45-degree moves cost a little more
    const N = NX * NZ * 8, g = new Float32Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
    const heap = []; const push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const h = (i, j) => Math.max(Math.abs(i - to.i), Math.abs(j - to.j)) + 0.41 * Math.min(Math.abs(i - to.i), Math.abs(j - to.j));
    const d0 = DIRS.findIndex(([a, b]) => a === from.n[0] && b === from.n[1]);
    const k0 = (from.i * NZ + from.j) * 8 + d0; g[k0] = 0; push(h(from.i, from.j), k0);
    let end = -1;
    while (heap.length) {
      const [, k] = pop(); const d = k % 8, c = (k - d) / 8, i = Math.floor(c / NZ), j = c % NZ;
      if (i === to.i && j === to.j) { end = k; break; }
      for (let nd = 0; nd < 8; nd++) {
        const [a, b] = DIRS[nd], ni = i + a, nj = j + b;
        if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ || blocked[ni * NZ + nj]) continue;
        if (a && b && (blocked[ni * NZ + j] || blocked[i * NZ + nj])) continue;
        const [pa, pb] = DIRS[d], turn = nd === d ? 0 : a * pa + b * pb > 0 ? 2.5 : 30; // 45-degree bends only
        const step = (a && b ? 1.5 : 1) * (used[ni * NZ + nj] ? 0.7 : 1);
        const nk = (ni * NZ + nj) * 8 + nd, ng = g[k] + step + turn;
        if (ng < g[nk]) { g[nk] = ng; prev[nk] = k; push(ng + h(ni, nj), nk); }
      }
    }
    if (end < 0) return null;
    const cells = []; for (let k = end; k >= 0; k = prev[k]) { const c = Math.floor(k / 8); cells.push([Math.floor(c / NZ), c % NZ]); }
    return cells.reverse();
  }
  const owner = new Map();
  const traces = [], vias = [];
  if (routes) {
    // planned board (layout.js boardLayout): the drawn wires are the router's
    // pieces, each a flat copper strip along a polyline with small 45-degree
    // cuts; data wires are wider than control wires, the A bus trunk widest.
    // Each real link also gets a raised overlay strip, shown only while one of
    // its two parts is pointed at.
    const { pieces = [], links = [], pads: pinPads = [], joins = [] } = routes;
    const strip = (pts, w, h, y) => {
      const out = [], cut = cutCorners(pts, 2);
      for (let k = 0; k < cut.length - 1; k++) {
        const [x0, z0] = cut[k], [x1, z1] = cut[k + 1], len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.01) continue;
        out.push({ x: (x0 + x1) / 2, y: y + h / 2, z: (z0 + z1) / 2, w: len + (x0 === x1 || z0 === z1 ? w : w * 0.4), h, d: w, ry: -Math.atan2(z1 - z0, x1 - x0) });
      }
      return out;
    };
    const along = (pts) => {
      const path = [];
      for (let k = 0; k < pts.length - 1; k++) {
        const [x0, z0] = pts[k], [x1, z1] = pts[k + 1], n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / C));
        for (let t = 0; t < n; t++) path.push([x0 + (x1 - x0) * t / n - 0.5, z0 + (z1 - z0) * t / n - 0.5]);
      }
      return path;
    };
    for (const p of pieces) {
      const thick = p.trunk && p.tree === routes.mainBus, w = thick ? 3.2 : p.kind === 'data' ? 2 : 1, h = p.kind === 'data' ? 0.5 * C : 0.3 * C;
      traces.push({ ends: p.ends, kind: p.kind, cells: strip(p.pts, w, h, 0), path: along(p.pts) });
    }
    for (const l of links) {
      const w = l.kind === 'data' ? 2.8 : 1.8;
      traces.push({ ends: l.ends, kind: l.kind, overlay: true, cells: [l.pts, ...(l.more || [])].flatMap(pts => strip(pts, w, 0.35 * C, 0.5 * C + 0.05)), path: along(l.pts) });
    }
    for (const q of pinPads) vias.push({ x: q.at[0] + q.n[0] * (APRON + 1.4), y: 0.35 * C, z: q.at[1] + q.n[1] * (APRON + 1.4), w: q.kind === 'data' ? 2.6 : 1.8, h: 0.7 * C, d: q.kind === 'data' ? 2.6 : 1.8 });
    for (const j of joins) vias.push({ x: j.at[0], y: 0.4 * C, z: j.at[1], w: j.kind === 'data' ? 3 : 1.8, h: 0.8 * C, d: j.kind === 'data' ? 3 : 1.8 });
  } else for (const [a, b] of buses) {
    const A = slots.find(s => s.id === a), B = slots.find(s => s.id === b); if (!A || !B) continue;
    const ca = [A.at[0] + A.size[0] / 2, A.at[1] + A.size[2] / 2], cb = [B.at[0] + B.size[0] / 2, B.at[1] + B.size[2] / 2];
    let cells = null, pa, pb;
    outer: for (const p of ports(A, cb)) for (const q of ports(B, ca)) { cells = route(p, q); if (cells) { pa = p; pb = q; break outer; } }
    if (!cells) continue;
    for (const [i, j] of cells) used[i * NZ + j] = 1;
    // polyline: apron edge, port, the corners of the route, port, apron edge
    const pts = [[pa.edge[0], pa.edge[1]]];
    for (let k = 0; k < cells.length; k++) {
      const c = centre(...cells[k]);
      if (k === 0 || k === cells.length - 1) { pts.push(c); continue; }
      const [i0, j0] = cells[k - 1], [i1, j1] = cells[k], [i2, j2] = cells[k + 1];
      if (i1 - i0 !== i2 - i1 || j1 - j0 !== j2 - j1) pts.push(c);
    }
    pts.push([pb.edge[0], pb.edge[1]]);
    // straighten the stubs: the port sits on the side's normal through the edge midpoint
    pts[1] = [pa.n[0] ? pts[1][0] : pts[0][0], pa.n[1] ? pts[1][1] : pts[0][1]];
    const L = pts.length - 1;
    pts[L - 1] = [pb.n[0] ? pts[L - 1][0] : pts[L][0], pb.n[1] ? pts[L - 1][1] : pts[L][1]];
    const mine = [];
    for (const o of STRANDS) {
      const off = offsetLine(pts, o);
      for (let k = 0; k < off.length - 1; k++) {
        const [x0, z0] = off[k], [x1, z1] = off[k + 1], len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(len / (C * 0.35)));
        for (let t = 0; t <= n; t++) {
          const x = x0 + (x1 - x0) * t / n, z = z0 + (z1 - z0) * t / n;
          const key = Math.floor(x / C) + ',' + Math.floor(z / C);
          if (owner.has(key)) continue;
          owner.set(key, a + b); mine.push({ x: (Math.floor(x / C) + 0.5) * C, y: 0.25 * C, z: (Math.floor(z / C) + 0.5) * C, w: C, h: 0.5 * C, d: C });
        }
      }
      // a via where each strand leaves the plate, just outside the apron
      for (const [p, e] of [[pa, off[0]], [pb, off[off.length - 1]]]) {
        const x = e[0] + p.n[0] * C * 1.5, z = e[1] + p.n[1] * C * 1.5;
        vias.push({ x: (Math.floor(x / C) + 0.5) * C, y: 0.35 * C, z: (Math.floor(z / C) + 0.5) * C, w: C, h: 0.7 * C, d: C });
      }
    }
    // the middle strand, block by block, carries the travelling pulses
    const mid = offsetLine(pts, 0), path = [];
    for (let k = 0; k < mid.length - 1; k++) {
      const [x0, z0] = mid[k], [x1, z1] = mid[k + 1], n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / C));
      for (let t = 0; t < n; t++) path.push([x0 + (x1 - x0) * t / n - 0.5, z0 + (z1 - z0) * t / n - 0.5]);
    }
    traces.push({ ends: [a, b], cells: mine, path });
  }
  const viaMat = blockMaterial({ color: 0xe2b65a, kind: 'concrete', size: C, jitter: 0.1, metalness: 0.55, roughness: 0.4 });
  group.add(instanced(vias, viaMat));
  return { group, aprons, traces, stepH };
}

// cut each corner of an orthogonal polyline at 45 degrees
function cutCorners(pts, r) {
  if (pts.length < 3) return pts.map(p => p.slice());
  const out = [pts[0].slice()];
  for (let k = 1; k < pts.length - 1; k++) {
    const [a, p, b] = [pts[k - 1], pts[k], pts[k + 1]];
    const la = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1, c = Math.min(r, la / 2, lb / 2);
    out.push([p[0] + (a[0] - p[0]) / la * c, p[1] + (a[1] - p[1]) / la * c], [p[0] + (b[0] - p[0]) / lb * c, p[1] + (b[1] - p[1]) / lb * c]);
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

// offset a polyline sideways by o, keeping corners mitred
function offsetLine(pts, o) {
  if (!o) return pts.map(p => p.slice());
  const nrm = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
  return pts.map((p, k) => {
    const n1 = k > 0 ? nrm(pts[k - 1], p) : nrm(p, pts[k + 1]);
    const n2 = k < pts.length - 1 ? nrm(p, pts[k + 1]) : n1;
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const s = o / Math.max(0.35, mx * n1[0] + mz * n1[1]);
    return [p[0] + mx * s, p[1] + mz * s];
  });
}
