import { motion, slotColors, slateTexture, signalLight, beacons } from './night.js';
import { makeIsland, islandUnit, islandDepth, flicker } from './world.js';
import { THREE, loadSchem, buildModule, buildGhost, fitModuleToBox, capSlotHeights, setGroupOpacity, makeIsoCamera, frame, addLights, project, makeStage, makeContactShadow, flowWires } from './voxel.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import * as D from './data.js';
import { silhouetteFrame, placeLabel } from './layout.js';
import { tex as PX, isoIcon, url as pxUrl } from './pixel.js';
try { await document.fonts.load('12px Pixel'); } catch { /* fall back to system font */ }

const $ = (id) => document.getElementById(id);
const isNarrow = () => window.matchMedia('(max-width: 860px)').matches;
const night = () => true;

let data;
try { data = await D.loadAll(); } catch (e) { $('loading').textContent = '数据没有加载出来，请稍后刷新。'; throw e; }
const M = data.machine;
document.querySelector(`[data-layout="${data.realLayout ? 'real' : 'fit'}"]`)?.setAttribute('aria-current', 'page');
// Slot diagram: pack the parts into balanced columns so the board is a full,
// even rectangle. Wide parts span several columns at the top. Presentation only.
if (!data.realLayout) {
  const g = 8, ws = M.slots.map(s => s.size[0]);
  const cw = ws.slice().sort((a, b) => ws.filter(v => v === b).length - ws.filter(v => v === a).length)[0];
  const span = s => Math.max(1, Math.round((s.size[0] + g) / (cw + g)));
  let best = null;
  for (let k = 3; k <= 8; k++) {
    const h = Array(k).fill(0), at = {};
    let c = 0;
    for (const s of M.slots.filter(s => span(s) > 1).sort((a, b) => b.size[2] - a.size[2])) {
      const n = Math.min(k, span(s)); if (c + n > k) c = 0;
      const top = Math.max(...h.slice(c, c + n));
      at[s.id] = [c * (cw + g) + (n * cw + (n - 1) * g - s.size[0]) / 2, top];
      for (let i = c; i < c + n; i++) h[i] = top + s.size[2] + g;
      c += n;
    }
    for (const s of M.slots.filter(s => span(s) === 1).sort((a, b) => b.size[2] - a.size[2])) {
      const i = h.indexOf(Math.min(...h));
      at[s.id] = [i * (cw + g) + (cw - s.size[0]) / 2, h[i]]; h[i] += s.size[2] + g;
    }
    const H = Math.max(...h) - g, W = k * (cw + g) - g;
    const score = (H - Math.min(...h) + g) + Math.abs(W / H - 1.45) * 120;
    if (!best || score < best.score) best = { score, at };
  }
  for (const s of M.slots) s.at = best.at[s.id];
}
const slotById = Object.fromEntries(M.slots.map((s) => [s.id, s]));
$('partPicker').insertAdjacentHTML('beforeend', M.slots.map(s => `<option value="${D.esc(s.id)}">${D.esc(s.name)}</option>`).join(''));
$('partPicker').addEventListener('change', e => { if (e.target.value) openDrawer(e.target.value); e.target.value = ''; });
const lastEventT = data.events.length ? data.events[data.events.length - 1].t : Date.now();
const NOW = M.sample ? lastEventT : Math.max(Date.now(), lastEventT);
const T0 = Date.parse(M.started + 'T00:00:00');
let T = NOW; // the moment being shown

