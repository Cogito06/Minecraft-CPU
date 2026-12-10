import { motion, slotColors, slateTexture, signalLight, beacons } from './night.js';
import { blockMaterial } from './blocks.js';
import { makeBackdrop } from './backdrop.js';
import { makeIsland, islandUnit, islandDepth, flicker, chipBase } from './world.js';
import { makeDayBackdrop } from './dayscape.js';
import { dressBoard } from './pcb.js';
import { THREE, blockColor, loadSchem, buildModule, buildGhost, fitModuleToBox, capSlotHeights, setGroupOpacity, makeIsoCamera, frame, addLights, project, makeStage, makeContactShadow, flowWires } from './voxel.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import * as D from './data.js';
import { silhouetteFrame, placeLabel, stemStart, packSlots, boardLayout, wireTags, chamfer } from './layout.js';
import { tex as PX, isoIcon, url as pxUrl } from './pixel.js';
try { await document.fonts.load('12px Pixel'); } catch { /* fall back to system font */ }

const $ = (id) => document.getElementById(id);
const isNarrow = () => window.matchMedia('(max-width: 860px)').matches;
import { DAY } from './theme.js';
const night = () => !DAY;

let data;
try { data = await D.loadAll(); } catch (e) { $('loading').textContent = '数据没有加载出来，请稍后刷新。'; throw e; }
const M = data.machine;
document.querySelector(`[data-layout="${data.realLayout ? 'real' : 'fit'}"]`)?.setAttribute('aria-current', 'page');
const PLAN = data.realLayout ? null : boardLayout(M.slots, M.links || []);
if (!data.realLayout && !PLAN) packSlots(M.slots, M.groups, DAY);
const slotById = Object.fromEntries(M.slots.map((s) => [s.id, s]));
const lastEventT = data.events.length ? data.events[data.events.length - 1].t : Date.now();
const NOW = M.sample ? lastEventT : Math.max(Date.now(), lastEventT);
const T0 = Date.parse(M.started + 'T00:00:00');
let T = NOW; // the moment being shown

/* ---------- header ---------- */
const st = D.stats(data);
document.querySelectorAll('[data-claim]').forEach(a => { a.href = D.claimURL(M); });
D.applyPageMetadata('index');

/* ---------- 3D ---------- */
// One WebGL canvas, two views. It sits in whichever of the two (hero, explorer)
// is more on screen; the other keeps a still copy of its last frame.
const canvas = document.createElement('canvas');
canvas.className = 'gl'; canvas.setAttribute('aria-label', D.text('modelAria'));
const box = $('canvasBox'), heroBox = $('heroBox');
heroBox.appendChild(canvas);
const stage = makeStage(canvas);
const renderer = stage.renderer;
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = false;
const scene = stage.scene;
if (night()) stage.setSky('#16294a', '#0a1424'); else stage.setSky('#a3d2f3', '#5d9dd5');
const cam = makeIsoCamera(1);
if (DAY) cam.userData.dir = [1, 1.4, 1]; // day: look down more, so the modules fill the view and the chip wall is a thin edge
stage.setCamera(cam);
const heroCam = new THREE.PerspectiveCamera(DAY ? 34 : 30, 1, 1, 40000);
let where = 'hero';
stage.useCamera(heroCam);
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
const PAD = 2;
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
const HULL = +(new URLSearchParams(location.search).get('hull') ?? 0.06);
const PADH = data.realLayout ? 10 : 4; // readable plate edge at either overview scale
// The board is a night-time floating island. In the real layout each part
// gets its own island, joined by narrow bridges that carry the buses.
const medianSide = (() => { const v = M.slots.map(s => Math.min(s.size[0], s.size[2])).sort((a, b) => a - b); return v[v.length >> 1]; })();
const UNIT = data.realLayout ? Math.max(8, medianSide / 7) : islandUnit(BW, BD);
// Day: the board is one giant chip standing on its pins on a wide plain.
let chip = null, chipRect = null;
if (DAY) {
  const m = data.realLayout ? 24 : 20;
  chipRect = { x: minX - PAD - m, z: minZ - PAD - m, w: BW + m * 2, d: BD + m * 2 };
  chip = chipBase(scene, chipRect,
    { unit: UNIT, block: data.realLayout ? 4 : 2, label: 'MC-CPU · 8-BIT', sub: (data.index.machine?.size || []).join(' × ') });
} else if (data.realLayout) {
  const m = UNIT * 1.2, bw = UNIT * 1.6;
  const rects = M.slots.map(s => ({ x: s.at[0] - m, z: s.at[1] - m, w: s.size[0] + m * 2, d: s.size[2] + m * 2 }));
  for (const [a, b] of M.buses || []) {
    const A = slotById[a], B = slotById[b]; if (!A || !B) continue;
    const ax = A.at[0] + A.size[0] / 2, az = A.at[1] + A.size[2] / 2, bx = B.at[0] + B.size[0] / 2, bz = B.at[1] + B.size[2] / 2;
    rects.push({ x: Math.min(ax, bx) - bw / 2, z: az - bw / 2, w: Math.abs(bx - ax) + bw, d: bw });
    rects.push({ x: bx - bw / 2, z: Math.min(az, bz) - bw / 2, w: bw, d: Math.abs(bz - az) + bw });
  }
  makeIsland(scene, rects, { unit: UNIT, bridgeMax: bw + 1, top: blockColor(M.wire_block) || null, block: 4 });
} else {
  makeIsland(scene, [{ x: minX - PAD, z: minZ - PAD, w: BW, d: BD }], { unit: UNIT, top: blockColor(M.wire_block) || null, block: 2 });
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
// (the printed board labels are off: the DOM labels name every part)

// Technical ink is one board-sized decal: ticks, numbered footprints and routing.
// Keep this separate from the pixel materials so zoomed-in blocks stay sharp.
if (false) {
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
const busMeshes = [], wireHL = [];
// pointing at a module lights only its own wires (the planned board's overlay strips)
let wireHLFor = null;
function showWiresOf(id) {
  if (id === wireHLFor) return;
  wireHLFor = id;
  for (const m of wireHL) m.visible = !!id && m.userData.ends.includes(id);
  // the rest of the copper goes quiet while one module's wires are lit
  if (wireHL.length) for (const m of busMeshes) m.material = id ? wireDim : (m.userData.stateMat || m.material);
}
const wireOn = DAY ? blockMaterial({ color: 0xd8915a, kind: 'concrete', size: data.realLayout ? 4 : 2, jitter: 0.12, metalness: 0.5, roughness: 0.4, emissive: 0xff8a40, emissiveIntensity: 0.18 })
  : new THREE.MeshStandardMaterial({ color: 0xd9703f, emissive: 0xff7a3a, emissiveIntensity: 0.6, roughness: 0.5 });
const wireHot = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xff9a40, emissiveIntensity: DAY ? 1.6 : 2.2, roughness: 0.35 });
const wireOff = DAY ? blockMaterial({ color: 0x9a6a48, kind: 'concrete', size: data.realLayout ? 4 : 2, jitter: 0.12, metalness: 0.4, roughness: 0.55 })
  : new THREE.MeshStandardMaterial({ color: 0x5e4438, roughness: 0.9 });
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
// night, planned board: the same streets as the day board, in thin strands.
// The base wires are the router's pieces; each real link also gets a raised
// bright strip, shown only while one of its two parts is pointed at.
function addStrands({ lines, kind, ends, overlay }) {
  const cells = [], path = [], seen = new Set();
  for (const line of lines) {
    const pts = chamfer(line, 4);
    for (const o of overlay ? (kind === 'data' ? [-2, -1, 0, 1, 2] : [-0.5, 0.5]) : kind === 'data' ? [-1.5, 0, 1.5] : [0]) {
      for (let k = 0; k < pts.length - 1; k++) {
        const [x0, z0] = pts[k], [x1, z1] = pts[k + 1], dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
        for (let t = 0; t <= l; t += 1) {
          const x = Math.round(x0 + dx * t / l + nx * o), z = Math.round(z0 + dz * t / l + nz * o), key = x + ',' + z;
          if (seen.has(key) || insideSlot(x, z)) continue;
          seen.add(key); cells.push([x, z]); if (!o) path.push([x - 0.5, z - 0.5]);
        }
      }
    }
  }
  if (!cells.length) return;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, overlay ? 0.4 : 0.16, 1), overlay ? wireHot : wireOff, cells.length);
  const m4 = new THREE.Matrix4();
  cells.forEach(([x, z], i) => { m4.makeTranslation(x, overlay ? 0.25 : 0.07, z); mesh.setMatrixAt(i, m4); });
  mesh.userData = { ends, unit: 1, path };
  mesh.receiveShadow = true; scene.add(mesh);
  if (overlay) { mesh.visible = false; wireHL.push(mesh); } else busMeshes.push(mesh);
}
if (!DAY) { if (PLAN) {
  for (const p of PLAN.pieces) addStrands({ lines: [p.pts], kind: p.kind, ends: p.ends });
  for (const r of PLAN.routes) addStrands({ lines: [r.pts, ...(r.more || [])], kind: r.kind, ends: r.ends, overlay: true });
} else (M.buses || []).forEach(addBus); } // day: routed as copper traces once the plates are placed
const wireDim = DAY ? wireOff : new THREE.MeshStandardMaterial({ color: 0x3a2d28, roughness: 0.9 }); // the other wires while one part's are lit
const PULSES = 3;
const pulseMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.5, 1.4),
  new THREE.MeshStandardMaterial({ color: 0xffd0a0, emissive: 0xff9a50, emissiveIntensity: 2.2 }), 96 * PULSES);
