// Read Sponge .schem files and turn them into three.js meshes.
import * as THREE from '../vendor/three.module.js';
import { tex as px } from './pixel.js';
import { blockMaterial } from './blocks.js';
import { DAY } from './theme.js';
import { EffectComposer } from '../vendor/post/EffectComposer.js';
import { RenderPass } from '../vendor/post/RenderPass.js';
import { UnrealBloomPass } from '../vendor/post/UnrealBloomPass.js';
import { OutputPass } from '../vendor/post/OutputPass.js';

/* ---------- NBT ---------- */
function readNBT(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  const dec = new TextDecoder();
  const str = () => { const n = dv.getUint16(p); p += 2; const s = dec.decode(buf.subarray(p, p + n)); p += n; return s; };
  const payload = (t) => {
    switch (t) {
      case 1: return dv.getInt8(p++);
      case 2: { const v = dv.getInt16(p); p += 2; return v; }
      case 3: { const v = dv.getInt32(p); p += 4; return v; }
      case 4: { const v = dv.getBigInt64(p); p += 8; return v; }
      case 5: { const v = dv.getFloat32(p); p += 4; return v; }
      case 6: { const v = dv.getFloat64(p); p += 8; return v; }
      case 7: { const n = dv.getInt32(p); p += 4; const v = buf.subarray(p, p + n); p += n; return v; }
      case 8: return str();
      case 9: { const et = dv.getInt8(p++); const n = dv.getInt32(p); p += 4; const a = []; for (let i = 0; i < n; i++) a.push(payload(et)); return a; }
      case 10: { const o = {}; for (;;) { const tt = dv.getInt8(p++); if (tt === 0) return o; const k = str(); o[k] = payload(tt); } }
      case 11: { const n = dv.getInt32(p); p += 4; const a = new Int32Array(n); for (let i = 0; i < n; i++) { a[i] = dv.getInt32(p); p += 4; } return a; }
      case 12: { const n = dv.getInt32(p); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(dv.getBigInt64(p)); p += 8; } return a; }
      default: throw new Error('bad NBT tag ' + t);
    }
  };
  const t = dv.getInt8(p++); str();
  return payload(t);
}

function parseState(s) {
  const m = s.match(/^([^\[]+)(?:\[(.*)\])?$/);
  const props = {};
  if (m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); props[k] = v; }
  return { name: m[1].replace('minecraft:', ''), props };
}

