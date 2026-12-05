// Read Sponge .schem files and turn them into three.js meshes.
import * as THREE from '../vendor/three.module.js';
import { tex as px } from './pixel.js';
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
  stone: '#9aa1a9', wool: '#eceff2', glass: '#bfe6f5', rblock: '#cf2b1d',
  lampOff: '#5b4636', lampOn: '#ffcf4d', wire: '#b8231a', wireOff: '#6e231c',
  rep: '#a9aeb4', torchOn: '#ff4a2e', torchOff: '#6a2a20',
};
const EMIT = { rblock: ['#ff3b22', 0.9], wire: ['#ff2a14', 0.55], torchOn: ['#ff5a2a', 3.2], lampOn: ['#ffd36a', 3.0] };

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
  const src = {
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
  const t = new THREE.CanvasTexture(face);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return (TEX[key] = t);
}

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  slab: new THREE.BoxGeometry(0.96, 0.1, 0.96).translate(0, -0.45, 0),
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
  if (kind === 'glass') Object.assign(o, { transparent: true, opacity: 0.9, depthWrite: false });
  if (kind === 'wire' || kind === 'wireOff') o.alphaTest = 0.5;
  if (EMIT[kind]) Object.assign(o, { emissive: new THREE.Color('#ffffff'), emissiveMap: texture(kind, true), emissiveIntensity: EMIT[kind][1] });
  return (MAT[kind] = new THREE.MeshStandardMaterial(o));
}
const GEO_OF = { wire: 'slab', rep: 'rep', torchOn: 'torch', torchOff: 'torch' };
// Circuit components win over backing blocks inside a coarse LOD cell.
const LOD_PRIORITY = { stone: 0, wool: 1, glass: 2, rep: 4, lampOff: 5, wireOff: 6, wire: 7, rblock: 8, torchOff: 9, torchOn: 10, lampOn: 11 };
const LOD_MAT = {};
function lodMat(kind) {
  if (!LOD_MAT[kind]) {
    const m = mat(kind).clone();
    m.color.set({ stone: '#89939f', wool: '#bec5ce', rep: '#727d8b' }[kind] || PAL[kind]);
    if (EMIT[kind]) {
      m.emissive.set(PAL[kind]);
      m.emissiveIntensity = kind === 'torchOn' || kind === 'lampOn' ? 0.65 : 0.25;
    }
    LOD_MAT[kind] = m;
  }
  return LOD_MAT[kind];
}