pulseMesh.count = 0;
scene.add(pulseMesh);
function movePulses(time) {
  const m4 = new THREE.Matrix4(); let n = 0;
  for (const m of busMeshes) {
    if (m.material !== wireOn || !m.visible) continue;
    const p = m.userData.path; if (p.length < 4) continue;
    for (let k = 0; k < PULSES && n < 96 * PULSES; k++) {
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
const padRects = {};
const slotTone = (s, index = M.slots.indexOf(s)) => blockColor(s.block) ? new THREE.Color(blockColor(s.block)).lerp(new THREE.Color(0x1a1d24), 0.3) : new THREE.Color(slotColors[index % slotColors.length]);
const slotKind = s => /terracotta/.test(s.block) ? 'terracotta' : /stone/.test(s.block) ? 'stone' : 'concrete';
const hitboxes = [];
const hitMat = new THREE.MeshBasicMaterial({ visible: false });
// one block on the boards, in scene units (the slot view is a scaled diagram)
const BLOCK = data.realLayout ? 4 : 2;
const padMats = {
  base: new THREE.MeshStandardMaterial({ color: NIGHT ? 0x2c3848 : 0xeef2f6, roughness: 0.55, metalness: NIGHT ? 0.25 : 0 }),
  baseSide: blockMaterial({ color: 0x3c414d, kind: 'bricks', size: BLOCK, jitter: 0.1 }),
  builtTop: new THREE.MeshStandardMaterial({ color: 0x303e4c, roughness: 0.75, metalness: 0.15 }),
  builtSide: blockMaterial({ color: 0x4a4f5c, kind: 'bricks', size: BLOCK, jitter: 0.1 }),
  // a quiet lit edge, not a drawn outline; it brightens when the part is picked
  edgeOpen: new THREE.LineBasicMaterial({ color: NIGHT ? 0xa8cbe4 : 0xb9c4d0, transparent: true, opacity: 0.3 }),
};
const EDGE = { integrated: 0x68d9d5, pass: 0x68d9d5, precheck: 0xf2b630, claimed: 0xf2b630, open: NIGHT ? 0x6a8099 : 0xb9c4d0 };
function districtGrow(s) {
  const x0 = s.at[0], x1 = x0 + s.size[0], z0 = s.at[1], z1 = z0 + s.size[2];
  // gap from s to each same-kind neighbour on one side (null if not facing it)
  const gaps = (side) => M.slots.filter(o => o !== s && o.group === s.group).map(o => {
    const ox0 = o.at[0], ox1 = ox0 + o.size[0], oz0 = o.at[1], oz1 = oz0 + o.size[2];
    const facesX = oz0 < z1 && z0 < oz1, facesZ = ox0 < x1 && x0 < ox1;
    return side === 0 ? facesX && x0 - ox1 : side === 1 ? facesX && ox0 - x1 : side === 2 ? facesZ && z0 - oz1 : facesZ && oz0 - z1;
  }).filter(g => g !== false && g >= 0);
  return [0, 1, 2, 3].map(side => { const g = Math.min(...gaps(side)); return g <= 4 ? g / 2 + 0.02 : 1; });
}
M.slots.forEach((s, index) => {
  const tone = blockColor(s.block) ? new THREE.Color(blockColor(s.block)).lerp(new THREE.Color(0x1a1d24), 0.3) : new THREE.Color(slotColors[index % slotColors.length]);
  // the plate is paved with the part's own block, one cell per block
  const spread = data.realLayout ? 44 : 16;
  const contact = makeContactShadow(s.size[0] + spread * 2, s.size[2] + spread * 2, NIGHT ? 0.78 : 0.66);
  // Key light comes from -X / +Z: the soft skirt falls toward +X / -Z.
  contact.position.set(s.at[0] + s.size[0] / 2 + spread * 0.22, 0.08, s.at[1] + s.size[2] / 2 - spread * 0.3);
  scene.add(contact);
  // Pads reach halfway across the street toward a neighbour of the same kind,
  // so each district reads as one block; streets stay between districts.
  const grow = data.realLayout || DAY ? [2, 2, 2, 2] : districtGrow(s);
  padRects[s.id] = null;
  const px0 = s.at[0] - grow[0], px1 = s.at[0] + s.size[0] + grow[1], pz0 = s.at[1] - grow[2], pz1 = s.at[1] + s.size[2] + grow[3];
  padRects[s.id] = [px0, pz0, px1, pz1];
  // patches of a few blocks, a few cells of a sister block mixed in, and a darker ring at the edge
  const kind = /terracotta/.test(s.block) ? 'terracotta' : /stone/.test(s.block) ? 'stone' : 'concrete';
  const slotTop = blockMaterial({ color: tone, kind, size: BLOCK, jitter: 0.3, seam: 0.5, hue: 0.07, patch: 0.3,
    alt: kind === 'concrete' ? 'terracotta' : 'concrete', altShare: 0.1, altTone: 0.84,
    rim: [px0, pz0, px1, pz1], rimDark: 0.38, emissive: tone, emissiveIntensity: 0.07 });
  const pad = new THREE.Mesh(new THREE.BoxGeometry(px1 - px0, PADH, pz1 - pz0), padMats.base);
  pad.position.set((px0 + px1) / 2, PADH / 2, (pz0 + pz1) / 2);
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
if (DAY) {
  const C = BLOCK, rim = C * 2;
  const dressed = dressBoard(scene, { slots: M.slots, buses: M.buses || [], routes: PLAN && { pieces: PLAN.pieces, links: PLAN.routes, pads: PLAN.pads, joins: PLAN.joins, mainBus: PLAN.mainBus }, pads: padRects, toneOf: s => slotTone(s), kindOf: slotKind, block: C, padH: PADH,
    board: { x: chipRect.x + rim, z: chipRect.z + rim, w: chipRect.w - rim * 2, d: chipRect.d - rim * 2 } });
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const t of dressed.traces) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), t.overlay ? wireHot : wireOff, Math.max(1, t.cells.length));
    t.cells.forEach((q, i) => { q4.setFromAxisAngle(up, q.ry || 0); m4.compose(new THREE.Vector3(q.x, q.y, q.z), q4, new THREE.Vector3(q.w, q.h, q.d)); mesh.setMatrixAt(i, m4); });
    mesh.count = t.cells.length; mesh.receiveShadow = true;
    mesh.userData = { ends: t.ends, unit: C, path: t.path };
    scene.add(mesh);
    if (t.overlay) { mesh.visible = false; wireHL.push(mesh); } else busMeshes.push(mesh);
  }
  drawFloorplan(dressed.traces);
} else if (PLAN) drawFloorplan([]);
// The board drawn flat, like a die plan: every block links to its module page.
function drawFloorplan(traces) {
  const el = $('floorplan'); if (!el || data.realLayout) return;
  // night has no chip plate; frame the parts with the day plate's margin
  const R = chipRect || { x: minX - 24, z: minZ - 24, w: maxX - minX + 48, d: maxZ - minZ + 48 };
  const x0 = R.x, z0 = R.z, W = R.w, H = R.d, f = n => +n.toFixed(1);
  const tex = (s) => {
    const [x, z] = s.at, w = s.size[0], d = s.size[2], out = [];
    if (s.group === 'memory') { for (let i = x + 6; i < x + w - 4; i += 6) out.push(`M${f(i)} ${z + 4}V${z + d - 4}`); for (let j = z + 6; j < z + d - 4; j += 6) out.push(`M${x + 4} ${f(j)}H${x + w - 4}`); }
    else if (s.group === 'compute') { for (let j = z + 5; j < z + d - 3; j += 5) out.push(`M${x + 4} ${f(j)}H${x + w - 4}`); }
    else if (s.group === 'control') { let seed = s.id.length * 977 + 13; const r = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
      for (let k = 0; k < (w * d) / 90; k++) { const a = x + 4 + r() * (w - 14), b = z + 4 + r() * (d - 12); const w2 = 3 + Math.floor(r() * 7), d2 = 2 + Math.floor(r() * 5); out.push(`M${f(a)} ${f(b)}h${w2}v${d2}h${-w2}Z`); } }
    else { out.push(`M${x + 4} ${z + 4}H${x + w - 4}V${z + d - 4}H${x + 4}Z`); }
    return out.join('');
  };
  const buses = PLAN ? planWires() : traces.map(t => { const p = t.path; if (p.length < 2) return ''; return `<path class="fp-bus" d="M${p.map(([x, z]) => f(x + 0.5) + ' ' + f(z + 0.5)).join('L')}"/>`
    + [p[0], p[p.length - 1]].map(([x, z]) => `<circle class="fp-via" cx="${f(x + 0.5)}" cy="${f(z + 0.5)}" r="2.2"/>`).join(''); }).join('');
  function planWires() {
    // Router output from layout.js: the A bus trunk thick, other data wires
    // medium, control thin; a solid dot where a branch joins its own wire, a
    // short break where a wire passes over another, a square pad where a wire
    // meets a module. Every drawn wire comes from a real link in machine.json.
    const d = (pts) => 'M' + chamfer(pts, 2.2).map(([x, z]) => f(x) + ' ' + f(z)).join('L');
    const { pieces, joins, hops, pads, routes, mainBus } = PLAN, out = [];
    const cls = (p) => p.kind === 'ctrl' ? 'fp-ctrl' : p.trunk && p.tree === mainBus ? 'fp-trunk' : 'fp-branch';
    // control first, so data wires lie on top
    for (const p of [...pieces].sort((a, b) => (a.kind === 'ctrl' ? 0 : 1) - (b.kind === 'ctrl' ? 0 : 1))) out.push(`<path class="${cls(p)}" d="${d(p.pts)}"/>`);
    for (const h of hops) {
      const r = 3.2, k = h.overKind === 'ctrl' ? 'fp-ctrl' : 'fp-branch';
      out.push(h.over === 'V'
        ? `<path class="fp-gap ${h.underKind}" d="M${f(h.x - r)} ${f(h.z)}H${f(h.x + r)}"/><path class="${k}" d="M${f(h.x)} ${f(h.z - r - 1)}V${f(h.z + r + 1)}"/>`
        : `<path class="fp-gap ${h.underKind}" d="M${f(h.x)} ${f(h.z - r)}V${f(h.z + r)}"/><path class="${k}" d="M${f(h.x - r - 1)} ${f(h.z)}H${f(h.x + r + 1)}"/>`);
    }
    for (const j of joins) out.push(`<circle class="fp-join" cx="${f(j.at[0])}" cy="${f(j.at[1])}" r="${j.kind === 'ctrl' ? 1.4 : 2.2}"/>`);
    for (const p of pads) out.push(`<rect class="fp-pad ${p.kind}" x="${f(p.at[0] - 1.6)}" y="${f(p.at[1] - 1.6)}" width="3.2" height="3.2"/>`);
    for (const t of wireTags(M.slots, PLAN, 14, 6)) out.push(`<text class="fp-wl" x="${f(t.x)}" y="${f(t.z + 2.2)}" text-anchor="middle">${{ data: '数据', addr: '地址', ctrl: '控制' }[t.role]}</text>`);
    // highlight layer: each real link drawn whole, lit when either end is pointed at
    const hl = routes.map(r => `<path class="fp-hl ${r.kind}" data-a="${r.ends[0]}" data-b="${r.ends[1]}" d="${[r.pts, ...(r.more || [])].map(d).join('')}"/>`);
    return `<g class="fp-wires">${out.join('')}</g><g class="fp-hls">${hl.join('')}</g>`;
  }
  const blocks = M.slots.map((s, i) => `<a href="part.html?id=${encodeURIComponent(s.id)}" data-slot="${s.id}" style="--c:${partColor(s)}" aria-label="${D.esc(s.name)}">
      <rect x="${s.at[0]}" y="${s.at[1]}" width="${s.size[0]}" height="${s.size[2]}"/><path class="fp-tex" d="${tex(s)}"/>
      <text x="${s.at[0] + 4}" y="${s.at[1] + 10}">${D.esc(s.name)}</text><text class="fp-id" x="${s.at[0] + 4}" y="${s.at[1] + 18}">${String(i + 1).padStart(2, '0')}</text></a>`).join('');
  const m = 10, marks = [[x0 - m, z0 - m], [x0 + W + m, z0 - m], [x0 - m, z0 + H + m], [x0 + W + m, z0 + H + m]].map(([x, z]) => `<path class="fp-mark" d="M${x - 6} ${z}h12M${x} ${z - 6}v12"/>`).join('');
  const groups = (M.groups || []).map(g => `<dt>${D.esc(g.label)}</dt><dd>${{ memory: '格阵，一格一位', compute: '条带，一条一位', control: '零散的随机逻辑', path: '框线：板上的数据通路', io: '框线：对外的接口' }[g.id] || ''}</dd>`).join('');
  el.innerHTML = `<svg viewBox="${x0 - 20} ${z0 - 20} ${W + 40} ${H + 44}" role="img" aria-label="整机平面图">
    <rect class="fp-board" x="${x0}" y="${z0}" width="${W}" height="${H}"/>${blocks}${buses}${marks}
    <text class="fp-cap" x="${x0}" y="${z0 + H + 16}">MC-CPU · 8-BIT · 平面图 · 点击任一模块查看详情</text></svg>
    <div class="fp-note"><b>像看芯片的显微照片一样看它</b>铜线是模块之间真实的连接，按整机连线表画出：最粗的一条是 A 寄存器的输出总线，周围的模块用短线接上去；中等粗细的是其他数据线和地址线，细的是控制线，主要的线旁边标了它传的是什么。实心点是分支接上，线上的小缺口是从另一条线上跨过。指到（手机上点一下）某个模块，只亮它的线。每块的纹路提示它的结构。<dl>${groups}</dl></div>`;
  el.hidden = false;
  // point at a part: only its own wires and the parts at their other ends stay lit
  const svg = el.querySelector('svg');
  const focus = (id) => {
    svg.classList.toggle('fp-focus', !!id);
    const peers = new Set(id ? [id] : []);
    svg.querySelectorAll('.fp-hl').forEach(p => { const on = !!id && (p.dataset.a === id || p.dataset.b === id); p.classList.toggle('on', on); if (on) peers.add(p.dataset.a).add(p.dataset.b); });
    svg.querySelectorAll('a[data-slot]').forEach(a => a.classList.toggle('lit', peers.has(a.dataset.slot)));
  };
  let shown = null, touch = false;
  svg.querySelectorAll('a[data-slot]').forEach(a => {
    a.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') focus(shown = a.dataset.slot); });
    a.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') focus(shown = null); });
    a.addEventListener('focus', () => { if (!touch) focus(shown = a.dataset.slot); });
    a.addEventListener('blur', () => { if (!touch) focus(shown = null); });
    a.addEventListener('keydown', () => { touch = false; });
    a.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; });
    // on a phone the first tap shows the wires, a second tap opens the page
    a.addEventListener('click', (e) => { if (touch && shown !== a.dataset.slot) { e.preventDefault(); focus(shown = a.dataset.slot); } });
  });
  svg.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !e.target.closest('a[data-slot]')) focus(shown = null); });
}
if (false) beacons(scene, M.slots.flatMap(s => [0.2,0.5,0.8].map(t => [s.at[0]+s.size[0]*t, PADH+1.1, s.at[1]+s.size[2]+1])), data.realLayout ? 5 : 2);
$('loading').textContent = D.text('loadingBase');

