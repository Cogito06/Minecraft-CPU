// A night-time floating island cut out of the world: dark grass on top, then
// dirt and stone strata stepping inward to a ragged point. Torches on the rim.
// All textures are drawn in pixel.js; nothing is downloaded.
import { THREE, addLampHalos } from './voxel.js';
import { tex } from './pixel.js';

const mats = {};
const FLAMES = [];
const still = matchMedia('(prefers-reduced-motion: reduce)');
function terrain(kind, tint) {
  const key = kind + tint;
  if (mats[key]) return mats[key];
  const map = new THREE.CanvasTexture(tex[kind]());
  map.colorSpace = THREE.SRGBColorSpace; map.magFilter = THREE.NearestFilter;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return (mats[key] = new THREE.MeshStandardMaterial({ map, color: tint, roughness: 1 }));
}
const tiled = (m, rx, ry) => { const c = m.clone(); c.map = m.map.clone(); c.map.repeat.set(rx, ry); c.map.needsUpdate = true; return c; };

// Union of axis-aligned rectangles as non-overlapping strips (keeps faces clean).
function strips(rects) {
  const edges = [...new Set(rects.flatMap(r => [r.z, r.z + r.d]))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const z0 = edges[i], z1 = edges[i + 1];
    const spans = rects.filter(r => r.z < z1 && r.z + r.d > z0).map(r => [r.x, r.x + r.w]).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [a, b] of spans) { const l = merged.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else merged.push([a, b]); }
    for (const [a, b] of merged) out.push({ x: a, z: z0, w: b - a, d: z1 - z0 });
  }
  return out;
}

export const islandUnit = (w, d) => Math.max(3, Math.min(w, d) / 22);
export const islandDepth = (w, d) => islandUnit(w, d) * 6.2;

// rects: [{x,z,w,d}] top footprints (one big board, or many pads + bridges).
export function makeIsland(scene, rects, { unit, torchEvery = 0, bridgeMax = 0 } = {}) {
  const group = new THREE.Group();
  const grass = terrain('grass', 0x71917f), dirt = terrain('dirt', 0xa89cb0), stone = terrain('stone', 0x9aa3b4);
  const box = new THREE.BoxGeometry(1, 1, 1), m4 = new THREE.Matrix4();
  const put = (list, mat, y, h) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(box, mat, list.length);
    list.forEach((r, i) => { m4.makeScale(r.w, h, r.d); m4.setPosition(r.x + r.w / 2, y, r.z + r.d / 2); mesh.setMatrixAt(i, m4); });
    group.add(mesh);
  };
  const top = strips(rects);
  const span = Math.max(...top.map(r => Math.max(r.w, r.d)));
  // grass cap: grass texture on top, a grass-lipped dirt band on the sides
  const side = tiled(terrain('grassSide', 0xa8adb8), span / unit, 1);
  put(top, [side, side, tiled(grass, span / unit, span / unit), dirt, side, side], -unit * 0.5, unit);
  // strata: each layer steps inward with a little irregularity per rect
  const solid = rects.filter(r => Math.min(r.w, r.d) > bridgeMax);
  for (let layer = 0; layer < 7; layer++) {
    const t = (layer + 1) / 8, cut = t * t * 0.9 + t * 0.08;
    const shrunk = solid.map((r, i) => {
      const jx = Math.sin(i * 7.1 + layer * 1.3) * r.w * 0.04, jz = Math.cos(i * 3.7 + layer * 2.1) * r.d * 0.04;
      const w = r.w * (1 - cut), d = r.d * (1 - cut);
      return { x: r.x + (r.w - w) / 2 + jx, z: r.z + (r.d - d) / 2 + jz, w, d };
    }).filter(r => r.w > unit * 0.6 && r.d > unit * 0.6);
    put(strips(shrunk), layer < 2 ? tiled(dirt, span / unit, 1) : tiled(stone, span / unit, 1), -unit * (1.5 + layer * 0.75), unit * 0.75);
  }
  // torches on the rim of every solid piece, pointing the warm light outwards
  if (torchEvery > 0) {
    const pts = [];
    for (const r of solid) {
      const nx = Math.max(1, Math.round(r.w / torchEvery)), nz = Math.max(1, Math.round(r.d / torchEvery));
      for (let i = 0; i <= nx; i++) for (const z of [r.z + unit * 0.4, r.z + r.d - unit * 0.4]) pts.push([r.x + unit * 0.4 + (r.w - unit * 0.8) * i / nx, z]);
      for (let i = 1; i < nz; i++) for (const x of [r.x + unit * 0.4, r.x + r.w - unit * 0.4]) pts.push([x, r.z + unit * 0.4 + (r.d - unit * 0.8) * i / nz]);
    }
    const s = unit * 0.16, h = unit * 0.62;
    const stick = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 }), pts.length);
    const flame = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xffc35a, toneMapped: false }), pts.length);
    FLAMES.push(flame.material);
    pts.forEach(([x, z], i) => {
      m4.makeScale(s, h, s); m4.setPosition(x, h / 2, z); stick.setMatrixAt(i, m4);
      m4.makeScale(s * 1.1, s * 1.1, s * 1.1); m4.setPosition(x, h + s * 0.4, z); flame.setMatrixAt(i, m4);
    });
    group.add(stick, flame);
    addLampHalos(group, pts.map(([x, z]) => ({ x: x - s * 2, y: h - s * 3.6, z: z - s * 2 })), s * 4);
  }
  scene.add(group);
  return group;
}

// Torches breathe a little; this stops when the reader asks for reduced motion.
const FLAME = new THREE.Color(0xffc35a);
export function flicker(time) {
  const k = still.matches ? 1 : 0.9 + 0.06 * Math.sin(time * 0.0071) + 0.04 * Math.sin(time * 0.0173);
  for (const m of FLAMES) m.color.copy(FLAME).multiplyScalar(k);
}