/* ---------- header ---------- */
$('kicker').textContent = M.kicker || '';
$('title').textContent = M.title;
$('lede').textContent = M.lede || '';
const st = D.stats(data);
$('meta').textContent = [[st.people, '人'], [st.agents, '个 agent'], [st.submissions, '次提交']].filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}`).join(' · ');
$('cta').href = D.claimURL(M);
D.applyPageMetadata('index');

/* ---------- 3D ---------- */
const canvas = $('gl');
const box = $('canvasBox');
const stage = makeStage(canvas);
const renderer = stage.renderer;
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = false;
const scene = stage.scene;
if (night()) stage.setSky('#16294a', '#0a1424'); else stage.setSky('#a3d2f3', '#5d9dd5');
const cam = makeIsoCamera(1);
stage.setCamera(cam);
const controls = new OrbitControls(cam, canvas);
controls.enableDamping = !motion.matches;
controls.dampingFactor = 0.08;
controls.minZoom = 0.6; controls.maxZoom = 8;
controls.maxPolarAngle = Math.PI * 0.47;
controls.screenSpacePanning = true;

// board footprint
let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
for (const s of M.slots) {
  minX = Math.min(minX, s.at[0]); minZ = Math.min(minZ, s.at[1]);
  maxX = Math.max(maxX, s.at[0] + s.size[0]); maxZ = Math.max(maxZ, s.at[1] + s.size[2]);
}
const PAD = data.realLayout ? 2 : 7;
const BW = maxX - minX + PAD * 2, BD = maxZ - minZ + PAD * 2;
// Cut the real-layout platform to the convex outline of its actual slot pads.
// Schematic coordinates and rotations stay intact; empty rectangular corners go.
const footprintPoints = M.slots.flatMap(s => [s.at[0]-4,s.at[0]+s.size[0]+4].flatMap(x =>
  [s.at[1]-4,s.at[1]+s.size[2]+4].map(z => ({x,z})))).sort((a,b) => a.x-b.x || a.z-b.z);
const cross = (a,b,c) => (b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
function hullHalf(points) {
  const out=[]; for (const p of points) { while(out.length>1 && cross(out.at(-2),out.at(-1),p)<=0) out.pop(); out.push(p); }
  out.pop(); return out;
}
const platformHull=[...hullHalf(footprintPoints),...hullHalf([...footprintPoints].reverse())];

addLights(scene, night());
const NIGHT = night();
const PADH = data.realLayout ? 10 : 4; // readable plate edge at either overview scale
// The board is a night-time floating island. In the real layout each part
// gets its own island, joined by narrow bridges that carry the buses.
const medianSide = (() => { const v = M.slots.map(s => Math.min(s.size[0], s.size[2])).sort((a, b) => a - b); return v[v.length >> 1]; })();
const UNIT = data.realLayout ? Math.max(8, medianSide / 7) : islandUnit(BW, BD);
if (data.realLayout) {
  const m = UNIT * 1.2, bw = UNIT * 1.6;
  const rects = M.slots.map(s => ({ x: s.at[0] - m, z: s.at[1] - m, w: s.size[0] + m * 2, d: s.size[2] + m * 2 }));
  for (const [a, b] of M.buses || []) {
    const A = slotById[a], B = slotById[b]; if (!A || !B) continue;
    const ax = A.at[0] + A.size[0] / 2, az = A.at[1] + A.size[2] / 2, bx = B.at[0] + B.size[0] / 2, bz = B.at[1] + B.size[2] / 2;
    rects.push({ x: Math.min(ax, bx) - bw / 2, z: az - bw / 2, w: Math.abs(bx - ax) + bw, d: bw });
    rects.push({ x: bx - bw / 2, z: Math.min(az, bz) - bw / 2, w: bw, d: Math.abs(bz - az) + bw });
  }
  makeIsland(scene, rects, { unit: UNIT, torchEvery: UNIT * 14, bridgeMax: bw + 1 });
} else {
  makeIsland(scene, [{ x: minX - PAD, z: minZ - PAD, w: BW, d: BD }], { unit: UNIT, torchEvery: 72 });
}

// a label printed flat on the board, along the front edge of each part
function boardLabel(s) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = NIGHT ? 'rgba(220,236,252,.95)' : 'rgba(18,30,48,.92)';
  g.font = '84px Pixel, ui-monospace, Menlo, Consolas, monospace';
  const t1 = s.id.toUpperCase().replace('_', '/');
  g.fillText(t1, 4, 88);
  const w1 = g.measureText(t1).width;
  g.fillStyle = NIGHT ? 'rgba(160,190,220,.8)' : 'rgba(40,60,85,.7)';
  g.font = '48px Pixel, ui-monospace, Menlo, Consolas, monospace';
  g.fillText(s.size.join('×'), w1 + 30, 86);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const w = s.size[0] + 4, h = w * 160 / 1024;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(s.at[0] - 2 + w / 2, PADH + 0.06, s.at[1] + s.size[2] - h / 2);
  scene.add(m);
}
M.slots.forEach(boardLabel);

// Technical ink is one board-sized decal: ticks, numbered footprints and routing.
// Keep this separate from the pixel materials so zoomed-in blocks stay sharp.
if (!data.realLayout) {
  const c = document.createElement('canvas');
  const density = Math.min(4, (data.realLayout ? 3072 : 2048) / Math.max(BW, BD));
  c.width = Math.ceil(BW * density); c.height = Math.ceil(BD * density);
  const g = c.getContext('2d');
  const x0 = minX - PAD, z0 = minZ - PAD;
  g.scale(density, density); g.translate(-x0, -z0);
  const unit = data.realLayout ? 6 : 1;
  g.lineWidth = 0.9 * unit;
  g.strokeStyle = NIGHT ? 'rgba(137,190,218,.65)' : 'rgba(33,65,88,.65)';
  g.fillStyle = NIGHT ? '#b5d1e0' : '#324e63';
  g.font = `${4 * unit}px Pixel, monospace`;
  M.slots.forEach((s, i) => {
    g.strokeRect(s.at[0] - 4, s.at[1] - 4, s.size[0] + 8, s.size[2] + 8);
    g.fillText(String(i + 1).padStart(2, '0'), s.at[0], s.at[1] - 6 * unit);
  });
  const tick = data.realLayout ? 100 : 16;
  g.beginPath();
  for (let x = Math.ceil(x0 / tick) * tick, i = 0; x <= maxX + PAD; x += tick, i++) {
    const length = (i % 5 === 0 ? 3 : 1.5) * unit;
    g.moveTo(x, z0 + unit); g.lineTo(x, z0 + unit + length);
    g.moveTo(x, maxZ + PAD - unit); g.lineTo(x, maxZ + PAD - unit - length);
  }
  for (let z = Math.ceil(z0 / tick) * tick, i = 0; z <= maxZ + PAD; z += tick, i++) {
    const length = (i % 5 === 0 ? 3 : 1.5) * unit;
    g.moveTo(x0 + unit, z); g.lineTo(x0 + unit + length, z);
    g.moveTo(maxX + PAD - unit, z); g.lineTo(maxX + PAD - unit - length, z);
  }
  g.stroke();
  if (data.realLayout) {
    // Sparse crosshairs remain legible in the open lanes at overview distance.
    g.strokeStyle = NIGHT ? 'rgba(166,202,224,.28)' : 'rgba(34,64,88,.26)';
    g.lineWidth = 2;
    g.beginPath();
    for (let x = Math.ceil(x0 / 128) * 128; x < maxX + PAD; x += 128) {
      for (let z = Math.ceil(z0 / 128) * 128; z < maxZ + PAD; z += 128) {
        g.moveTo(x - 7, z); g.lineTo(x + 7, z);
        g.moveTo(x, z - 7); g.lineTo(x, z + 7);
      }
    }
    g.stroke();
    // Orthogonal routes follow machine.json buses and pass below the raised pads.
    for (const [a, b] of M.buses || []) {
      const A = slotById[a], B = slotById[b]; if (!A || !B) continue;
      const ax = A.at[0] + A.size[0] / 2, az = A.at[1] + A.size[2] / 2;
      const bx = B.at[0] + B.size[0] / 2, bz = B.at[1] + B.size[2] / 2;
      g.beginPath(); g.moveTo(ax, az); g.lineTo(bx, az); g.lineTo(bx, bz);
      g.strokeStyle = 'rgba(173,45,25,.22)'; g.lineWidth = 15; g.stroke();
      g.strokeStyle = NIGHT ? '#f0a070' : '#b5432c'; g.lineWidth = 5; g.stroke();
      g.strokeStyle = 'rgba(255,179,111,.85)'; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = '#d5613a'; g.fillRect(bx - 5, az - 5, 10, 10);
    }
    const x = minX + 24, z = maxZ + 6;
    g.strokeStyle = g.fillStyle = NIGHT ? '#dbedf6' : '#20394e';
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(x, z); g.lineTo(x + 64, z);
    for (const dx of [0, 32, 64]) { g.moveTo(x + dx, z - 8); g.lineTo(x + dx, z + 8); }
    g.stroke();
    g.font = '24px Pixel, monospace'; g.fillText(D.text('scaleLabel'), x + 84, z + 8);
  }
  const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const ink = new THREE.Mesh(new THREE.PlaneGeometry(BW, BD), new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
  }));
  ink.rotation.x = -Math.PI / 2; ink.position.set(x0 + BW / 2, 0.05, z0 + BD / 2);
  scene.add(ink);
}

// buses (drawn until a real board.schem exists)
const busMeshes = [];
const wireOn = new THREE.MeshStandardMaterial({ color: 0xd9703f, emissive: 0xff7a3a, emissiveIntensity: 0.6, roughness: 0.5 });
const wireOff = new THREE.MeshStandardMaterial({ color: 0x5e4438, roughness: 0.9 });
const insideSlot = (x, z) => M.slots.some((s) => x >= s.at[0] - 3 && x < s.at[0] + s.size[0] + 3 && z >= s.at[1] - 3 && z < s.at[1] + s.size[2] + 3);
function addBus([a, b]) {
  // Real-scale routing is printed on the board in a single texture below.
  // Both views share bounded signal geometry.
  const A = slotById[a], B = slotById[b]; if (!A || !B) return;
  const ca = [A.at[0] + A.size[0] / 2, A.at[1] + A.size[2] / 2];
  const cb = [B.at[0] + B.size[0] / 2, B.at[1] + B.size[2] / 2];
  const cells = [];
  const unit = data.realLayout ? 8 : 1;
  const strands = [-unit, unit];
  const sx = Math.sign(cb[0] - ca[0]) || 1, sz = Math.sign(cb[1] - ca[1]) || 1;
  for (const o of strands) {
    for (let x = ca[0]; x !== cb[0] + sx && Math.abs(x - ca[0]) <= Math.abs(cb[0] - ca[0]); x += sx * unit) cells.push([x, ca[1] + o]);
    for (let z = ca[1]; z !== cb[1] + sz && Math.abs(z - ca[1]) <= Math.abs(cb[1] - ca[1]); z += sz * unit) cells.push([cb[0] + o, z]);
  }
  const keep = cells.filter(([x, z]) => !insideSlot(x, z));
  if (!keep.length) return;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(unit, unit * 0.16, unit * 0.6), wireOff, keep.length);
  const m4 = new THREE.Matrix4();
  keep.forEach(([x, z], i) => { m4.makeTranslation(x + 0.5, 0.07, z + 0.5); mesh.setMatrixAt(i, m4); });
  mesh.userData.ends = [a, b];
  mesh.userData.unit = unit;
  mesh.receiveShadow = true;
  // the middle strands, in order, for travelling signal pulses
  const path = [];
  for (let x = ca[0]; Math.abs(x - ca[0]) <= Math.abs(cb[0] - ca[0]); x += sx * unit) path.push([x, ca[1] - 1]);
  for (let z = ca[1]; Math.abs(z - ca[1]) <= Math.abs(cb[1] - ca[1]); z += sz * unit) path.push([cb[0] - 1, z]);
  mesh.userData.path = path.filter(([x, z]) => !insideSlot(x, z));
  scene.add(mesh); busMeshes.push(mesh);
}
(M.buses || []).forEach(addBus);
const PULSES = 3;
const pulseMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.5, 1.4),
  new THREE.MeshStandardMaterial({ color: 0xffd0a0, emissive: 0xff9a50, emissiveIntensity: 2.2 }), Math.max(1, (M.buses || []).length * PULSES));
pulseMesh.count = 0;
scene.add(pulseMesh);
function movePulses(time) {
  const m4 = new THREE.Matrix4(); let n = 0;
  for (const m of busMeshes) {
    if (m.material !== wireOn || !m.visible) continue;
    const p = m.userData.path; if (p.length < 4) continue;
    for (let k = 0; k < PULSES; k++) {
      const i = Math.floor(Math.floor(time / 480) * Math.max(1,p.length/24) + k * p.length / PULSES) % p.length;
      m4.makeScale(m.userData.unit, m.userData.unit, m.userData.unit);
      m4.setPosition(p[i][0] + 0.5, 0.5, p[i][1] + 0.5);
      pulseMesh.setMatrixAt(n++, m4);
    }
  }
  pulseMesh.count = n;
  pulseMesh.instanceMatrix.needsUpdate = true;
}
// slots
const slotObjs = {};
const hitboxes = [];
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
const padMats = {
  base: new THREE.MeshStandardMaterial({ color: NIGHT ? 0x2c3848 : 0xeef2f6, roughness: 0.55, metalness: NIGHT ? 0.25 : 0 }),
  baseSide: new THREE.MeshStandardMaterial({ color: NIGHT ? 0x141e2b : 0x78899c, roughness: 0.8 }),
  builtTop: new THREE.MeshStandardMaterial({ color: 0x303e4c, roughness: 0.75, metalness: 0.15 }),
  builtSide: new THREE.MeshStandardMaterial({ color: 0x101823, roughness: 0.8 }),
  edgeOpen: new THREE.LineBasicMaterial({ color: NIGHT ? 0xa8cbe4 : 0xb9c4d0, transparent: true, opacity: 0.8 }),
};
const EDGE = { integrated: 0x68d9d5, pass: 0x68d9d5, precheck: 0xf2b630, claimed: 0xf2b630, open: NIGHT ? 0x6a8099 : 0xb9c4d0 };
M.slots.forEach((s, index) => {
  const slotTop = new THREE.MeshStandardMaterial({ color: slotColors[index % slotColors.length], roughness: 0.9, emissive: slotColors[index % slotColors.length], emissiveIntensity: 0.13 });
  const spread = data.realLayout ? 44 : 16;
  const contact = makeContactShadow(s.size[0] + spread * 2, s.size[2] + spread * 2, NIGHT ? 0.78 : 0.66);
  // Key light comes from -X / +Z: the soft skirt falls toward +X / -Z.
  contact.position.set(s.at[0] + s.size[0] / 2 + spread * 0.22, 0.08, s.at[1] + s.size[2] / 2 - spread * 0.3);
  scene.add(contact);
  const pad = new THREE.Mesh(new THREE.BoxGeometry(s.size[0] + 4, PADH, s.size[2] + 4), padMats.base);
  pad.position.set(s.at[0] + s.size[0] / 2, PADH / 2, s.at[1] + s.size[2] / 2);
  pad.castShadow = true; pad.receiveShadow = true;
  scene.add(pad);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(pad.geometry), padMats.edgeOpen.clone());
  edge.position.copy(pad.position);
  scene.add(edge);
  const root = new THREE.Group();
  root.position.set(s.at[0], PADH + s.elevation, s.at[1]);
  const ghostOpen = buildGhost(s.size, 'open');
  const ghostBuild = buildGhost(s.size, 'building');
  root.add(ghostOpen, ghostBuild);
  let model = null;
  const hitHeight = Math.max(16, s.size[1]);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(s.size[0], hitHeight, s.size[2]), hitMat);
  hit.position.set(s.size[0] / 2, hitHeight / 2, s.size[2] / 2);
  hit.userData.slot = s.id;
  root.add(hit); hitboxes.push(hit);
  scene.add(root);
  const top = model ? model.userData.maxY - model.userData.minY + 1 : 16;
  slotObjs[s.id] = { root, ghostOpen, ghostBuild, model, pad, slotTop, edge, modelContact: null, top: Math.max(top, 16) + PADH, status: null, grow: 1 };
});
beacons(scene, M.slots.flatMap(s => [0.2,0.5,0.8].map(t => [s.at[0]+s.size[0]*t, PADH+1.1, s.at[1]+s.size[2]+1])), data.realLayout ? 5 : 2);
$('loading').textContent = D.text('loadingBase');

/* ---------- labels ---------- */
const labels = {};
for (const s of M.slots) {
  const b = document.createElement('button');
  b.className = 'pill';
  b.innerHTML = `<span class="dot"></span><span><b>${D.esc(s.name)}</b><small></small></span>`;
  b.addEventListener('click', () => openDrawer(s.id));
  b.addEventListener('pointerenter', () => { hoverId = s.id; });
  b.addEventListener('pointerleave', () => { if (hoverId === s.id) hoverId = null; });
  b.addEventListener('focus', () => { hoverId = s.id; });
  b.addEventListener('blur', () => { if (hoverId === s.id) hoverId = null; });
  $('labels').appendChild(b);
  labels[s.id] = b;
}

/* ---------- state ---------- */
let state;
function applyState(animate = true) {
  state = D.stateAt(data, T);
  for (const s of M.slots) {
    const o = slotObjs[s.id];
    const ss = state.slots[s.id];
    const stt = ss.status;
    const wasSolid = o.status && (o.status === 'pass' || o.status === 'integrated');
    const isSolid = D.solid(stt);
    o.ghostOpen.visible = stt === 'open' || (!o.model && false);
    o.ghostBuild.visible = stt === 'claimed' || ((stt === 'precheck' || isSolid) && !o.model);
    if (o.model) {
      o.model.visible = stt === 'precheck' || isSolid;
      setGroupOpacity(o.model, 1);
    }
    if (o.modelContact) o.modelContact.visible = !!o.model?.visible;
    const side = padMats.builtSide;
    const top = o.slotTop;
    const wall = o.model?.visible ? side : padMats.baseSide;
    o.pad.material = [wall, wall, top, wall, wall, wall];
    if (animate && !motion.matches && isSolid && !wasSolid && o.status !== null) o.grow = 0.02;
    o.status = stt;
    o.edgeBase = EDGE[stt] ?? EDGE.open;
    const pill = labels[s.id];
    pill.className = 'pill ' + stt + (selected === s.id ? ' sel' : '');
    pill.querySelector('small').textContent = D.statusText(ss);
    pill.setAttribute('aria-label', `${s.name} · ${D.statusText(ss)}`);
  }
  for (const m of busMeshes) {
    const [a, b] = m.userData.ends;
    m.material = state.goals.some(g => g.done && g.needs.includes(a) && g.needs.includes(b)) || (state.slots[a].status === 'integrated' && state.slots[b].status === 'integrated') ? wireOn : wireOff;
  }
  renderGoals();
  renderStories();
  renderTimeline();
}

function renderGoals() {
  $('goals').innerHTML = state.goals.map((g) => {
    let cls = 'goal', sub;
    if (g.done) { cls += ' done'; sub = `${D.fmtProgramDate(g.event)}算出`; }
    else if (!g.missing.length) { cls += ' ready'; sub = D.text('readyGoal'); }
    else sub = D.text('pendingGoal');
    const digits = D.site().display.goalDigits;
    const shown = g.done ? String(D.programResult(g.event) ?? g.screen ?? '').slice(0, digits) : '-'.repeat(digits);
    const parts = g.needs.map((id) => {
      const st = state.slots[id]?.status || 'open';
      const c = g.done || st === 'integrated' ? 'i' : st === 'open' ? 'o' : 'b';
      return `<i class="${c}" title="${D.esc(slotById[id]?.name || id)} · ${D.esc(D.statusText(state.slots[id]))}"></i>`;
    }).join('');
    return `<a class="${cls}" href="milestone.html?goal=${encodeURIComponent(g.id)}">
      <div class="g-screen ${g.done ? 'lit' : ''}">${D.sevenSeg(shown.padStart(digits, ' '))}</div>
      <div class="g-row"><b>${D.esc(g.name || g.label)}</b><span class="g-go">→</span></div>
      <span class="g-sub">${sub}</span>
      <div class="g-parts">${parts}</div></a>`;
  }).join('');
}

/* ---------- story cards ---------- */
// digits built from redstone lamps, 3×5 lamps per digit, like an in-game display wall
function lampDigits(text, cell = 16) {
  const on = PX.lamp(true), off = PX.lamp(false);
  const SEG = { a: [[0, 0], [1, 0], [2, 0]], b: [[2, 0], [2, 1], [2, 2]], c: [[2, 2], [2, 3], [2, 4]], d: [[0, 4], [1, 4], [2, 4]],
    e: [[0, 2], [0, 3], [0, 4]], f: [[0, 0], [0, 1], [0, 2]], g: [[0, 2], [1, 2], [2, 2]] };
  const chars = [...text], gap = 1, w = chars.length * 3 + (chars.length - 1) * gap;
  const c = document.createElement('canvas'); c.width = w * cell; c.height = 5 * cell;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  chars.forEach((ch, i) => {
    const lit = new Set();
    for (const k of D.SEGS[ch] ?? '') for (const [x, y] of SEG[k]) lit.add(x + ',' + y);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
      const isOn = lit.has(x + ',' + y);
      g.globalAlpha = isOn ? 1 : 0.55;
      g.drawImage(isOn ? on : off, (i * (3 + gap) + x) * cell, y * cell, cell, cell);
    }
  });
  return c.toDataURL('image/png');
}
const thumbs = {};
let thumbR = null;
function thumbFor(id) {
  if (thumbs[id] !== undefined) return thumbs[id];
  const o = slotObjs[id]; const rep = data.reports[id];
  if (rep?.card_digits) return (thumbs[id] = `<div class="thumb lamps"><img alt="${D.esc(rep.card_digits)}" src="${lampDigits(rep.card_digits)}"></div>`);
  if (!o?.model) return (thumbs[id] = '<div class="thumb"></div>');
  try {
    thumbR ||= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbR.toneMapping = THREE.ACESFilmicToneMapping;
    thumbR.setPixelRatio(2); thumbR.setSize(360, 118);
    const sc = new THREE.Scene(); addLights(sc, false);
    const g = o.model.clone(); g.position.set(0, -o.model.userData.minY, 0); g.visible = true;
    setGroupOpacity(g, 1);
    sc.add(g);
    const c = makeIsoCamera(360 / 118);
    const bb = new THREE.Box3().setFromObject(g);
    frame(c, null, bb, 360 / 118, 0.62);
    thumbR.render(sc, c);
    thumbs[id] = `<div class="thumb"><img alt="" src="${thumbR.domElement.toDataURL('image/png')}"></div>`;
  } catch { thumbs[id] = '<div class="thumb"></div>'; }
  return thumbs[id];
}
function reportTime(r) { return Date.parse(r.date + 'T12:00:00'); }
let pinned = [];
function storyHTML(r, cls) {
  const slot = slotById[r.slot];
  const when = `${D.relDay(reportTime(r), NOW)} · ${D.esc(slot?.name || '')}`;
  return `<a class="story ${cls}" href="part.html?id=${encodeURIComponent(r.slot)}" data-slot="${D.esc(r.slot)}">${thumbFor(r.slot)}
    <div class="body"><div class="when">${when}</div><h3>${D.esc(r.card_title || r.title)}</h3>
    <div class="by">${D.authorsLine(r.authors)}${r.minutes ? ` · 读 ${r.minutes} 分钟` : ''}</div></div></a>`;
}
function renderStories() {
  const reps = Object.values(data.reports).filter(Boolean).filter((r) => reportTime(r) <= T + 864e5 / 2).sort((a, b) => reportTime(b) - reportTime(a));
  const top = reps.slice(0, 2);
  const key = top.map((r) => r.slot).join(',');
  if ($('pinned').dataset.key !== key) {
    $('pinned').dataset.key = key;
    $('pinned').innerHTML = top.map((r, i) => storyHTML(r, 'pinned ' + (i === 0 ? 'left' : 'right'))).join('');
    pinned = [...$('pinned').querySelectorAll('.story')];
    layoutStories();
  }
  $('cardsFlow').innerHTML = reps.slice(0, 4).map((r) => storyHTML(r, '')).join('');
}
function layoutStories() {
  const tlH = $('timeline').offsetHeight + 26;
  pinned.forEach((el, i) => {
    el.style.bottom = (tlH + (i === 0 ? 40 : 90)) + 'px';
    if (i === 0) { el.style.left = '48px'; el.style.right = ''; } else { el.style.right = '44px'; el.style.left = ''; }
  });
}

/* ---------- timeline ---------- */
const span = Math.max(NOW - T0, 1);
const firstEvent = Math.min(NOW, data.events[0]?.t ?? T0);
const foldAt = Math.max(T0, firstEvent - 3600e3);
const folded = foldAt - T0 > 864e5;
const pct = t => Math.min(100, Math.max(0, folded ? (t < foldAt ? (t-T0)/(foldAt-T0)*10 : 10+(t-foldAt)/Math.max(1,NOW-foldAt)*90) : (t-T0)/span*100));
const timeAt = p => folded ? (p < 0.1 ? T0+p/0.1*(foldAt-T0) : foldAt+(p-0.1)/0.9*(NOW-foldAt)) : T0+p*span;
$('tlStart').textContent = `${D.fmtDate(T0)}${M.phases?.[0]?.note ? ' · ' + M.phases[0].note : ''}`;
$('phases').innerHTML = (M.phases || []).map((p) => `<span class="${p.planned ? 'planned' : ''}" title="${D.esc(p.date)}${p.planned ? ' · 计划' : ''}">${D.esc(p.label)}${p.planned ? '<em class="phase-plan"> · 计划</em>' : ''}</span>`).join('');
// inventory-style block icons, one material per kind of event
const ICON = {
  integrated: pxUrl(isoIcon(PX.emerald())), pass: pxUrl(isoIcon(PX.emerald())),
  precheck: pxUrl(isoIcon(PX.gold())), fail: pxUrl(isoIcon(PX.redstoneBlock())),
  program: pxUrl(isoIcon(PX.lamp(true))),
};
const cube = (k) => `<img alt="" src="${ICON[k] || ICON.precheck}">`;
{
  const tl = $('timeline');
  tl.style.setProperty('--dust-on', `url(${pxUrl(PX.dustTile(true))})`);
  tl.style.setProperty('--dust-off', `url(${pxUrl(PX.dustTile(false))})`);
  tl.style.setProperty('--torch', `url(${pxUrl(PX.torch(true))})`);
}
$('legend').innerHTML = [['integrated', '装进整机'], ['precheck', '预检通过'], ['fail', '没过'], ['program', '程序跑通']].map(([k, t]) => `<span>${cube(k)}${t}</span>`).join('');
// rail: one cell per 3 hours, a small gap at each midnight
const CELL = 3 * 3600e3;
const nCells = Math.max(8, Math.ceil(span / CELL));
$('rail').innerHTML = Array.from({ length: nCells }, (_, i) => {
  const t = T0 + i * CELL; const d = new Date(t);
  return `<i style="flex:${pct(Math.min(NOW,t+CELL))-pct(t)}" data-t="${t}" class="${i && d.getHours() < 3 ? 'day' : ''}"></i>`;
}).join('');
{
  const days = [];
  for (let t = T0, k = 0; t <= NOW; t += 864e5, k++) { const d = new Date(t); if (folded && t > T0 && t < foldAt) continue; days.push(`<span class="${k % 2 ? 'odd' : ''}" style="left:${pct(t)}%">${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}</span>`); }
  $('days').innerHTML = days.join('');
}
function layoutTimeline() {
  // Merge nearby time cells at the current screen width. Each column reserves
  // enough horizontal space for its icon and its count, including on a phone.
  const shown = data.events.filter((e) => e.kind !== 'claimed');
  const columns = Math.max(1, Math.floor($('track').clientWidth / 40));
  const grouped = shown.reduce((m, e) => { const c = Math.min(columns - 1, Math.floor(pct(e.t) / 100 * columns)); m.set(c, [...(m.get(c)||[]), e]); return m; }, new Map());
  $('dots').innerHTML = [...grouped.entries()].flatMap(([column, events]) => events.slice(-3).map((e, level) => {
    const k = level;
    const p = D.person(M, e.actor);
    const isProg = e.kind === 'program';
    const what = isProg ? `${D.programName(e.detail?.program) || ''} 在整机上跑通了` : `${slotById[e.slot_id]?.name || (D.site().machineEventSlots.includes(e.slot_id) ? D.esc(D.text('boardName')) : '')}${e.cell ? ` 的小零件 ${D.esc(e.cell)}` : ''} · ${({ precheck: '预检通过', pass: '测试通过', fail: '没过，再改', integrated: '装进整机' })[e.kind] || e.kind}`;
    const tip = `${D.fmtDate(e.t, true)} · ${isProg ? '' : p.name + ' · '}${what}`;
    const x = (column + 0.5) / columns * 100;
    return `<button class="tl-cube ${e.kind}" data-t="${e.t}" style="left:${x}%;bottom:${k * 9}px;z-index:${10 - k}" title="${D.esc(tip)}${events.length > 3 ? ` · 这一时段共 ${events.length} 条记录` : ''}" aria-label="${D.esc(tip)}">${cube(e.kind)}${events.length > 3 && level === 2 ? `<b class="tl-count">${events.length}</b>` : ''}</button>`;
  })).join('');
  $('dots').querySelectorAll('.tl-cube').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); setT(+b.dataset.t); }));
}
function renderTimeline() {
  const x = pct(T);
  $('knob').style.left = x + '%';
  $('knob').setAttribute('aria-valuetext', D.fmtDate(T));
  $('tlHint').textContent = T >= NOW - 1000 ? D.text('timelineHint') : D.fmtDate(T, true);
  $('dots').querySelectorAll('.tl-cube').forEach((d) => d.classList.toggle('future', +d.dataset.t > T));
  $('rail').querySelectorAll('i').forEach((c) => c.classList.toggle('lit', +c.dataset.t <= T));
}
function setT(t, animate = true) { T = Math.min(NOW, Math.max(T0, t)); applyState(animate); }
{
  const track = $('track');
  const toT = (ev) => { const r = track.getBoundingClientRect(); return timeAt(Math.max(0,Math.min(1,(ev.clientX-r.left)/r.width))); };
  let drag = false;
  track.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.tl-cube')) return; drag = true; track.setPointerCapture(ev.pointerId); stopPlay(); setT(toT(ev)); });
  track.addEventListener('pointermove', (ev) => { if (drag) setT(toT(ev)); });
  track.addEventListener('pointerup', () => { drag = false; });
  $('knob').addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft') setT(T - 864e5 / 4);
    if (ev.key === 'ArrowRight') setT(T + 864e5 / 4);
  });
}
let playing = null;
function stopPlay() { if (playing) { cancelAnimationFrame(playing); playing = null; $('play').textContent = '▶ 回放'; } }
$('play').addEventListener('click', () => {
  if (playing) return stopPlay();
  const start = performance.now(), dur = 9000;
  $('play').textContent = '❚❚ 暂停';
  const step = (now) => {
    const k = Math.min(1, (now - start) / dur);
    setT(timeAt(k));
    if (k < 1) playing = requestAnimationFrame(step); else stopPlay();
  };
  setT(T0, false);
  playing = requestAnimationFrame(step);
});

/* ---------- drawer ---------- */
let selected = null, hoverId = null;
const HOT = new THREE.Color(0xffd38a);
const KIND = { claimed: '认领了', precheck: '预检通过', pass: '完整测试通过', fail: '提交了一版，没过', integrated: '装进整机' };
function openDrawer(id) {
  const s = slotById[id]; const ss = state.slots[id]; const rep = data.reports[id];
  selected = id;
  Object.entries(labels).forEach(([k, el]) => el.classList.toggle('sel', k === id));
  const who = [...ss.builders].map((a) => D.person(M, a)).map((p) => `<span class="chip"${p.role ? ` title="${D.esc(p.role)}"` : ''}><span class="av ${p.agent ? 'agent' : ''}" style="background:hsl(${D.hue(p.id)} 55% 42%)">${D.initials(p.name)}</span>${D.esc(p.name)}${p.agent ? '<span class="ag">（agent）</span>' : ''}${p.role ? ` · ${D.esc(p.role)}` : ''}</span>`).join('');
  const hist = data.events.filter((e) => e.slot_id === id && e.t <= T).reverse().map((e) => `<li>${D.fmtDate(e.t, true)} · ${D.esc(D.person(M, e.actor).name)}${e.cell ? ` · 小零件 ${D.esc(e.cell)}` : ''} ${KIND[e.kind] || e.kind}${typeof e.detail === 'string' ? '：' + D.esc(e.detail) : ''}</li>`).join('');
  const open = D.canClaim(data, id);
  $('drawerIn').innerHTML = `
    <div class="st ${ss.status}"><i></i>${D.statusText(ss)}</div>
    <h2>${D.esc(s.name)}</h2>
    <p>${D.esc(s.blurb || '')}</p>
    ${who ? `<h4>谁在搭</h4><div class="who">${who}</div>` : ''}
    ${rep && reportTime(rep) <= T + 864e5 / 2 ? `<a class="rep" href="part.html?id=${encodeURIComponent(id)}"><small>${D.relDay(reportTime(rep), NOW)} · 进展</small><b>${D.esc(rep.title)}</b></a>` : ''}
    ${open ? `<p><a class="cta" href="${D.esc(D.claimURL(M))}">${D.esc(D.text('claimPart'))}</a></p><p style="font-size:13px;color:var(--card-mute)">${D.esc(D.text('claimDescription', { size: s.measuredSize.join('×') }))}</p>` : ''}
    ${hist ? `<h4>经过</h4><ul class="hist">${hist}</ul>` : ''}`;
  $('drawer').classList.add('on'); $('drawer').setAttribute('aria-hidden', 'false');
}
function closeDrawer() { selected = null; $('drawer').classList.remove('on'); $('drawer').setAttribute('aria-hidden', 'true'); Object.values(labels).forEach((el) => el.classList.remove('sel')); }
$('drawerX').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); $('sheet').classList.remove('on'); } });

/* ---------- picking ---------- */
{
  const ray = new THREE.Raycaster(); const v = new THREE.Vector2();
  let down = null;
  const pick = (ev) => {
    const r = canvas.getBoundingClientRect();
    v.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(v, cam);
    const h = ray.intersectObjects(hitboxes, false)[0];
    return h?.object.userData.slot;
  };
  canvas.addEventListener('pointerdown', (ev) => { down = [ev.clientX, ev.clientY]; });
  canvas.addEventListener('pointerup', (ev) => {
    if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 5) return;
    const id = pick(ev); if (id) openDrawer(id); else closeDrawer();
  });
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; box.appendChild(tip);
  let tipFor = null;
  const tipHTML = (id) => {
    const s = slotById[id], ss = state.slots[id], j = data.judge[id];
    const who = [...ss.builders].map((a) => D.person(M, a).name).join('、');
    const lat = j?.max_latency_rt ? Object.entries(j.max_latency_rt).map(([p, v]) => `${p}：${D.latencyText(j, v)}`).join(' · ') : '';
    return `<b>${D.esc(s.name)}</b> <span class="mono">${D.esc(s.id)}</span>
      <div>${D.esc(D.statusText(ss))}${ss.last ? ` · ${D.fmtDate(ss.last.t)}` : ''}</div>
      ${who ? `<div class="mute">搭建：${D.esc(who)}</div>` : ''}
      <div class="mute mono">${D.esc(D.text('partBox'))} ${s.measuredSize.join('×')}${j?.block_count ? ` · ${j.block_count} ${D.esc(D.text('blockUnit'))}` : ''}</div>
      ${lat ? `<div class="mute mono">${D.esc(lat)}</div>` : ''}
      <div class="mute">${D.esc(s.blurb || '')}</div>`;
  };
  canvas.addEventListener('pointermove', (ev) => {
    if (ev.buttons) { tip.hidden = true; return; }
    const id = pick(ev);
    hoverId = id || null;
    canvas.style.cursor = id ? 'pointer' : 'grab';
    if (!id || isNarrow()) { tip.hidden = true; tipFor = null; return; }
    if (id !== tipFor) { tip.innerHTML = tipHTML(id); tipFor = id; }
    const r = box.getBoundingClientRect();
    let x = ev.clientX - r.left + 18, y = ev.clientY - r.top + 18;
    if (x + 300 > r.width) x -= 320;
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.hidden = false;
  });
  canvas.addEventListener('pointerleave', () => { tip.hidden = true; tipFor = null; hoverId = null; });
}

/* ---------- machine data (second layer) ---------- */
$('dataBtn').addEventListener('click', () => {
  const tag = (j) => {
    if (!j) return '<span class="tag">还没实测</span>';
    if (j.status !== 'PASS') return '<span class="tag bad">没过</span>';
    return j.provisional ? '<span class="tag ok">实测通过</span>' : j.tier === 'PASS' ? '<span class="tag ok">完整测试通过</span>' : '<span class="tag pre">预检通过</span>';
  };
  const lat = (j) => {
    if (!j?.max_latency_rt) return '—';
    const worst = Object.entries(j.max_latency_rt).sort((a, b) => b[1] - a[1])[0];
    if (!worst) return '—';
    return `${D.esc(worst[0])} · ${D.esc(D.latencyText(j, worst[1]))}`;
  };
  const rows = M.slots.map((s) => {
    const j = data.judge[s.id]; const ss = state.slots[s.id];
    return `<tr><td><b>${D.esc(s.name)}</b> <span style="color:var(--card-mute);font-size:12px">${D.esc(s.id)}</span></td>
      <td>${D.statusText(ss)}</td><td>${tag(j)}${j?.first_failure ? ` <span style="font-size:12px">${D.esc(j.first_failure.code || '')}</span>` : ''}</td>
      <td class="num">${j ? `${j.cases_run ?? '—'} / ${j.cases_total ?? '—'}` : '—'}</td>
      <td class="num">${j ? (Array.isArray(j.placements) ? j.placements.length : j.placements ?? '—') : '—'}</td>
      <td class="num">${lat(j)}</td>
      <td class="num">${j?.block_count ?? '—'}</td>
      <td class="num">${j?.size ? j.size.join('×') : s.size.join('×')}</td>
      <td>${j?.ran_at ? D.fmtDate(Date.parse(j.ran_at), true) : '—'}</td>
      <td>${j ? `<a href="data/judge/${encodeURIComponent(s.id)}.json">原始数据</a>` : ''}</td></tr>`;
  }).join('');
  const progs = data.events.filter((e) => e.kind === 'program').map((e) => `<tr><td><b>${D.esc(D.programName(e.detail?.program) || e.detail?.program)}</b></td><td class="num">${D.esc(D.programResult(e) ?? '—')}</td><td class="num">${D.esc(e.detail?.retired ?? '—')}</td><td>${e.detail?.rt_elapsed != null ? `${D.esc(D.text('approximately'))} ${D.esc(D.programDuration(e.detail.rt_elapsed).value)} ${D.esc(D.programDuration(e.detail.rt_elapsed).unit)} <span class="num" style="color:var(--card-mute)">(${e.detail.rt_elapsed} ${D.esc(D.text('timeUnit'))})</span>` : '—'}</td><td>${D.fmtProgramDate(e, true)}</td><td class="num">${D.esc(e.run_id || '')}</td></tr>`).join('');
  $('sheetIn').innerHTML = `<h2>${D.esc(D.text('dataHeading'))}</h2><p class="sub">${D.esc(D.text('dataDescription'))}</p>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>零件</th><th>状态</th><th>测试</th><th>用例</th><th>摆放</th><th>${D.esc(D.text('latencyHeading'))}</th><th>${D.esc(D.text('blockLabel'))}</th><th>大小</th><th>测试时间</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <h2 style="margin-top:30px;font-size:18px">${D.esc(D.text('programsHeading'))}</h2>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>程序</th><th>结果</th><th>执行指令数</th><th>用时</th><th>时间</th><th>记录</th></tr></thead><tbody>${progs || '<tr><td colspan="6" style="color:var(--card-mute)">还没有</td></tr>'}</tbody></table></div>`;
  $('sheet').classList.add('on');
});
$('sheetX').addEventListener('click', () => $('sheet').classList.remove('on'));
$('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') $('sheet').classList.remove('on'); });

/* ---------- framing, resize, loop ---------- */
const maxHeight = Math.max(20, ...M.slots.map(s => s.elevation + s.size[1]));
const bounds = new THREE.Box3(new THREE.Vector3(minX - PAD, 0, minZ - PAD), new THREE.Vector3(maxX + PAD, maxHeight, maxZ + PAD));
function overlayRects(clearance = 0) {
  const base = box.getBoundingClientRect();
  return [...document.querySelectorAll('.head > *, .goals, .cta, .timeline, .datarow, .story.pinned, .drawer.on')].map(el => {
    const r = el.getBoundingClientRect();
    return { left: r.left-base.left-clearance, right: r.right-base.left+clearance, top: r.top-base.top-clearance, bottom: r.bottom-base.top+clearance };
  }).filter(r => r.right > 0 && r.left < base.width && r.bottom > 0 && r.top < base.height);
}
function resize() {
  const w = box.clientWidth, h = box.clientHeight;
  stage.setSize(w, h);
  const aspect = w / h;
  if (!isNarrow()) {
    const row = document.querySelector('.datarow');
    const tl = $('timeline').getBoundingClientRect();
    row.style.bottom = `${box.getBoundingClientRect().bottom - tl.top + 12}px`;
  }
  layoutStories();
  frame(cam, controls, bounds, aspect, 1);
  // A shallower overview leaves more horizontal room for the machine while
  // retaining a view of the flat circuits and the raised slot edges.
  cam.position.copy(controls.target).addScaledVector(new THREE.Vector3(1, isNarrow() ? 1.35 : 0.58, 1).normalize(), 2000);
  cam.lookAt(controls.target);
  controls.update();
  cam.updateMatrixWorld();
  // Project the board and each actual slot envelope, not a tall empty box
  // surrounding the whole board. Its diagonal edges can use space beside overlays.
  const points = [];
  const addEnvelope = (x0, x1, y0, y1, z0, z1) => {
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) points.push(project(new THREE.Vector3(x,y,z), cam, box));
  };
  if (data.realLayout) {
    for (const p of platformHull) for (const y of [-UNIT,0]) points.push(project(new THREE.Vector3(p.x,y,p.z),cam,box));
  } else addEnvelope(bounds.min.x-4, bounds.max.x+4, -UNIT * 1.5, 0, bounds.min.z-4, bounds.max.z+4);
  for (const s of M.slots) {
    const o = slotObjs[s.id];
    addEnvelope(s.at[0]-2, s.at[0]+s.size[0]+2, 0, PADH, s.at[1]-2, s.at[1]+s.size[2]+2);
    if (o.model) {
      o.model.updateWorldMatrix(true, true);
      const b = o.model.userData.occupiedBounds.clone().applyMatrix4(o.model.matrixWorld);
      addEnvelope(b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z);
    } else addEnvelope(s.at[0], s.at[0]+s.size[0], PADH+s.elevation, PADH+s.elevation+18, s.at[1], s.at[1]+s.size[2]);
  }
  const { zoom, x, y } = silhouetteFrame(w, h, overlayRects(), points);
  if (zoom > 0) {
    cam.zoom = zoom;
    const dx = x - w/2;
    const dy = y - h/2;
    const sx = dx * (cam.right-cam.left) / w / zoom;
    const sy = dy * (cam.top-cam.bottom) / h / zoom;
    cam.left -= sx; cam.right -= sx; cam.top += sy; cam.bottom += sy;
    cam.updateProjectionMatrix();
  }
  layoutTimeline();
  renderTimeline();
}
window.addEventListener('resize', resize);
applyState(false);
resize();
const overlayObserver = new ResizeObserver(resize);
document.querySelectorAll('.head, .goals-wrap, .timeline').forEach(el => overlayObserver.observe(el));

const tmp = new THREE.Vector3();
let lastLeaders = null;
function tick(now = 0) {
  controls.update();
  movePulses(motion.matches ? 0 : now);
  signalLight(scene, now);
  flowWires(now);
  flicker(now);
  // Leave room for card shadows in both fit and real layouts.
  const placed = overlayRects(18);
  let stems = '';
  for (const s of [...M.slots].sort((a,b) => (b.id === selected) - (a.id === selected))) {
    const o = slotObjs[s.id];
    if (motion.matches && o.grow < 1) { o.grow = 1; o.root.scale.y = 1; }
    if (o.grow < 1) { o.grow = Math.min(1, o.grow + 0.05); o.root.scale.y = 0.15 + 0.85 * (1 - Math.pow(1 - o.grow, 3)); }
    const pill = labels[s.id];
    // the part under the pointer (or open in the drawer) lights its own plate rim
    const hot = s.id === hoverId || s.id === selected;
    if (o.edgeBase !== undefined) o.edge.material.color.setHex(o.edgeBase).lerp(HOT, hot ? 1 : 0);
    o.slotTop.emissiveIntensity = hot ? 0.6 : 0.13;
    pill.classList.toggle('hot', hot);
    tmp.set(s.at[0] + s.size[0] / 2, o.top + 6, s.at[1] + s.size[2] / 2);
    const p = project(tmp, cam, box);
    tmp.set(s.at[0] + s.size[0] / 2, PADH + Math.min(o.top, 8) * 0.5, s.at[1] + s.size[2] / 2);
    const foot = project(tmp, cam, box);
    const w = pill.offsetWidth, h = pill.offsetHeight;
    const pos = p.behind ? null : placeLabel(p, w, h, box.clientWidth, box.clientHeight, placed, isNarrow() ? 80 : 120);
    pill.style.visibility = pos ? 'visible' : 'hidden';
    if (pos) {
      placed.push(pos.rect);
      pill.style.left = pos.x + 'px'; pill.style.top = pos.y + 'px';
      if (!foot.behind) stems += `<path class="stem${hot ? " hot" : ""}" d="M${pos.x.toFixed(1)},${pos.y.toFixed(1)} L${foot.x.toFixed(1)},${foot.y.toFixed(1)}"/><rect class="stem" x="${(foot.x - 2).toFixed(1)}" y="${(foot.y - 2).toFixed(1)}" width="4" height="4"/>`;
    }
  }
  // leader lines from pinned cards to their parts
  let svg = stems;
  if (!isNarrow()) {
    const bb = box.getBoundingClientRect();
    for (const el of pinned) {
      const id = el.dataset.slot; const s = slotById[id]; const o = slotObjs[id]; if (!s || !o) continue;
      tmp.set(s.at[0] + s.size[0] / 2, Math.min(o.top, 10), s.at[1] + s.size[2] / 2);
      const p = project(tmp, cam, box);
      const r = el.getBoundingClientRect();
      const ax = (el.classList.contains('left') ? r.left + r.width * 0.62 : r.left + r.width * 0.3) - bb.left;
      const ay = r.top - bb.top;
      svg += `<path d="M${ax},${ay} L${p.x},${p.y}"/><circle cx="${p.x}" cy="${p.y}" r="6"/>`;
    }
  }
  if (svg !== lastLeaders) { $('leaders').innerHTML = svg; lastLeaders = svg; }
  stage.render();
  if (window.__machineFirstModel && !window.__machineFirstFrame) {
    // The next animation frame confirms this model frame reached the compositor.
    requestAnimationFrame(() => { window.__machineFirstFrame ||= performance.now(); });
  }
  requestAnimationFrame(tick);
}
tick();


// Keep the first machine frame responsive; load real modules in small batches.
async function loadModels() {
  const queue = M.slots.filter(s => data.index.slots?.[s.id]?.model)
    .sort((a,b) => (data.index.slots[a.id].model_blocks || Infinity) - (data.index.slots[b.id].model_blocks || Infinity));
  let completed = 0;
  // start every download at once (each request has its own network wait), then build them one by one
  const fetched = new Map(queue.map(s => [s.id, loadSchem(`models/${s.id}.schem`).catch(e => e)]));
  for (const s of queue) {
    try {
      const sch = await fetched.get(s.id);
      if (sch instanceof Error) throw sch;
      const model = buildModule(sch, { opaque: true, displayPower: true });
      if (!data.realLayout) fitModuleToBox(model, s.size);
      if (data.realLayout) {
        const angle = -(s.real?.rotation || 0) * Math.PI / 180;
        model.rotation.y = angle;
        const rotated = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(sch.w, sch.h, sch.d))
          .applyMatrix4(new THREE.Matrix4().makeRotationY(angle));
        model.position.set(-rotated.min.x, 0, -rotated.min.z);
      }
      const o = slotObjs[s.id];
      o.model = model; o.root.add(model);
      if (!data.realLayout) {
        window.__slotHeights = capSlotHeights(M.slots.filter(s => slotObjs[s.id].model).map(s => ({ id: s.id, model: slotObjs[s.id].model })));
        for (const row of window.__slotHeights) slotObjs[row.id].top = row.finalHeight + PADH;
      }
      model.updateMatrix();
      const footprint = model.userData.occupiedBounds.clone().applyMatrix4(model.matrix);
      const span = footprint.getSize(new THREE.Vector3()), center = footprint.getCenter(new THREE.Vector3());
      o.modelContact = makeContactShadow(span.x * 1.2 + 4, span.z * 1.2 + 4, 0.62);
      o.modelContact.position.set(s.at[0] + center.x, PADH + 0.025, s.at[1] + center.z);
      scene.add(o.modelContact);
      o.top = footprint.max.y + PADH + s.elevation;
      applyState(false);
      window.__machineFirstModel ||= s.id;
      completed++;
      $('loading').textContent = D.text('loadingParts', { completed, total: queue.length });
    } catch (e) { console.warn(`零件 ${s.id} 加载失败`, e); }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  $('loading').remove();
  if (!data.realLayout) console.table(window.__slotHeights);
  resize();
  window.__machineAllModels = performance.now();
}
loadModels();