/* ---------- labels ---------- */
const labels = {};
for (const s of M.slots) {
  const b = document.createElement('button');
  b.className = 'pill';
  b.innerHTML = `<span class="dot" style="--c:${partColor(s)}"></span><span><b>${D.esc(s.name)}</b><small></small></span>`;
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
/* ---------- real layout: one part solid, the rest see-through ---------- */
// In the real machine parts stand above one another. Pointing at or opening one
// turns the others into pale see-through shapes; nothing moves.
let soloFor = null;
const soloUndo = [];
const plates = {}; // day: each part's apron and the pattern on its plate
scene.traverse((m) => { if (m.userData.slot && m.material !== hitMat) (plates[m.userData.slot] ||= []).push(m); });
function showSolo(id) {
  if (id === soloFor) return;
  soloFor = id;
  for (const undo of soloUndo.splice(0)) undo();
  if (!id) return;
  for (const s of M.slots) {
    const o = slotObjs[s.id];
    labels[s.id].classList.toggle('dim', s.id !== id);
    soloUndo.push(() => labels[s.id].classList.remove('dim'));
    if (s.id === id || !o.model) continue;
    const pale = (opacity) => new THREE.MeshLambertMaterial({ color: slotTone(s).lerp(new THREE.Color(0xffffff), 0.35), transparent: true, opacity });
    o.ghostMat ||= pale(0.2); o.ghostPad ||= pale(0.16);
    const swap = (m, to) => {
      const { material, visible, castShadow } = m;
      soloUndo.push(() => { m.material = material; m.visible = visible; m.castShadow = castShadow; m.userData.ghost = false; });
      if (to) { m.material = to; m.castShadow = false; m.userData.ghost = true; } else m.visible = false;
    };
    o.model.traverse((m) => { if (m.material) swap(m, m.userData.halo ? null : o.ghostMat); });
    swap(o.pad, o.ghostPad);
    for (const m of plates[s.id] || []) swap(m, m.userData.art ? null : o.ghostPad);
    if (o.modelContact) swap(o.modelContact, null);
  }
}

function applyState(animate = true) {
  showSolo(null); // back to the real materials; the next frame fades the others again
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
    m.userData.stateMat = state.goals.some(g => g.done && g.needs.includes(a) && g.needs.includes(b)) || (state.slots[a].status === 'integrated' && state.slots[b].status === 'integrated') ? wireOn : wireOff;
    if (!wireHLFor) m.material = m.userData.stateMat;
  }
  renderStories();
  renderTimeline();
  if (!selected) renderPartsList();
}