export function parseSchem(arrayBuffer) {
  let bytes = new Uint8Array(arrayBuffer);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = window.pako.inflate(bytes);
  let root = readNBT(bytes);
  if (root.Schematic) root = root.Schematic; // v3
  const w = root.Width, h = root.Height, d = root.Length;
  const blocksTag = root.Blocks || root; // v3 vs v2
  const palette = blocksTag.Palette;
  const data = blocksTag.Data || root.BlockData;
  const lookup = [];
  for (const [k, v] of Object.entries(palette)) lookup[v] = parseState(k);
  const blocks = [];
  let i = 0, idx = 0;
  while (i < data.length) {
    let v = 0, shift = 0, b;
    do { b = data[i++]; v |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    const st = lookup[v];
    if (st && st.name !== 'air') {
      const x = idx % w, z = Math.floor(idx / w) % d, y = Math.floor(idx / (w * d));
      blocks.push({ x, y, z, ...st });
    }
    idx++;
  }
  return { w, h, d, blocks };
}

export async function loadSchem(url) {
  const r = await fetch(url);
  if (r.ok) return parseSchem(await r.arrayBuffer());
  // hosts that refuse binary files can serve a base64 copy next to it
  const t = await fetch(url + '.b64.txt');
  if (!t.ok) throw new Error(url + ' ' + r.status);
  const bin = atob((await t.text()).trim());
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return parseSchem(u8.buffer);
}

/* ---------- meshes ---------- */
// Each block kind gets a small procedural texture: bevelled edges, fine noise, and
// a pattern that says what it is (lamp grid, redstone dots, glass frame).
const PAL = {
  stone: '#9aa1a9', wool: '#eceff2', glass: '#bfe6f5', rblock: '#c25a3c',
  lampOff: '#5b4636', lampOn: '#ffcf4d', wire: '#f58a52', wireOff: '#8a7f7c',
  rep: '#a9aeb4', torchOn: '#f5874f', torchOff: '#6a2a20',
};
const WOOL_COLORS = { white: '#f0eee5', orange: '#ed8624', magenta: '#c346b5', light_blue: '#4cb6dc', yellow: '#e9c132', lime: '#75bd35', pink: '#ed8ca7', gray: '#555963', light_gray: '#adb0aa', cyan: '#239aab', purple: '#8452b4', blue: '#426cce', brown: '#855237', green: '#568832', red: '#c83d31', black: '#303039' };
const TINTS = Object.fromEntries(Object.entries(WOOL_COLORS).map(([k,v]) => [k,new THREE.Color(v)]));
const WHITE = new THREE.Color('#ffffff');
const blockTint = b => TINTS[b.name.replace(/_(wool|concrete|terracotta)$/, '')] || WHITE;
const EMIT = { rblock: ['#e8703f', 0.6], wire: ['#ffa35c', 1.7], wireOff: ['#6a5a55', 0.1], torchOn: ['#ffa35c', 2.4], lampOn: ['#ffd36a', 2.0] };

// Matte colours chosen to read like the in-game blocks (drawn here, no game textures).
const DYES = ['white','orange','magenta','light_blue','yellow','lime','pink','gray','light_gray','cyan','purple','blue','brown','green','red','black'];
const CONCRETE = ['#cfd5d6','#e06100','#a9309f','#2389c6','#f1af15','#5ea818','#d5658e','#36393d','#7d7d73','#157788','#64209c','#2c2e8f','#603c20','#495b24','#8e2020','#080a0f'];
const TERRACOTTA = ['#d1b2a1','#a15325','#95576c','#706c8a','#ba8523','#677535','#a04d4e','#392a23','#876b62','#575b5b','#764656','#4a3b5b','#4d3323','#4c532a','#8f3d2e','#251610'];
const GLASS_DYE = ['#f9fffe','#f9801d','#c74ebd','#3ab3da','#fed83d','#80c71f','#f38baa','#474f52','#9d9d97','#169c9c','#8932b8','#3c44aa','#835432','#5e7c16','#b02e26','#1d1d21'];
const BLOCK_COLOR = { stone: '#7d7d7d', smooth_stone: '#9e9e9e' };
DYES.forEach((d, i) => { BLOCK_COLOR[d + '_concrete'] = CONCRETE[i]; BLOCK_COLOR[d + '_terracotta'] = TERRACOTTA[i]; BLOCK_COLOR[d + '_stained_glass'] = GLASS_DYE[i]; });
// A part's colour block (e.g. cyan_terracotta) and the stained glass of the same dye.
export function blockColor(name) { return BLOCK_COLOR[name] || null; }
export function glassFor(name) { const d = DYES.find(d => name?.startsWith(d + '_')); return d ? BLOCK_COLOR[d + '_stained_glass'] : (name === 'smooth_stone' || name === 'stone' ? '#c9ccd0' : null); }
const COLOURED = /_(concrete|terracotta|stained_glass)$/;

function kindOf(b) {
  const n = b.name;
  if (n === 'stone' || n.endsWith('stone') || n === 'smooth_stone') return 'stone';
  if (n.endsWith('wool') || n.endsWith('concrete') || n.endsWith('terracotta')) return 'wool';
  if (n.includes('glass')) return 'glass';
  if (n === 'redstone_block') return 'rblock';
  if (n === 'redstone_lamp') return b.props.lit === 'true' ? 'lampOn' : 'lampOff';
  if (n === 'redstone_wire') return Number(b.props.power || 0) > 0 ? 'wire' : 'wireOff';
  if (n === 'repeater' || n === 'comparator') return 'rep';
  if (n.includes('redstone_torch') || n.includes('redstone_wall_torch')) return b.props.lit === 'false' ? 'torchOff' : 'torchOn';
  return 'stone';
}

function shade(hex, k) {
  const c = new THREE.Color(hex);
  return k >= 0 ? c.lerp(new THREE.Color('#ffffff'), k) : c.lerp(new THREE.Color('#000000'), -k);
}
const TEX = {};
function texture(kind, emissive = false) {
  const key = kind + (emissive ? ':e' : '');
  if (TEX[key]) return TEX[key];
  let src = {
    stone: px.stone(), wool: px.wool(), glass: px.glass(), rblock: px.redstoneBlock(),
    lampOff: px.lamp(false), lampOn: px.lamp(true), wire: px.dust(true), wireOff: px.dust(false),
    rep: px.repeater(), torchOn: px.redstoneBlock(), torchOff: px.stone(),
  }[kind] || px.stone();
  // Bake a one-pixel seam into solid faces without another texture lookup.
  const face = document.createElement('canvas'); face.width = face.height = 16;
  const ctx = face.getContext('2d'); ctx.drawImage(src, 0, 0);
  if (!emissive && ['stone', 'wool', 'rep', 'rblock'].includes(kind)) {
    ctx.strokeStyle = 'rgba(9,16,25,.38)'; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, 15, 15);
  }
  if (emissive && kind === 'rep') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 16, 16); ctx.fillStyle = '#ff8a4a'; ctx.fillRect(7, 3, 2, 2); ctx.fillRect(7, 10, 2, 2); }
  const t = new THREE.CanvasTexture(face);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return (TEX[key] = t);
}

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  slab: new THREE.BoxGeometry(1, 0.12, 1).translate(0, -0.42, 0),
  rep: new THREE.BoxGeometry(0.98, 0.2, 0.98).translate(0, -0.4, 0),
  torch: new THREE.BoxGeometry(0.2, 0.62, 0.2).translate(0, -0.19, 0),
};
const MAT = {};
// Static vertex shading keeps the foot of each block darker than its top.
for (const geo of Object.values(GEO)) {
  const pos = geo.attributes.position, normal = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  geo.computeBoundingBox();
  const lo = geo.boundingBox.min.y, span = geo.boundingBox.max.y - lo;
  for (let i = 0; i < pos.count; i++) {
    const v = normal.getY(i) > 0.5 ? 1 : normal.getY(i) < -0.5 ? 0.4 : 0.46 + 0.48 * (pos.getY(i) - lo) / span;
    colors.set([v, v, v], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
function mat(kind) {
  if (MAT[kind]) return MAT[kind];
  const o = { map: texture(kind), vertexColors: true, roughness: kind === 'glass' ? 0.1 : kind === 'stone' ? 0.85 : 0.6, metalness: kind === 'rep' || kind === 'stone' ? 0.15 : 0.02 };
  if (kind === 'glass') Object.assign(o, { transparent: true, opacity: 0.12, depthWrite: false });
  if (kind === 'wire' || kind === 'wireOff') o.alphaTest = 0.2;
  if (kind === 'rep') Object.assign(o, { emissive: new THREE.Color('#ff7a3a'), emissiveMap: texture('rep', true), emissiveIntensity: 0.8 });
  if (EMIT[kind]) Object.assign(o, { emissive: new THREE.Color('#ffffff'), emissiveMap: texture(kind, true), emissiveIntensity: EMIT[kind][1] });
  return (MAT[kind] = new THREE.MeshStandardMaterial(o));
}
const GEO_OF = { wire: 'slab', wireOff: 'slab', rep: 'rep', torchOn: 'torch', torchOff: 'torch' };
// Circuit components win over backing blocks inside a coarse LOD cell.
const LOD_PRIORITY = { stone: 0, wool: 1, glass: 2, rep: 4, lampOff: 5, wireOff: 6, wire: 7, rblock: 8, torchOff: 9, torchOn: 10, lampOn: 11 };
const LOD_MAT = {};
function lodMat(kind) {
  if (!LOD_MAT[kind]) {
    const m = mat(kind).clone();
    m.color.set({ stone: '#d5d2cc' }[kind] || '#ffffff');
    LOD_MAT[kind] = m;
  }
  return LOD_MAT[kind];
}

// Build a group for one module. `lit` is a Set of "x,y,z" keys forced on (demo lamps).
export function buildModule(schem, { lit, maxInstances = 24000, opaque = false, displayPower = false, block = null, glassOpacity = 0.5, hull = 0 } = {}) {
  const solidTint = block && blockColor(block) ? new THREE.Color(blockColor(block)) : null;
  const glassTint = block && glassFor(block) ? new THREE.Color(glassFor(block)) : null;
  const tintOf = (b, k) => {
    if (COLOURED.test(b.name)) return new THREE.Color(BLOCK_COLOR[b.name] || '#ffffff');
    if (k === 'stone' && solidTint) return solidTint;
    if (k === 'glass' && glassTint) return glassTint;
    return k === 'wool' ? blockTint(b) : WHITE;
  };
  const coloured = !!solidTint || schem.blocks.some(b => COLOURED.test(b.name));
  // The overview is drawn at a few pixels per circuit. Aggregate occupied cells,
  // keeping their real positions and overall proportions, then remove interiors.
  let step = 1, visible = schem.blocks;
  while (visible.length > maxInstances) {
    step++;
    const cells = new Map();
    for (const b of schem.blocks) {
      const x = Math.floor(b.x / step) * step, y = Math.floor(b.y / step) * step, z = Math.floor(b.z / step) * step;
      const key = `${x},${y},${z}`;
      const previous = cells.get(key);
      if (!previous || LOD_PRIORITY[kindOf(b)] > LOD_PRIORITY[kindOf(previous)]) cells.set(key, { ...b, x, y, z });
    }
    visible = [...cells.values()];
  }
  const keyAt = (x, y, z) => x + schem.w * (z + schem.d * y);
  const occupied = new Set(visible.map(b => keyAt(b.x, b.y, b.z)));
  const glassCells = new Set(visible.filter(b => kindOf(b) === 'glass').map(b => keyAt(b.x, b.y, b.z)));
  const isGlass = (x, y, z) => x >= 0 && x < schem.w && y >= 0 && y < schem.h && z >= 0 && z < schem.d && glassCells.has(keyAt(x, y, z));
  const hasBlock = (x, y, z) => x >= 0 && x < schem.w && y >= 0 && y < schem.h && z >= 0 && z < schem.d && occupied.has(keyAt(x, y, z));
  visible = visible.filter(b => !(hasBlock(b.x+step,b.y,b.z) && hasBlock(b.x-step,b.y,b.z)
    && hasBlock(b.x,b.y+step,b.z) && hasBlock(b.x,b.y-step,b.z)
    && hasBlock(b.x,b.y,b.z+step) && hasBlock(b.x,b.y,b.z-step)));
  const dense = displayPower && schem.blocks.length / Math.max(1, new Set(schem.blocks.map(b => b.x * 4096 + b.z)).size) > 6;
  // Powered display: signal travels along the real wire runs. Walk each run of
  // connected dust and light it in dashes, so live paths follow the wiring
  // instead of square patches, and no part turns into a solid sheet of colour.
  let liveRun = null, dist = null;
  const L = 7 * step;
  if (displayPower && !dense) {
    const dustAt = new Map();
    for (const b of visible) if (kindOf(b) === 'wireOff') dustAt.set(keyAt(b.x, b.y, b.z), b);
    dist = new Map();
    for (const [k0, b0] of dustAt) {
      if (dist.has(k0)) continue;
      dist.set(k0, 0); const queue = [b0];
      for (let qi = 0; qi < queue.length; qi++) {
        const b = queue[qi], d = dist.get(keyAt(b.x, b.y, b.z));
        for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) for (const dy of [0, step, -step]) {
          const k = keyAt(b.x + dx, b.y + dy, b.z + dz), nb = dustAt.get(k);
          if (nb && !dist.has(k)) { dist.set(k, d + step); queue.push(nb); }
        }
      }
    }
    liveRun = b => dist.get(keyAt(b.x, b.y, b.z));
  }
  const groups = {};
  for (const b of visible) {
    let k = kindOf(b);
    if (lit && lit.has(`${b.x},${b.y},${b.z}`)) k = k.startsWith('lamp') ? 'lampOn' : k;
    // Exported schematics hold resting states; a built part is shown running:
    // lamps on and diagonal bands of its dust carrying signal.
    if (displayPower && k === 'lampOff') k = 'lampOn';
    if (displayPower && k === 'wireOff') {
      if (dense) {
        // memory arrays: one small light per bit, set bits sparse and scattered
        const P = 6 * step, C = 2 * step, cx = Math.floor(b.x / P), cz = Math.floor(b.z / P);
        if (b.x % P < C && b.z % P < C && (cx * 7 + cz * 13) % 4 === 0) k = 'wire';
      } else k = 'wireF' + (Math.floor(liveRun(b) / L) % 4);
    }
    (groups[k] ||= []).push(b);
  }
  const g = new THREE.Group();
  const m4 = new THREE.Matrix4();
  const aoColor = new THREE.Color();
  for (let [k, list] of Object.entries(groups)) {
    const flowPhase = k.startsWith('wireF') ? +k[5] : -1;
    if (flowPhase >= 0) k = 'wireOff';
    if (k === 'glass' && coloured) { g.add(glassShell(list, isGlass, step, schem, tintOf, glassOpacity)); continue; }
    // Keep circuit cells thin at every LOD: dense RAM must not become red cubes.
    let material = step > 1 ? lodMat(k) : mat(k);
    if (opaque && !['glass', 'wire', 'wireOff', 'rep', 'torchOn', 'torchOff'].includes(k)) {
      material = material.clone();
      material.transparent = false; material.opacity = 1; material.depthWrite = true;
      material.roughness = 0.8; material.metalness = 0;
      // Keep lit faces distinct from shaded sides under the overview lights.
      material.color.set({ stone: coloured ? '#ffffff' : '#dad6cf', wool: '#ffffff', rep: '#ffffff', glass: '#d7e6df' }[k] || '#ffffff');
      if (EMIT[k]) {
        material.color.set(PAL[k]); material.emissive.set(EMIT[k][0]);
        material.emissiveIntensity = EMIT[k][1];
      }
    }
    // The part's own coloured floor and walls: laid block by block, in patches,
    // with a few sister blocks mixed in and a darker ring at the edge, so a
    // big field of one colour still reads as many blocks.
    if (coloured && (k === 'stone' || k === 'wool')) {
      const fk = /terracotta/.test(block || '') ? 'terracotta' : /concrete/.test(block || '') ? 'concrete' : 'stone';
      material = blockMaterial({ color: '#ffffff', kind: fk, space: 'instance', size: step, vertexColors: true, roughness: 0.86,
        jitter: 0.3, seam: 0.5, hue: 0.07, patch: 0.3, alt: fk === 'terracotta' ? 'concrete' : 'terracotta', altShare: 0.1, altTone: 0.84,
        rim: [0, 0, schem.w, schem.d], rimDark: 0.36 });
    }
    const mesh = new THREE.InstancedMesh(GEO[GEO_OF[k] || 'box'], material, list.length);
    list.forEach((b, i) => {
      const sx = Math.min(step, schem.w-b.x), sy = Math.min(step, schem.h-b.y), sz = Math.min(step, schem.d-b.z);
      m4.makeScale(sx, sy, sz); m4.setPosition(b.x+sx/2, b.y+sy/2, b.z+sz/2); mesh.setMatrixAt(i, m4);
      // Local occupancy approximates occlusion once, at build time.
      const covered = hasBlock(b.x,b.y+step,b.z);
      const sides = Number(hasBlock(b.x+step,b.y,b.z)) + Number(hasBlock(b.x-step,b.y,b.z))
        + Number(hasBlock(b.x,b.y,b.z+step)) + Number(hasBlock(b.x,b.y,b.z-step));
      const ao = 1 - (covered ? 0.22 : 0) - sides * 0.055;
      aoColor.copy(tintOf(b, k)).multiplyScalar(ao);
      mesh.setColorAt(i, aoColor);
    });
    mesh.userData.kind = k;
    if (flowPhase >= 0) FLOWS.push({ mesh, phase: flowPhase, off: material, on: step > 1 ? lodMat('wire') : mat('wire') });
    mesh.userData.opaque = opaque && k !== 'glass';
    mesh.castShadow = k !== 'glass' && k !== 'wire';
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  // A faint coloured hull over the whole part: from afar each part reads as one
  // tinted glass volume, close up the circuits glow through it.
  if (hull && glassTint) {
    const G = Math.max(4, step * 2), top = new Map();
    for (const b of visible) { const k = Math.floor(b.x / G) + ',' + Math.floor(b.z / G); top.set(k, Math.max(top.get(k) || 0, b.y + step)); }
    const cells = [], inHull = new Set();
    for (const [k, h] of top) { const [cx, cz] = k.split(',').map(Number); for (let y = 0; y < h; y += G) { cells.push({ x: cx * G, y, z: cz * G, name: 'glass' }); inHull.add(`${cx * G},${y},${cz * G}`); } }
    const hsl = glassTint.getHSL({}); // grey parts: a lighter touch, or they read as empty glass cases
    const shell = glassShell(cells, (x, y, z) => inHull.has(`${x},${y},${z}`), G, schem, () => glassTint, hsl.s < 0.15 ? hull * 0.45 : hull);
    shell.material.emissive = glassTint.clone(); shell.material.emissiveIntensity = 0.06;
    shell.renderOrder = 1; shell.userData.hull = true;
    g.add(shell);
  }
  g.userData.size = [schem.w, schem.h, schem.d];
  g.userData.lodStep = step;
  g.userData.instances = visible.length;
  // lowest occupied y, so modules sit on the board instead of floating on their 3-block shell
  let minY = Infinity, maxY = 0;
  for (const b of schem.blocks) {
    if (b.y < minY) minY = b.y; if (b.y > maxY) maxY = b.y;
  }
  // Coarse cells can extend below the lowest source block. Fit the rendered
  // geometry too, so the lowest layer never disappears inside the slot pad.
  g.userData.occupiedBounds = new THREE.Box3().setFromObject(g);
  // Blocks per occupied column: dense memory arrays read as solid walls when stretched.
  { const cols = new Set(schem.blocks.map(b => b.x * 4096 + b.z)); g.userData.columnDepth = schem.blocks.length / Math.max(1, cols.size); }
  g.userData.minY = isFinite(minY) ? minY : 0;
  g.userData.maxY = maxY;
  addLampHalos(g, groups.lampOn || [], step);
  return g;
}

// Stained glass as one translucent shell per part: only faces that look out of
// the glass are drawn, so a part reads as a coloured volume with its circuits
// glowing through, and same-coloured layers blend the same in any order.
function glassShell(list, isGlass, step, schem, tintOf, opacity) {
  const pos = [], nor = [], col = [];
  const c = new THREE.Color();
  const FACES = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
  for (const b of list) {
    const lo = [b.x, b.y, b.z], size = [Math.min(step, schem.w - b.x), Math.min(step, schem.h - b.y), Math.min(step, schem.d - b.z)];
    const base = tintOf(b, 'glass');
    for (const [a, sgn] of FACES) {
      const n = [0, 0, 0]; n[a] = sgn;
      if (isGlass(b.x + n[0] * step, b.y + n[1] * step, b.z + n[2] * step)) continue;
      const u = (a + 1) % 3, v = (a + 2) % 3;
      const at = (du, dv) => { const p = lo.slice(); p[a] += sgn > 0 ? size[a] : 0; p[u] += du ? size[u] : 0; p[v] += dv ? size[v] : 0; return p; };
      let q = [at(0, 0), at(1, 0), at(1, 1), at(0, 0), at(1, 1), at(0, 1)];
      if (sgn < 0) q = [q[0], q[2], q[1], q[3], q[5], q[4]];
      c.copy(base).multiplyScalar(a === 1 ? (sgn > 0 ? 1 : 0.6) : 0.85);
      for (const p of q) { pos.push(...p); nor.push(...n); col.push(c.r, c.g, c.b); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // pane by pane: a light frame on every block and a slight shade of its own
  const m = blockMaterial({ kind: 'glass', space: 'local', size: step, seam: -0.5, jitter: 0.3, hue: 0.04, patch: 0.22, vertexColors: true, transparent: true, opacity, depthWrite: false, roughness: 0.6 });
  const tint = list.length ? tintOf(list[0], 'glass') : null;
  if (tint) { m.emissive = tint.clone(); m.emissiveIntensity = 0.18; }
  const mesh = new THREE.Mesh(geo, m);
  mesh.userData.kind = 'glass'; mesh.userData.glassShell = true;
  return mesh;
}

// Signal flowing along the real wire runs: each run is cut into four phases by
// distance along the wire, and the lit phase steps forward slowly. With
// reduced motion the first phase stays lit and nothing moves.
const FLOWS = [];
const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
export function flowWires(time) {
  const cur = still.matches ? 0 : Math.floor(time / 420) % 4;
  for (let i = FLOWS.length - 1; i >= 0; i--) {
    const f = FLOWS[i];
    if (!f.mesh.parent) { if (f.seen) FLOWS.splice(i, 1); continue; }
    f.seen = true;
    if (f.mesh.userData.ghost) continue; // see-through for now, see machine.js showSolo
    f.mesh.material = (4 - f.phase) % 4 === cur ? f.on : f.off;
  }
}

// One bounded draw call per lit module; no offscreen render targets or bloom.
export function addLampHalos(group, lamps, step) {
  if (!lamps.length) return;
  const points = [], stride = Math.max(1, Math.ceil(lamps.length / 24));
  for (let i = 0; i < lamps.length; i += stride) {
    const b = lamps[i]; points.push(b.x + step / 2, b.y + step - 0.001, b.z + step / 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { viewportHeight: { value: 900 }, diameter: { value: step * 4 } },
    vertexShader: `uniform float viewportHeight; uniform float diameter;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        float scale = length(modelMatrix[0].xyz);
        gl_PointSize = clamp(diameter * scale * projectionMatrix[1][1] * viewportHeight * 0.5, 0.0, 40.0);
      }`,
    fragmentShader: `void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      if (r > 1.0) discard;
      gl_FragColor = vec4(1.0, 0.49, 0.12, 0.18 * exp(-5.0 * r * r) * (1.0 - r));
    }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const halo = new THREE.Points(geo, material), viewport = new THREE.Vector2();
  halo.onBeforeRender = (renderer, scene, camera, geometry, activeMaterial) => {
    activeMaterial.uniforms.viewportHeight.value = renderer.getDrawingBufferSize(viewport).y;
  };
  halo.userData.halo = true;
  group.add(halo);
}

let contactTexture;
export function makeContactShadow(w, d, opacity = 0.4) {
  if (!contactTexture) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const ctx = c.getContext('2d'), pixels = ctx.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const edge = Math.max(Math.abs((x - 31.5) / 32), Math.abs((y - 31.5) / 32));
      pixels.data[(y * 64 + x) * 4 + 3] = Math.round(255 * (1 - THREE.MathUtils.smoothstep(edge, 0.52, 1)));
    }
    ctx.putImageData(pixels, 0, 0); contactTexture = new THREE.CanvasTexture(c);
  }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({
    map: contactTexture, color: 0x080e18, transparent: true, opacity, depthWrite: false,
    toneMapped: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  return shadow;
}

// Translucent placeholder for a slot nobody has built yet.
export function buildGhost(size, tone = 'open') {
  const [w, , d] = size;
  const h = 10;
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(w - 6, h, d - 6);
  const fill = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    color: tone === 'building' ? 0x6b5226 : 0x2b3242, transparent: true, opacity: tone === 'building' ? 0.55 : 0.5, depthWrite: false,
  }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({
    color: tone === 'building' ? 0xe0a21b : 0x9fb3cf, transparent: true, opacity: 0.4,
  }));
  fill.position.set(w / 2, h / 2, d / 2); edges.position.copy(fill.position);
  // light grid of "cells" on top so it reads as a block footprint
  const cells = new THREE.Group();
  const cg = new THREE.BoxGeometry(3, 3, 3);
  const cm = new THREE.MeshLambertMaterial({ color: tone === 'building' ? 0xf7cf73 : 0x56627a, transparent: true, opacity: 0.5, depthWrite: false });
  const stride = Math.max(8, Math.ceil(Math.sqrt(w * d / 700)));
  const n = Math.max(0, Math.ceil(w / stride) * Math.ceil(d / stride));
  const inst = new THREE.InstancedMesh(cg, cm, n);
  let i = 0; const m4 = new THREE.Matrix4();
  for (let x = 8; x < w - 6; x += stride) for (let z = 8; z < d - 6; z += stride) {
    if (i >= n) break;
    const hh = 2 + ((x * 7 + z * 13) % 5);
    m4.compose(new THREE.Vector3(x, h + hh * 1.5 / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, hh / 2, 1));
    inst.setMatrixAt(i++, m4);
  }
  inst.count = i;
  cells.add(inst);
  g.add(fill, edges, cells);
  g.userData.size = size; g.userData.minY = 0; g.userData.maxY = h + 6;
  return g;
}

export function fitModuleToBox(model, size) {
  const occupied = model.userData.occupiedBounds;
  const dims = occupied.getSize(new THREE.Vector3());
  // The slot view is a diagram: fill its footprint and exaggerate circuit height.
  const turned = Math.abs(Math.log((size[0]/size[2]) / (dims.z/dims.x))) < Math.abs(Math.log((size[0]/size[2]) / (dims.x/dims.z)));
  model.rotation.y = turned ? Math.PI / 2 : 0;
  const fitted = occupied.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(model.rotation.y));
  const fitSize = fitted.getSize(new THREE.Vector3());
  const sx = size[0] / fitSize.x, sz = size[2] / fitSize.z;
  const scale = Math.min(sx, sz);
  const sy = Math.min(Math.min(size[0],size[2]) * 0.6 / fitSize.y, scale * 2.6);
  model.scale.set(turned ? sz : sx, sy, turned ? sx : sz);
  model.position.set(-fitted.min.x*sx, -fitted.min.y*sy, -fitted.min.z*sz);
  model.userData.slotFit = { height: fitSize.y * sy, scaleY: sy, positionY: model.position.y };
  return scale;
}

// Compare actual fitted geometry, rather than schematic boxes or slot heights.
// Retain the original fit so progressively loaded models never compound scaling.
export function capSlotHeights(entries) {
  if (!entries.length) return [];
  const heights = entries.map(({ model }) => model.userData.slotFit.height).sort((a,b) => a-b);
  const mid = Math.floor(heights.length / 2);
  const median = heights.length % 2 ? heights[mid] : (heights[mid-1] + heights[mid]) / 2;
  const cap = median * 2;  // let tall parts stand out: a skyline, not a flat slab
  return entries.map(({ id, model }) => {
    const fit = model.userData.slotFit, ratio = Math.min(1, cap / fit.height) * Math.min(1, 4 / (model.userData.columnDepth || 1));
    model.scale.y = fit.scaleY * ratio;
    model.position.y = fit.positionY * ratio;
    model.updateMatrix();
    const actual = model.userData.occupiedBounds.clone().applyMatrix4(model.matrix);
    return { id, exaggeratedHeight: fit.height, cap, finalHeight: actual.max.y - actual.min.y, verticalRatio: ratio };
  });
}

export function setGroupOpacity(g, o) {
  g.traverse((m) => {
    if (!m.material) return;
    if (m.userData.halo) { m.visible = o > 0.01; return; }
    if (!m.userData.baseOpacity) m.userData.baseOpacity = m.material.opacity ?? 1;
    if (!m.userData.ownMat) { m.material = m.material.clone(); m.userData.ownMat = true; }
    m.material.transparent = (!m.userData.opaque && m.userData.kind === 'glass') || o < 1;
    m.material.opacity = m.userData.baseOpacity * o;
    m.visible = o > 0.01;
  });
}

// Orthographic iso camera that frames a box.
export function makeIsoCamera(aspect) {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100000, 100000);
  cam.userData.aspect = aspect;
  return cam;
}

export function frame(cam, controls, box, aspect, margin = 1.15, offset = [0, 0]) {
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  const r = Math.max(s.x, s.z) * 0.62 + s.y * 0.3;
  const half = r * margin;
  cam.left = -half * aspect; cam.right = half * aspect; cam.top = half; cam.bottom = -half;
  cam.zoom = 1;
  const dir = new THREE.Vector3(...(cam.userData.dir || [1, 0.95, 1])).normalize();
  c.x += offset[0] * half; c.z += offset[1] * half;
  cam.position.copy(c).addScaledVector(dir, 2000);
  cam.lookAt(c);
  cam.updateProjectionMatrix();
  if (controls) { controls.target.copy(c); controls.update(); }
}

export function frameProjected(cam, controls, box, aspect, direction = [1,0.95,1], fill = 0.86) {
  frame(cam, controls, box, aspect, 1);
  cam.position.copy(controls.target).addScaledVector(new THREE.Vector3(...direction).normalize(),2000);
  cam.lookAt(controls.target); cam.updateMatrixWorld();
  let extentX=0, extentY=0;
  for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y]) for (const z of [box.min.z,box.max.z]) {
    const p=new THREE.Vector3(x,y,z).project(cam);
    extentX=Math.max(extentX,Math.abs(p.x)); extentY=Math.max(extentY,Math.abs(p.y));
  }
  cam.zoom=fill/Math.max(extentX,extentY); cam.updateProjectionMatrix(); controls.update();
}

// Two skies, same code: blue-hour dusk by default, ?sky=moon for the darker night.
export const SKY_MODE = DAY ? 'day' : (typeof location !== 'undefined' && new URLSearchParams(location.search).get('sky') === 'moon') ? 'moon' : 'dusk';
const SKY = {
  moon: { stops: ['#1c2747', '#2e3e63', '#4b5b82'], warm: 'rgba(240,170,120,.22)', hills: ['#3a4769', '#2b3655'], hemi: [0xb8c8ff, 0x2a3350, 1.6], sun: [0xe4e9ff, 1.8], d2: 0x7fb6d8 },
  // morning: clear blue overhead, warm haze at the horizon, a low sun
  day: { stops: ['#6aa6dc', '#b7d6ee', '#f3ede3'], warm: 'rgba(255,214,160,.55)', hills: ['#b7c0c6', '#a3aeb2'], hemi: [0xd4e6ff, 0xcbb28c, 1.15], sun: [0xffd6a8, 3.1], d2: 0xbfd4ee },
  dusk: { stops: ['#1c2349', '#3f4276', '#b48d96'], warm: 'rgba(255,186,140,.34)', hills: ['#4d4c7a', '#423f6c'], hemi: [0xd6d8ff, 0x5c5a7c, 1.25], sun: [0xffe2c8, 2.7], d2: 0x9fb6e0 },
}[SKY_MODE];

export function addLights(scene, night = false, shadowBox = null) {
  const lit = night || DAY; // the day and night palettes both live in SKY
  scene.add(new THREE.HemisphereLight(lit ? SKY.hemi[0] : 0xf2f7ff, lit ? SKY.hemi[1] : 0x5f6f80, lit ? SKY.hemi[2] : 0.95));
  const d = new THREE.DirectionalLight(lit ? SKY.sun[0] : 0xfff6e8, lit ? SKY.sun[1] : 2.3);
  const tgt = new THREE.Object3D(); scene.add(tgt);
  if (shadowBox) {
    const c = shadowBox.getCenter(new THREE.Vector3()), s = shadowBox.getSize(new THREE.Vector3());
    tgt.position.copy(c);
    d.position.copy(c).add(new THREE.Vector3(-0.35, 1, 0.55).normalize().multiplyScalar(Math.max(s.x, s.z)));
    d.castShadow = true;
    const r = Math.max(s.x, s.z) * 0.75;
    Object.assign(d.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: Math.max(s.x, s.z) * 3 });
    d.shadow.mapSize.set(4096, 4096);
    d.shadow.bias = -0.0004; d.shadow.normalBias = 0.6;
  } else if (DAY) d.position.set(-700, 520, 260); // low morning sun from the left
  else d.position.set(-300, 900, 450);
  d.target = tgt;
  scene.add(d);
  const fill = new THREE.DirectionalLight(DAY ? 0xbcd2ec : 0xc5d8e1, DAY ? 0.55 : 0.65);
  fill.position.set(350, 650, 700); scene.add(fill);
  const d2 = new THREE.DirectionalLight(lit ? SKY.d2 : 0x60e7e3, DAY ? 0.35 : 0.5);
  d2.position.set(600, 300, -200);
  scene.add(d2);
}

// Renderer + bloom so lit redstone and lamps glow.
export function makeStage(canvas, { bloom = true } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  let composer = null, bloomPass = null, cam = null;
  let skyOn = false, skyW = canvas.clientWidth || 1024, skyH = canvas.clientHeight || 768;
  let moonAt = [0.56, 0.07];
  const paintSky = () => {
    if (DAY) return paintDay();
    const W = Math.max(64, Math.round(skyW / 2)), H = Math.max(64, Math.round(skyH / 2));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, SKY.stops[0]); gr.addColorStop(0.55, SKY.stops[1]); gr.addColorStop(1, SKY.stops[2]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // a band of warm light low on the horizon, so the dark is never dead black
    const hz = g.createRadialGradient(W * 0.5, H * 1.05, H * 0.05, W * 0.5, H * 1.05, H * 0.75);
    hz.addColorStop(0, SKY.warm); hz.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hz; g.fillRect(0, 0, W, H);
    let seed = 73; const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
    // stars: mostly single pixels, some 2×2, a few bright four-point ones
    const n = Math.round(W * H / (SKY_MODE === 'dusk' ? 3000 : 1100));
    for (let i = 0; i < n; i++) {
      const x = Math.floor(rand() * W), y = Math.floor(rand() * H * 0.7), r = rand();
      g.globalAlpha = 0.35 + rand() * 0.6;
      g.fillStyle = r > 0.85 ? '#cfe6ff' : r > 0.7 ? '#7fd3dc' : '#8ea3c4';
      if (r > 0.96) { g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 3); }
      else g.fillRect(x, y, r > 0.75 ? 2 : 1, r > 0.75 ? 2 : 1);
    }
    g.globalAlpha = 1;
    // a square moon with a soft glow and darker crater pixels
    const m = Math.max(12, Math.round(Math.min(W, H) * 0.075)), mx = Math.round(W * moonAt[0]), my = Math.round(H * moonAt[1]);
    const glow = g.createRadialGradient(mx + m / 2, my + m / 2, m * 0.4, mx + m / 2, my + m / 2, m * 2.6);
    glow.addColorStop(0, 'rgba(190,215,255,.22)'); glow.addColorStop(1, 'rgba(190,215,255,0)');
    g.fillStyle = glow; g.fillRect(mx - m * 3, my - m * 3, m * 7, m * 7);
    g.fillStyle = '#e9eef7'; g.fillRect(mx, my, m, m);
    g.fillStyle = '#c3cad8'; g.fillRect(mx, my + m - 2, m, 2); g.fillRect(mx + m - 2, my, 2, m);
    const q = m / 8;
    g.fillStyle = '#b6bfd0';
    for (const [cx, cy, cw] of [[1, 1, 2], [5, 2, 1], [2, 5, 1], [5, 5, 2], [3, 3, 1]]) g.fillRect(mx + cx * q, my + cy * q, cw * q, cw * q);
    // a faint blocky aurora: a few stepped bands of cold light high up
    for (let k = 0; k < 3; k++) {
      const step = Math.max(4, Math.round(W / 96)), base = H * (0.16 + k * 0.07);
      for (let x = 0; x < W; x += step) {
        const u = x / W, y = Math.floor((base + Math.sin(u * 5.2 + k * 1.7) * H * 0.05 + Math.sin(u * 13 + k) * H * 0.012) / step) * step;
        const a = Math.max(0, Math.sin(u * Math.PI * 1.15 + k * 0.6 - 0.2)) * (0.05 - k * 0.012);
        g.fillStyle = `rgba(${k === 1 ? '150,120,230' : '110,210,215'},${a.toFixed(3)})`;
        g.fillRect(x, y, step, step * (3 + k));
      }
    }
    // two ranges of stepped voxel hills, far and faint; the nearer one darker
    for (let layer = 0; layer < 2; layer++) {
      const ridge = layer ? [[0, .95], [.12, .9], [.25, .94], [.38, .88], [.52, .93], [.68, .89], [.83, .94], [1, .9]]
        : [[0, .9], [.14, .82], [.28, .87], [.45, .79], [.6, .86], [.75, .81], [1, .88]];
      const step = Math.max(4, Math.round(W / 128));
      g.fillStyle = SKY.hills[layer];
      for (let x = 0; x < W; x += step) {
        const u = x / W; let i = 0; while (i < ridge.length - 2 && u > ridge[i + 1][0]) i++;
        const [ax, ay] = ridge[i], [bx, by] = ridge[i + 1];
        const y = Math.floor((ay + (by - ay) * (u - ax) / (bx - ax)) * H / step) * step;
        g.fillRect(x, y, step, H - y);
      }
      if (layer) for (const u of [0.18, 0.47, 0.79]) {
        const x = Math.round(W * u), y = Math.round(H * 0.93);
        g.fillStyle = '#ffc35a'; g.fillRect(x, y, 2, 2);
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
    scene.background?.dispose?.(); scene.background = t;
  };
  // Morning: a clear sky going warm and hazy towards the horizon, a low square
  // sun with a wide soft glow and faint rays, flat-bottomed block clouds, and
  // ranges of far mountains fading into the haze.
  const paintDay = () => {
    const W = Math.max(64, Math.round(skyW / 2)), H = Math.max(64, Math.round(skyH / 2));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, SKY.stops[0]); gr.addColorStop(0.42, SKY.stops[1]); gr.addColorStop(0.8, SKY.stops[2]); gr.addColorStop(1, '#f6efe4');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    const sx = W * moonAt[0], sy = H * moonAt[1], m = Math.max(10, Math.round(Math.min(W, H) * 0.05));
    // the sun's glow spreads wide and warms the whole side of the sky
    for (const [r, a] of [[2.4, 0.85], [7, 0.45], [20, 0.26]]) {
      const glow = g.createRadialGradient(sx, sy, m * 0.3, sx, sy, m * r);
      glow.addColorStop(0, `rgba(255,248,232,${a})`); glow.addColorStop(0.45, `rgba(255,242,222,${a * 0.35})`); glow.addColorStop(1, 'rgba(255,240,215,0)');
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
    }
    // faint rays fanning down from the sun
    g.save(); g.globalCompositeOperation = 'lighter';
    let seed = 11; const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
    for (let i = 0; i < 9; i++) {
      const a0 = 0.25 + i * 0.17 + rand() * 0.08, w = 0.025 + rand() * 0.04, L = Math.hypot(W, H);
      const ray = g.createLinearGradient(sx, sy, sx + Math.cos(a0) * L, sy + Math.sin(a0) * L);
      ray.addColorStop(0, 'rgba(255,230,190,.10)'); ray.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = ray; g.beginPath(); g.moveTo(sx, sy);
      g.lineTo(sx + Math.cos(a0 - w) * L, sy + Math.sin(a0 - w) * L); g.lineTo(sx + Math.cos(a0 + w) * L, sy + Math.sin(a0 + w) * L); g.fill();
    }
    g.restore();
    g.fillStyle = '#fff8ea'; g.fillRect(Math.round(sx - m / 2), Math.round(sy - m / 2), m, m);
    // flat block clouds: stepped banks, lit on top, a little darker underneath
    const step = Math.max(3, Math.round(W / 160));
    for (let k = 0; k < 14; k++) {
      const cw = (0.05 + rand() * 0.14) * W, cx = rand() * W, cy = (0.08 + rand() * 0.38) * H, ch = step * (1 + Math.floor(rand() * 3));
      const far = cy / H; // lower clouds are further away: smaller and hazier
      g.globalAlpha = 0.35 + (1 - far) * 0.4;
      for (let x = 0; x < cw; x += step) {
        const t = x / cw, bump = Math.floor(Math.sin(t * Math.PI) * 2.2 + rand() * 0.8) * step;
        g.fillStyle = '#fbf6ee'; g.fillRect(Math.round((cx + x) / step) * step, Math.round(cy / step) * step - bump, step, ch + bump);
        g.fillStyle = 'rgba(196,200,212,.55)'; g.fillRect(Math.round((cx + x) / step) * step, Math.round(cy / step) * step + ch - step, step, step);
      }
    }
    g.globalAlpha = 1;
    // far ranges: stepped ridges, lighter and bluer the further they are
    const ranges = [['#d3e1ea', 0.74, 0.04], ['#c6d7e1', 0.79, 0.05], ['#b9ccd6', 0.84, 0.04]];
    ranges.forEach(([col, base, amp], layer) => {
      const st = Math.max(3, Math.round(W / 180));
      g.fillStyle = col;
      for (let x = 0; x < W; x += st) {
        const u = x / W, y = Math.floor((base + Math.sin(u * 7.1 + layer * 2.3) * amp * 0.5 + Math.sin(u * 17.3 + layer) * amp * 0.3 + Math.abs(Math.sin(u * 3.1 + layer)) * -amp) * H / st) * st;
        g.fillRect(x, y, st, H - y);
      }
      // haze settling over the foot of each range
      const hz = g.createLinearGradient(0, H * (base - amp), 0, H);
      hz.addColorStop(0, 'rgba(246,239,228,0)'); hz.addColorStop(1, 'rgba(246,239,228,.7)');
      g.fillStyle = hz; g.fillRect(0, H * (base - amp * 2), W, H);
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    scene.background?.dispose?.(); scene.background = t;
  };
  const stage = {
    renderer, scene,
    setCamera(c) {
      cam = c;
      if (!bloom) return;
      composer = new EffectComposer(renderer);
      composer.addPass(stage.pass = new RenderPass(scene, c));
      bloomPass = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.6, 0.2, 0.86);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    },
    setSize(w, h) {
      renderer.setSize(w, h, false);
      if (skyOn && (Math.abs(w - skyW) > 40 || Math.abs(h - skyH) > 40)) { skyW = w; skyH = h; paintSky(); }
      if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
    },
    // one renderer, several views: switch the camera without rebuilding the bloom chain
    useCamera(c) { cam = c; if (stage.pass) stage.pass.camera = c; },
    render() { if (composer) composer.render(); else renderer.render(scene, cam); },
    // Night sky painted at half the viewport resolution and drawn with square
    // pixels, so the moon stays square on every screen. Redrawn on resize.
    setSky() { skyOn = true; paintSky(); },
    // where the moon sits, as a fraction of the view; repaints only when it moves
    setMoon(at) { if (at[0] === moonAt[0] && at[1] === moonAt[1]) return; moonAt = at; if (skyOn) paintSky(); },

  };
  return stage;
}

export function project(v, cam, el) {
  const p = v.clone().project(cam);
  return { x: (p.x + 1) / 2 * el.clientWidth, y: (1 - p.y) / 2 * el.clientHeight, behind: p.z > 1 };
}

export { THREE };