// Build a group for one module. `lit` is a Set of "x,y,z" keys forced on (demo lamps).
export function buildModule(schem, { lit, maxInstances = 24000, opaque = false } = {}) {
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
  const hasBlock = (x, y, z) => x >= 0 && x < schem.w && y >= 0 && y < schem.h && z >= 0 && z < schem.d && occupied.has(keyAt(x, y, z));
  visible = visible.filter(b => !(hasBlock(b.x+step,b.y,b.z) && hasBlock(b.x-step,b.y,b.z)
    && hasBlock(b.x,b.y+step,b.z) && hasBlock(b.x,b.y-step,b.z)
    && hasBlock(b.x,b.y,b.z+step) && hasBlock(b.x,b.y,b.z-step)));
  const groups = {};
  for (const b of visible) {
    let k = kindOf(b);
    if (lit && lit.has(`${b.x},${b.y},${b.z}`)) k = k.startsWith('lamp') ? 'lampOn' : k;
    (groups[k] ||= []).push(b);
  }
  const g = new THREE.Group();
  const m4 = new THREE.Matrix4();
  const aoColor = new THREE.Color();
  for (const [k, list] of Object.entries(groups)) {
    // At coarse LOD, give a circuit cell its full volume so a wire does not
    // collapse into a subpixel sliver against the light backing plate.
    let material = step > 1 ? lodMat(k) : mat(k);
    if (opaque) {
      material = material.clone();
      material.transparent = false; material.opacity = 1; material.depthWrite = true;
      material.roughness = 0.8; material.metalness = 0;
      // Keep lit faces distinct from shaded sides under the overview lights.
      material.color.set({ stone: '#a7b3c2', wool: '#d4dce5', rep: '#c4cfdb', glass: '#87b1c9' }[k] || '#ffffff');
      if (EMIT[k]) material.emissiveIntensity = k === 'torchOn' || k === 'lampOn' ? 0.55 : 0.15;
    }
    const mesh = new THREE.InstancedMesh(GEO[step > 1 ? 'box' : GEO_OF[k] || 'box'], material, list.length);
    list.forEach((b, i) => {
      const sx = Math.min(step, schem.w-b.x), sy = Math.min(step, schem.h-b.y), sz = Math.min(step, schem.d-b.z);
      m4.makeScale(sx, sy, sz); m4.setPosition(b.x+sx/2, b.y+sy/2, b.z+sz/2); mesh.setMatrixAt(i, m4);
      // Local occupancy approximates occlusion once, at build time.
      const covered = hasBlock(b.x,b.y+step,b.z);
      const sides = Number(hasBlock(b.x+step,b.y,b.z)) + Number(hasBlock(b.x-step,b.y,b.z))
        + Number(hasBlock(b.x,b.y,b.z+step)) + Number(hasBlock(b.x,b.y,b.z-step));
      const ao = 1 - (covered ? 0.22 : 0) - sides * 0.055;
      mesh.setColorAt(i, aoColor.setRGB(ao, ao, ao));
    });
    mesh.userData.kind = k;
    mesh.userData.opaque = opaque;
    mesh.castShadow = k !== 'glass' && k !== 'wire';
    mesh.receiveShadow = true;
    g.add(mesh);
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
  g.userData.minY = isFinite(minY) ? minY : 0;
  g.userData.maxY = maxY;
  addLampHalos(g, groups.lampOn || [], step);
  return g;
}

// One bounded draw call per lit module; no offscreen render targets or bloom.
function addLampHalos(group, lamps, step) {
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
    color: tone === 'building' ? 0xffe2a3 : 0xdff1fb, transparent: true, opacity: tone === 'building' ? 0.42 : 0.3, depthWrite: false,
  }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({
    color: tone === 'building' ? 0xe0a21b : 0xffffff, transparent: true, opacity: 0.9,
  }));
  fill.position.set(w / 2, h / 2, d / 2); edges.position.copy(fill.position);
  // light grid of "cells" on top so it reads as a block footprint
  const cells = new THREE.Group();
  const cg = new THREE.BoxGeometry(3, 3, 3);
  const cm = new THREE.MeshLambertMaterial({ color: tone === 'building' ? 0xf7cf73 : 0xbfe0f2, transparent: true, opacity: 0.55, depthWrite: false });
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
  const normal = Math.min(size[0]/dims.x, size[1]/dims.y, size[2]/dims.z);
  const turned = Math.min(size[0]/dims.z, size[1]/dims.y, size[2]/dims.x);
  model.rotation.y = turned > normal ? Math.PI / 2 : 0;
  const scale = Math.max(normal, turned);
  model.scale.setScalar(scale);
  const fitted = occupied.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(model.rotation.y));
  const fitSize = fitted.getSize(new THREE.Vector3());
  model.position.set((size[0]-fitSize.x*scale)/2-fitted.min.x*scale, -fitted.min.y*scale, (size[2]-fitSize.z*scale)/2-fitted.min.z*scale);
  return scale;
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
  const dir = new THREE.Vector3(1, 0.95, 1).normalize();
  c.x += offset[0] * half; c.z += offset[1] * half;
  cam.position.copy(c).addScaledVector(dir, 2000);
  cam.lookAt(c);
  cam.updateProjectionMatrix();
  if (controls) { controls.target.copy(c); controls.update(); }
}

export function addLights(scene, night = false, shadowBox = null) {
  scene.add(new THREE.HemisphereLight(night ? 0xaec4ff : 0xf2f7ff, night ? 0x141a28 : 0x5f6f80, night ? 1.05 : 0.95));
  const d = new THREE.DirectionalLight(night ? 0xdfe6ff : 0xfff6e8, night ? 1.85 : 2.3);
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
  } else d.position.set(-300, 900, 450);
  d.target = tgt;
  scene.add(d);
  const d2 = new THREE.DirectionalLight(0xbfd9ff, 0.6);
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
  const stage = {
    renderer, scene,
    setCamera(c) {
      cam = c;
      if (!bloom) return;
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, c));
      bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.45, 0.92);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    },
    setSize(w, h) {
      renderer.setSize(w, h, false);
      if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
    },
    render() { if (composer) composer.render(); else renderer.render(scene, cam); },
    // sky gradient painted into the scene so bloom keeps working
    setSky(top, bottom) {
      const c = document.createElement('canvas'); c.width = 2; c.height = 256;
      const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, top); gr.addColorStop(1, bottom); g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
    },
  };
  return stage;
}

export function project(v, cam, el) {
  const p = v.clone().project(cam);
  return { x: (p.x + 1) / 2 * el.clientWidth, y: (1 - p.y) / 2 * el.clientHeight, behind: p.z > 1 };
}

export { THREE };