function renderGoals() {
  const state = D.stateAt(data, NOW);
  const digits = D.site().display.goalDigits;
  $('goals').innerHTML = state.goals.map((g) => {
    const e = g.event, done = g.done;
    const shown = done ? String(D.programResult(e) ?? g.screen ?? '').slice(0, digits) : '-'.repeat(digits);
    const dur = e?.detail?.rt_elapsed != null ? D.programDuration(e.detail.rt_elapsed) : null;
    const solved = D.solvedExpressions(data.events, g.id);
    const facts = done ? [
      ['运行日期', D.fmtProgramDate(e)],
      dur && ['游戏里用时', `${dur.prefix}${dur.value} ${dur.unit}`],
      e?.detail?.retired != null && ['执行指令', `${e.detail.retired} 条`],
    ].filter(Boolean) : [['状态', g.missing.length ? D.text('pendingGoal') : D.text('readyGoal')]];
    return `<a class="result${done ? ' done' : ''}" href="milestone.html?goal=${encodeURIComponent(g.id)}">
      <div class="r-screen${done ? ' lit' : ''}">${D.sevenSeg(shown.padStart(digits, ' '))}</div>
      <div class="r-body">
        <p class="r-kicker">${done ? '已在整机上运行通过' : '尚未在整机上运行'}</p>
        <h3>${D.esc(g.name || g.label)}</h3>
        <p class="r-what">${D.esc(GOAL_LINE[g.id] || '')}</p>
        ${solved.length ? `<p class="r-solved">${solved.map(D.esc).join('<span>·</span>')}</p>` : ''}
        <dl class="r-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${D.esc(v)}</dd></div>`).join('')}</dl>
        <span class="r-go">逐步回放 →</span>
      </div></a>`;
  }).join('');
}

// Architecture facts (fixed by the design). Whole-machine size comes from
// data/index.json `machine`, which the sync script reads from the export and audit.
const ARCH = { bits: 8, instructions: 16 };
const GOAL_LINE = { mul: '把 6 连加 7 次。', fact: '两层循环，算出 1×2×3×4×5。', calc: '在键盘上按出算式，答案亮在数码管上。' };
function renderPage() {
  const mul = data.events.filter(e => e.kind === 'program' && D.programGoal(e.detail?.program) === 'mul').at(-1);
  const rt = mul?.detail?.rt_elapsed, dur = rt != null ? D.programDuration(rt) : null;
  const wan = (n) => n >= 1e4 ? [(n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, ''), '万'] : [n.toLocaleString('zh-CN'), ''];
  const W = data.index.machine || {};
  const lines = W.signal_lines, allOn = lines != null && W.signal_lines_connected === lines;
  const nums = [
    W.blocks > 0 && [`约 ${wan(W.blocks)[0]}`, wan(W.blocks)[1], '非空气方块', '整机，含模块间走线'],
    [String(M.slots.length), '', M.slots.every(s => D.solid(D.stateAt(data, NOW).slots[s.id]?.status)) ? '模块，全部通过实测' : '模块', '各自建造，逐一实测'],
    lines > 0 && [String(lines), '', allOn ? '信号线，全部连通' : '信号线', allOn ? '无断线，无短路' : `已连通 ${W.signal_lines_connected ?? 0} 条`],
    [`${ARCH.bits}`, '位', `位宽 · ${ARCH.instructions} 条指令`, '累加器架构'],
    rt != null && [wan(rt)[0], wan(rt)[1], '红石刻，6×7 的运行时长', `合 ${dur.prefix}${dur.value} ${dur.unit}`],
  ].filter(Boolean);
  $('nums').innerHTML = nums.map(([n, u, label, note]) => `<div class="num"><b>${D.esc(n)}<small>${u}</small></b><span>${D.esc(label)}</span><em>${D.esc(note)}</em></div>`).join('');
  renderGoals();
  // hero corner note: the whole machine's real outline, from the export
  if (W.size) $('hud').innerHTML = `<span>整机外框 · 方块</span><b>${W.size.map(v => v.toLocaleString('en-US')).join(' × ')}</b><span>${W.blocks ? `${W.blocks.toLocaleString('en-US')} 块非空气方块` : ''}</span><i class="ruler"></i>`;
  // people
  const counts = {};
  for (const e of data.events) if (e.actor && ['precheck', 'pass', 'fail', 'integrated', 'program'].includes(e.kind)) counts[e.actor] = (counts[e.actor] || 0) + 1;
  $('peopleList').innerHTML = `<div class="sec-head"><h2>建造者</h2><p>${[[st.people, '位人类'], [st.agents, '个 AI agent'], [st.submissions, '次提交实测']].filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}`).join(' · ')}</p></div>
    <ul class="ppl">${Object.keys(M.people || {}).map(a => D.person(M, a)).filter(p => !p.hidden).map(p => `<li><span class="av ${p.agent ? 'agent' : ''}" style="--h:${D.hue(p.id)}">${D.initials(p.name)}</span><div><b>${D.esc(p.name)}${p.agent ? '<i>AI</i>' : ''}</b><span>${D.esc(p.role || '')}</span>${counts[p.id] ? `<em>${counts[p.id]} 条记录</em>` : ''}</div></li>`).join('')}</ul>`;
  // story: plan phases plus the first time each milestone happened
  const first = (pred) => data.events.find(pred);
  // an undated plan comes last, after everything that has happened
  const items = (M.phases || []).map(p => ({ t: p.date ? Date.parse(p.date + 'T12:00:00') : Infinity, label: p.label, note: p.note, planned: p.planned }));
  const add = (e, label, note = '') => e && items.push({ t: e.t, label, note });
  add(first(e => e.kind === 'precheck' || e.kind === 'pass'), '首个模块通过实测');
  add(first(e => e.kind === 'integrated'), '首个模块并入整机');
  // every program the whole machine has run, as one step
  const runs = [];
  for (const e of data.events.filter(e => e.kind === 'program')) {
    const g = D.programGoal(e.detail?.program);
    if (!runs.some(r => r.g === g)) runs.push({ g, e, name: D.programName(e.detail?.program) });
  }
  if (runs.length) add(runs[0].e, '整机运行程序', runs.map(r => r.name).join(' · '));
  items.sort((a, b) => a.t - b.t);
  $('storyList').innerHTML = items.map(i => { const later = i.t > NOW || i.planned, note = [i.note, later && '计划中'].filter(Boolean).join(' · ');
    return `<li class="${later ? 'planned' : ''}"><time>${Number.isFinite(i.t) ? D.fmtDate(i.t) : '接下来'}</time><b>${D.esc(i.label)}</b>${note ? `<span>${D.esc(note)}</span>` : ''}</li>`; }).join('');
}
function partColor(s) { return blockColor(s.block) || '#8a93a3'; }
function renderPartsList() {
  if (!state) return;
  const n = M.slots.filter(s => D.solid(state.slots[s.id].status)).length;
  const groups = [...(M.groups || []), { id: null, label: '其他', note: '' }];
  const row = s => `<li><button data-slot="${D.esc(s.id)}" class="${state.slots[s.id].status}"><i style="--c:${partColor(s)}"></i><b>${D.esc(s.name)}</b><span>${D.esc(D.statusText(state.slots[s.id]))}</span></button></li>`;
  $('drawerIn').innerHTML = `<p class="side-k">功能分区</p><h3 class="side-h">${n} / ${M.slots.length} 个模块已通过实测</h3>
    ${groups.map(gr => { const list = M.slots.filter(s => (gr.id ? s.group === gr.id : !M.groups?.some(x => x.id === s.group))); return list.length ? `<section class="pgroup"><h4><span class="sw">${list.map(s => `<i style="--c:${partColor(s)}"></i>`).join('')}</span>${D.esc(gr.label)}<small>${D.esc(gr.note || '')}</small></h4><ul class="plist">${list.map(row).join('')}</ul></section>` : ''; }).join('')}`;
  $('drawerIn').querySelectorAll('[data-slot]').forEach(b => {
    b.addEventListener('click', () => openDrawer(b.dataset.slot));
    b.addEventListener('pointerenter', () => { hoverId = b.dataset.slot; });
    b.addEventListener('pointerleave', () => { if (hoverId === b.dataset.slot) hoverId = null; });
  });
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
function storyHTML(r) {
  const slot = slotById[r.slot];
  const when = `${D.relDay(reportTime(r), NOW)} · ${D.esc(slot?.name || '')}`;
  return `<a class="story" href="part.html?id=${encodeURIComponent(r.slot)}" data-slot="${D.esc(r.slot)}">${thumbFor(r.slot)}
    <div class="body"><div class="when">${when}</div><h3>${D.esc(r.card_title || r.title)}</h3>
    <div class="by">${D.authorsLine(r.authors)}${r.minutes ? ` · 读 ${r.minutes} 分钟` : ''}</div></div></a>`;
}
function renderStories() {
  const reps = Object.values(data.reports).filter(Boolean).sort((a, b) => reportTime(b) - reportTime(a));
  const key = reps.map(r => r.slot).join(',');
  if ($('cardsFlow').dataset.key === key) return;
  $('cardsFlow').dataset.key = key;
  $('cardsFlow').innerHTML = reps.slice(0, 4).map((r) => storyHTML(r)).join('');
}

/* ---------- timeline ---------- */
const span = Math.max(NOW - T0, 1);
const firstEvent = Math.min(NOW, data.events[0]?.t ?? T0);
const foldAt = Math.max(T0, firstEvent - 3600e3);
const folded = foldAt - T0 > 864e5;
const pct = t => Math.min(100, Math.max(0, folded ? (t < foldAt ? (t-T0)/(foldAt-T0)*10 : 10+(t-foldAt)/Math.max(1,NOW-foldAt)*90) : (t-T0)/span*100));
const timeAt = p => folded ? (p < 0.1 ? T0+p/0.1*(foldAt-T0) : foldAt+(p-0.1)/0.9*(NOW-foldAt)) : T0+p*span;
$('tlStart').textContent = `${D.fmtDate(T0)}${M.phases?.[0]?.note ? ' · ' + M.phases[0].note : ''}`;
$('phases').innerHTML = (M.phases || []).map((p) => `<span class="${p.planned ? 'planned' : ''}" title="${D.esc(p.date || '')}${p.planned ? ' · 计划' : ''}">${D.esc(p.label)}${p.planned ? '<em class="phase-plan"> · 计划</em>' : ''}</span>`).join('');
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
$('legend').innerHTML = [['integrated', '并入整机'], ['precheck', '预检通过'], ['fail', '未通过'], ['program', '程序运行']].map(([k, t]) => `<span>${cube(k)}${t}</span>`).join('');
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
  // today's date always shows; a day too close to the next shown one gives way
  const thin = () => {
    const list = [...$('days').children].reverse(); let left = Infinity;
    for (const el of list) { el.style.visibility = ''; const r = el.getBoundingClientRect(); if (!r.width) continue; if (r.right > left - 4) el.style.visibility = 'hidden'; else left = r.left; }
  };
  thin(); addEventListener('resize', thin);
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
    const what = isProg ? `${D.programName(e.detail?.program) || ''} 在整机上运行通过` : `${slotById[e.slot_id]?.name || (D.site().machineEventSlots.includes(e.slot_id) ? D.esc(D.text('boardName')) : '')}${e.cell ? ` 的子单元 ${D.esc(e.cell)}` : ''} · ${({ precheck: '预检通过', pass: '测试通过', fail: '未通过，修改中', integrated: '装进整机' })[e.kind] || e.kind}`;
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
const KIND = { claimed: '认领了', precheck: '预检通过', pass: '完整测试通过', fail: '提交一版，未通过', integrated: '装进整机' };
function openDrawer(id) {
  const s = slotById[id]; const ss = state.slots[id]; const rep = data.reports[id];
  selected = id;
  Object.entries(labels).forEach(([k, el]) => el.classList.toggle('sel', k === id));
  const who = [...ss.builders].map((a) => D.person(M, a)).map((p) => `<span class="chip"${p.role ? ` title="${D.esc(p.role)}"` : ''}><span class="av ${p.agent ? 'agent' : ''}" style="background:hsl(${D.hue(p.id)} 55% 42%)">${D.initials(p.name)}</span>${D.esc(p.name)}${p.agent ? '<span class="ag">（agent）</span>' : ''}${p.role ? ` · ${D.esc(p.role)}` : ''}</span>`).join('');
  const hist = data.events.filter((e) => e.slot_id === id && e.t <= T).reverse().map((e) => `<li>${D.fmtDate(e.t, true)} · ${D.esc(D.person(M, e.actor).name)}${e.cell ? ` · 子单元 ${D.esc(e.cell)}` : ''} ${KIND[e.kind] || e.kind}${typeof e.detail === 'string' ? '：' + D.esc(e.detail) : ''}</li>`).join('');
  const open = D.canClaim(data, id);
  const j = data.judge[id];
  const worst = j?.max_latency_rt ? Object.entries(j.max_latency_rt).sort((a, b) => b[1] - a[1])[0] : null;
  const facts = [
    ['占地', `${s.measuredSize.join(' × ')}`],
    j?.block_count && ['方块', j.block_count.toLocaleString('zh-CN')],
    j?.cases_run != null && ['测试用例', `${j.cases_run} / ${j.cases_total ?? j.cases_run}`],
    worst && ['最长延迟', `${worst[1]} rt`],
  ].filter(Boolean);
  $('drawerIn').innerHTML = `
    <div class="st ${ss.status}"><i></i>${D.statusText(ss)}</div>
    <h2>${D.esc(s.name)} <small>${D.esc(s.id)}</small></h2>
    <p>${D.esc(s.blurb || '')}</p>
    <dl class="side-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${D.esc(v)}</dd></div>`).join('')}</dl>
    <p><a class="btn ghost sm" href="part.html?id=${encodeURIComponent(id)}">模块详情 →</a></p>
    ${who ? `<h4>建造者</h4><div class="who">${who}</div>` : ''}
    ${rep && reportTime(rep) <= T + 864e5 / 2 ? `<a class="rep" href="part.html?id=${encodeURIComponent(id)}"><small>${D.relDay(reportTime(rep), NOW)} · 进展</small><b>${D.esc(rep.title)}</b></a>` : ''}
    ${open ? `<p><a class="cta" href="${D.esc(D.claimURL(M))}">${D.esc(D.text('claimPart'))}</a></p><p style="font-size:13px;color:var(--card-mute)">${D.esc(D.text('claimDescription', { size: s.measuredSize.join('×') }))}</p>` : ''}
    ${hist ? `<h4>经过</h4><ul class="hist">${hist}</ul>` : ''}`;
  $('drawer').classList.add('on'); $('drawerX').hidden = false;
}
function closeDrawer() { selected = null; $('drawer').classList.remove('on'); $('drawerX').hidden = true; Object.values(labels).forEach((el) => el.classList.remove('sel')); renderPartsList(); }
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
    if (where !== 'explore') return;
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
      ${who ? `<div class="mute">建造：${D.esc(who)}</div>` : ''}
      <div class="mute mono">${D.esc(D.text('partBox'))} ${s.measuredSize.join('×')}${j?.block_count ? ` · ${j.block_count} ${D.esc(D.text('blockUnit'))}` : ''}</div>
      ${lat ? `<div class="mute mono">${D.esc(lat)}</div>` : ''}
      <div class="mute">${D.esc(s.blurb || '')}</div>`;
  };
  canvas.addEventListener('pointermove', (ev) => {
    if (where !== 'explore') return;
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
    return (j.provisional || j.tier === 'PRECHECK') ? '<span class="tag ok">实测通过</span>' : j.tier === 'PASS' ? '<span class="tag ok">完整测试通过</span>' : '<span class="tag pre">预检通过</span>';
  };
  const lat = (j) => {
    if (!j?.max_latency_rt) return '—';
    const worst = Object.entries(j.max_latency_rt).sort((a, b) => b[1] - a[1])[0];
    if (!worst) return '—';
    return `${D.esc(worst[0])} · ${D.esc(D.latencyText(j, worst[1]))}`;
  };
  // the table lists the latest results, so its status column is the latest too, not the timeline's moment
  const now = D.stateAt(data, NOW);
  const rows = M.slots.map((s) => {
    const j = data.judge[s.id]; const ss = now.slots[s.id];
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
    <div class="tblwrap"><table class="tbl"><thead><tr><th>模块</th><th>状态</th><th>测试</th><th>用例</th><th>摆放</th><th>${D.esc(D.text('latencyHeading'))}</th><th>${D.esc(D.text('blockLabel'))}</th><th>大小</th><th>测试时间</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <h2 style="margin-top:30px;font-size:18px">${D.esc(D.text('programsHeading'))}</h2>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>程序</th><th>结果</th><th>执行指令数</th><th>用时</th><th>时间</th><th>记录</th></tr></thead><tbody>${progs || '<tr><td colspan="6" style="color:var(--card-mute)">还没有</td></tr>'}</tbody></table></div>`;
  $('sheet').classList.add('on');
});
$('sheetX').addEventListener('click', () => $('sheet').classList.remove('on'));
$('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') $('sheet').classList.remove('on'); });

/* ---------- framing, resize, loop ---------- */
const maxHeight = Math.max(20, ...M.slots.map(s => s.elevation + s.size[1]));
const bounds = new THREE.Box3(new THREE.Vector3(minX - PAD, 0, minZ - PAD), new THREE.Vector3(maxX + PAD, maxHeight, maxZ + PAD));
// the world around it: clouds and a lit city far below, beacon beams, far islands
const BEAMS = { clock: '#eef4ff', display: '#ffcf8a', ram: '#aeeef5' };
// the real layout spreads the parts out: far islands stay small next to them
const beamList = M.slots.filter(s => BEAMS[s.id]).map(s => ({ x: s.at[0] + s.size[0] / 2, y: PADH, z: s.at[1] + s.size[2] / 2, color: BEAMS[s.id] }));
const backdrop = DAY
  ? makeDayBackdrop(scene, bounds, { groundY: chip.userData.bottom, narrow: isNarrow(), still: motion.matches, beams: beamList })
  : makeBackdrop(scene, bounds, { narrow: isNarrow(), still: motion.matches, islandScale: data.realLayout ? 0.4 : 1, beams: beamList });
function overlayRects(clearance = 0) {
  const base = box.getBoundingClientRect();
  return [...box.querySelectorAll('.ex-tools > *')].map(el => {
    const r = el.getBoundingClientRect();
    return { left: r.left-base.left-clearance, right: r.right-base.left+clearance, top: r.top-base.top-clearance, bottom: r.bottom-base.top+clearance };
  }).filter(r => r.right > 0 && r.left < base.width && r.bottom > 0 && r.top < base.height);
}
function resize() {
  const w = box.clientWidth, h = box.clientHeight;
  const host = where === 'hero' ? heroBox : box;
  frameHero();
  stage.setMoon(where === 'hero' ? heroMoon : [0.3, 0.1]);
  stage.setSize(host.clientWidth, host.clientHeight);
  const aspect = w / h;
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

/* ---------- hero view: a low, slow establishing shot ---------- */
const heroFog = new THREE.Fog(DAY ? 0xf1ebe2 : 0x5d5a83, 1, 2);
let heroDist = 1000;
const heroCenter = new THREE.Vector3();
// Hero: a low, distant view of the whole machine, fitted into a target box on
// screen (right of the headline on wide screens, under it on phones).
let heroMoon = [0.36, 0.13];
// day: low enough that the horizon and sky open up above the machine
const heroEl = () => DAY ? (heroCam.aspect < 1 ? 0.8 : 0.26) : heroCam.aspect < 1 ? 0.5 : 0.27;
// phones look along the board's short side, so the machine fills more of the width
const heroAz = () => Math.PI / 4 + (heroCam.aspect < 1 ? 0.5 : 0);
// 2D convex hull (monotone chain) and point-in-hull, for keeping the hero machine off the words
function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function inHull(H, x, y) {
  let s = 0;
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (c && s && Math.sign(c) !== s) return false; if (c) s = Math.sign(c);
  }
  return H.length > 2;
}
function frameHero() {
  const w = heroBox.clientWidth || 1, h = heroBox.clientHeight || 1, aspect = w / h;
  heroCam.aspect = aspect; heroCam.clearViewOffset();
  bounds.getCenter(heroCenter); heroCenter.y = Math.min(8, maxHeight * 0.2);
  // target box in 0..1 screen units: [left, top, right, bottom]
  // (window.__heroTarget lets the share-image script frame the machine on its own)
  let T = [...(window.__heroTarget || (DAY ? (aspect >= 1.15 ? [0.2, 0.3, 0.97, 0.94] : aspect >= 1 ? [0.2, 0.3, 0.97, 0.92] : [0.0, 0.29, 1.0, 0.87])
    : aspect >= 1.15 ? [0.38, 0.13, 0.98, 0.62] : aspect >= 1 ? [0.3, 0.16, 0.98, 0.56] : [-0.1, 0.44, 1.1, 0.92]))];
  // day: the words' line boxes, in 0..1 screen units, padded; the machine's outline must stay clear of them
  const words = [];
  if (DAY && !window.__heroTarget && !document.body.classList.contains('hero-band')) {
    const copy = document.querySelector('.hero-copy'), hb = heroBox.getBoundingClientRect(), pad = 34;
    const add = (rc) => { if (rc.width > 2 && rc.bottom > hb.top && rc.top < hb.bottom) words.push([(rc.left - hb.left - pad) / w, (rc.top - hb.top - pad) / h, (rc.right - hb.left + pad) / w, (rc.bottom - hb.top + pad) / h]); };
    if (copy) {
      // text lines only (a range over the whole block would also return each element's full-width box)
      const walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT), range = document.createRange();
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.trim()) { range.selectNodeContents(n); for (const rc of range.getClientRects()) add(rc); }
      for (const b of copy.querySelectorAll('.btn')) add(b.getBoundingClientRect());
    }
    // the size readout and the corner captions are words too
    for (const el of document.querySelectorAll('header.hero .hud, header.hero .scroll-cue, header.hero .hero-cap')) { const rc = el.getBoundingClientRect(); if (rc.width && rc.height) add(rc); }
  }
  const corners = [];
  for (const x of [bounds.min.x, bounds.max.x]) for (const z of [bounds.min.z, bounds.max.z]) for (const y of [DAY ? chip.userData.bottom : -10, maxHeight]) corners.push(new THREE.Vector3(x, y, z));
  // the drift in aimHero swings the view a little; fit both ends of the swing
  const ext = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const k of [-1, 0, 1]) {
      aimAt(heroAz() + k * 0.07, heroEl()); heroCam.updateMatrixWorld(); heroCam.updateProjectionMatrix();
      for (const c of corners) { const p = c.clone().project(heroCam); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    }
    return [x0, x1, y0, y1];
  };
  const R = Math.hypot(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) / 2;
  const fit = () => {
    heroCam.clearViewOffset();
    heroDist = R * 3;
    let e;
    for (let i = 0; i < 6; i++) {
      e = ext();
      const f = Math.max((e[1] - e[0]) / 2 / (T[2] - T[0]), (e[3] - e[2]) / 2 / (T[3] - T[1]));
      heroDist *= f;
    }
    e = ext();
    // shift the picture so the fitted box lands on the target box
    const cx = ((e[0] + e[1]) / 2 + 1) / 2 * w, cy = (1 - (e[2] + e[3]) / 2) / 2 * h;
    heroCam.setViewOffset(w, h, cx - (T[0] + T[2]) / 2 * w, cy - (T[1] + T[3]) / 2 * h, w, h);
    heroCam.updateProjectionMatrix();
    return e;
  };
  // does the machine's outline (board corners and the tallest point over them, across the drift) cross a line of words?
  const hits = () => {
    const pts = [];
    for (const k of [-1, 0, 1]) {
      aimAt(heroAz() + k * 0.07, heroEl()); heroCam.updateMatrixWorld();
      for (const c of corners) { const p = c.clone().project(heroCam); pts.push([(p.x + 1) / 2, (1 - p.y) / 2]); }
    }
    const hull = convexHull(pts);
    for (const [l, t, r, b] of words) for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) if (inHull(hull, l + (r - l) * i / 8, t + (b - t) * j / 4)) return true;
    return false;
  };
  const e0 = fit();
  // phones: the machine is width-bound, so lift it to the top of its box, right under the words
  if (aspect < 1) { T[3] = Math.min(T[3], T[1] + (e0[3] - e0[2]) / 2 + 0.01); fit(); }
  if (words.length) {
    // the box may reach in beside the words; pull it back only as far as the outline needs to clear them.
    // On wide screens also try the box a little higher or lower (the board's side corner can then pass
    // beside the short headline lines instead of the long lede) and keep whichever gives the biggest machine.
    const T0 = T.slice(), tries = aspect >= 1 ? [0, 0.04, 0.08, 0.12, -0.08] : [0];
    let best = null;
    for (const dy of tries) {
      T = [T0[0], Math.max(0.1, T0[1] + dy), T0[2], Math.min(0.95, T0[3] + dy)]; // never past the bottom edge: the front corner stays in the picture
      fit();
      for (let n = 0; n < 40 && hits(); n++) { if (aspect >= 1) T[0] += 0.01; else T[1] += 0.01; fit(); }
      if (!best || heroDist < best.d * 0.995) best = { d: heroDist, T: T.slice() };
    }
    T = best.T; fit();
  }
  heroFog.near = heroDist * (DAY ? 0.9 : 0.7); heroFog.far = heroDist * (DAY ? 8 : 2.4);
  heroCam.near = Math.max(1, heroDist * 0.05); heroCam.far = heroDist * 14;
  heroCam.updateProjectionMatrix();
  heroMoon = DAY ? (aspect >= 1 ? [0.47, 0.05] : [0.78, 0.04]) : aspect >= 1 ? [0.36, 0.13] : [0.78, 0.06];
}
function aimAt(az, el) {
  heroCam.position.set(heroCenter.x + heroDist * Math.cos(el) * Math.cos(az), heroCenter.y + heroDist * Math.sin(el), heroCenter.z + heroDist * Math.cos(el) * Math.sin(az));
  heroCam.lookAt(heroCenter);
}
function aimHero(now) {
  aimAt(heroAz() + (motion.matches ? 0 : 0.07 * Math.sin(now / 16000)), heroEl() + (motion.matches ? 0 : 0.012 * Math.sin(now / 23000)));
}
function draw(now) {
  backdrop.far.visible = where === 'hero' || DAY; // day: the chip stands on the plain in the explorer too
  if (backdrop.clouds) backdrop.clouds.visible = where === 'hero' && heroCam.aspect >= 1; // views from high up (explorer, phones): no cloud slabs over the modules
  if (where === 'hero') { aimHero(now); scene.fog = heroFog; renderer.toneMappingExposure = DAY ? 1.0 : 0.98; }
  else { scene.fog = null; renderer.toneMappingExposure = 1.05; }
  stage.render();
}

/* ---------- which view holds the canvas ---------- */
const seen = { hero: 1, explore: 0 };
function freezeInto(view) {
  const f = (view === 'hero' ? heroBox : box).querySelector('.freeze');
  draw(performance.now());
  f.width = canvas.width; f.height = canvas.height;
  f.getContext('2d').drawImage(canvas, 0, 0);
}
function chooseView() {
  const next = seen.hero <= 0 && seen.explore <= 0 ? null : seen.explore > seen.hero ? 'explore' : 'hero';
  if (next === where) return;
  if (where) freezeInto(where);
  where = next;
  if (!where) return;
  const host = where === 'hero' ? heroBox : box;
  host.insertBefore(canvas, host.querySelector('.freeze').nextSibling);
  stage.useCamera(where === 'hero' ? heroCam : cam);
  controls.enabled = where === 'explore';
  canvas.style.touchAction = where === 'hero' || isNarrow() ? 'pan-y' : 'none';
  resize();
}
const viewWatch = new IntersectionObserver((entries) => {
  for (const e of entries) seen[e.target === heroBox ? 'hero' : 'explore'] = e.isIntersecting ? e.intersectionRatio : 0;
  chooseView();
}, { threshold: [0, 0.05, 0.15, 0.3, 0.5, 0.7, 0.9, 1] });
viewWatch.observe(heroBox); viewWatch.observe(box);

const tmp = new THREE.Vector3();
let lastLeaders = null;
const boardMid = [(minX + maxX) / 2, (minZ + maxZ) / 2];
const midDist = (s) => Math.hypot(s.at[0] + s.size[0] / 2 - boardMid[0], s.at[1] + s.size[2] / 2 - boardMid[1]);
function tick(now = 0) {
  requestAnimationFrame(tick);
  for (const s of M.slots) {
    const o = slotObjs[s.id];
    if (motion.matches && o.grow < 1) { o.grow = 1; o.root.scale.y = 1; }
    if (o.grow < 1) { o.grow = Math.min(1, o.grow + 0.05); o.root.scale.y = 0.15 + 0.85 * (1 - Math.pow(1 - o.grow, 3)); }
  }
  if (!where) return;
  movePulses(motion.matches ? 0 : now);
  signalLight(scene, now);
  flowWires(now);
  flicker(now);
  backdrop.update(now);
  if (where === 'explore') {
    controls.update();
    showWiresOf(hoverId || selected);
    if (data.realLayout) showSolo(selected || hoverId);
    const placed = overlayRects(18);
    let stems = '';
    const drawn = [];
    // the part under the pointer or open in the panel is placed first, so its label always shows
    const prio = (id) => (id === selected) * 2 + (id === hoverId);
    // then from the middle of the board outwards: the middle has the least room
    const small = isNarrow();
    for (const s of [...M.slots].sort((a,b) => prio(b.id) - prio(a.id) || midDist(a) - midDist(b))) {
      const o = slotObjs[s.id];
      const pill = labels[s.id];
      // the part under the pointer (or open in the side panel) lights its own plate rim
      const hot = s.id === hoverId || s.id === selected;
      if (o.edgeBase !== undefined) { o.edge.material.color.setHex(o.edgeBase).lerp(HOT, hot ? 1 : 0); o.edge.material.opacity = hot ? 1 : 0.3; }
      o.slotTop.emissiveIntensity = hot ? 0.45 : 0.07;
      pill.classList.toggle('hot', hot);
      tmp.set(s.at[0] + s.size[0] / 2, o.top + 6, s.at[1] + s.size[2] / 2);
      const p = project(tmp, cam, box);
      tmp.set(s.at[0] + s.size[0] / 2, PADH + Math.min(o.top, 8) * 0.5, s.at[1] + s.size[2] / 2);
      const foot = project(tmp, cam, box);
      const w = pill.offsetWidth, h = pill.offsetHeight;
      const pos = p.behind ? null : small
        ? placeLabel({ x: foot.x, y: foot.y + h / 2 }, w, h, box.clientWidth, box.clientHeight, placed, 70, null, [], 2) // phones: a small tag on the part itself
        : placeLabel(p, w, h, box.clientWidth, box.clientHeight, placed, 200, foot.behind ? null : foot, drawn);
      pill.style.visibility = pos ? 'visible' : 'hidden';
      if (pos) {
        placed.push(pos.rect);
        pill.style.left = pos.x + 'px'; pill.style.top = pos.y + 'px';
        const from = stemStart(pos.x, pos.y, h, foot);
        if (!foot.behind && !small) drawn.push({ a: from, b: foot });
        if (!foot.behind && !small) stems += `<path class="stem${hot ? " hot" : ""}" d="M${from.x.toFixed(1)},${from.y.toFixed(1)} L${foot.x.toFixed(1)},${foot.y.toFixed(1)}"/><rect class="stem" x="${(foot.x - 2).toFixed(1)}" y="${(foot.y - 2).toFixed(1)}" width="4" height="4"/>`;
      }
    }
    if (stems !== lastLeaders) { $('leaders').innerHTML = stems; lastLeaders = stems; }
  }
  draw(now);
  window.__heroFirstFrame ||= performance.now();
  if (window.__machineFirstModel && !window.__machineFirstFrame) {
    // The next animation frame confirms this model frame reached the compositor.
    requestAnimationFrame(() => { window.__machineFirstFrame ||= performance.now(); });
  }
}
window.addEventListener('resize', resize);
// the headline's web font changes its line widths: fit the hero machine again once fonts are in
document.fonts?.ready.then(() => resize());
renderPage();
applyState(false);
resize();
const overlayObserver = new ResizeObserver(resize);
[box, heroBox].forEach(el => overlayObserver.observe(el));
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
      const model = buildModule(sch, { opaque: true, displayPower: true, block: s.block, hull: HULL, glassOpacity: 0.3 });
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
    } catch (e) { console.warn(`模块 ${s.id} 加载失败`, e); }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  $('loading').textContent = '实时渲染 · 模型来自游戏存档';
  if (!data.realLayout) console.table(window.__slotHeights);
  resize();
  window.__machineAllModels = performance.now();
  // the live scene is complete: let the still poster fade away
  requestAnimationFrame(() => requestAnimationFrame(() => $('heroPoster')?.classList.add('gone')));
}
loadModels();
