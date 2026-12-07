// Block scenery for the day world: oak and birch groves, a small village with a
// wheat field, raised grass terraces, tall grass, flowers and sugar cane.
// Every block is a real cube with a 16x16 texture painted here in code (no game
// art), drawn with one instanced mesh per block kind, so a few thousand blocks
// cost a handful of draw calls.
import * as THREE from '../vendor/three.module.js';

/* ---------- 16x16 textures, painted pixel by pixel ---------- */
let seed = 7;
const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
const hex = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
function tex(paint) {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d'), img = g.createImageData(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const [r, gg, b, a = 255] = paint(x, y);
    const i = (y * 16 + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = a;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}
// a base colour with per-pixel speckle, the way block textures are built
const speck = (base, amt, x, y) => { const [r, g, b] = hex(base), k = 1 + (rnd() - 0.5) * amt; return [r * k, g * k, b * k]; };
const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

const TEX = {};
function makeTextures() {
  if (TEX.grass) return TEX;
  seed = 7;
  TEX.grass = tex((x, y) => speck(0x7fae52, 0.34, x, y));
  TEX.dirt = tex((x, y) => { const s = speck(0x8a6142, 0.3, x, y); return rnd() < 0.08 ? mix3(s, [110, 110, 110], 0.4) : s; });
  // grass side: dirt with a ragged green lip
  const lip = Array.from({ length: 16 }, () => 3 + Math.floor(rnd() * 3));
  TEX.grassSide = tex((x, y) => y < lip[x] ? speck(0x78a64c, 0.3, x, y) : speck(0x8a6142, 0.3, x, y));
  TEX.stone = tex((x, y) => speck(0x8c8c8c, 0.28, x, y));
  TEX.gravel = tex((x, y) => speck(rnd() < 0.5 ? 0x8d8682 : 0x6f6966, 0.3, x, y));
  TEX.sand = tex((x, y) => speck(0xdccf9e, 0.14, x, y));
  // cobblestone: rounded grey stones with dark mortar between them
  const cob = [[1, 1, 6, 5], [8, 0, 14, 4], [0, 7, 4, 12], [5, 6, 11, 11], [12, 6, 15, 12], [1, 13, 7, 15], [9, 12, 14, 15]];
  TEX.cobble = tex((x, y) => { const inn = cob.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d); return inn ? speck(0x9a9a9a, 0.22, x, y) : speck(0x5a5a5a, 0.2, x, y); });
  // oak planks: four boards with seams and a few nail dots
  TEX.planks = tex((x, y) => { const seam = y % 4 === 3, edge = (y < 4 || (y >= 8 && y < 12)) ? x === 7 : x === 13; return seam || edge ? speck(0x6e5232, 0.15, x, y) : speck(0xb08a55, 0.12, x, y); });
  TEX.planksDark = tex((x, y) => { const seam = y % 4 === 3, edge = (y < 4 || (y >= 8 && y < 12)) ? x === 7 : x === 13; return seam || edge ? speck(0x3e2a17, 0.15, x, y) : speck(0x5c3d22, 0.12, x, y); });
  // oak log: vertical bark furrows; the end grain shows rings
  TEX.oakBark = tex((x, y) => speck(x % 4 === 1 || (x % 5 === 3 && y % 6 < 3) ? 0x4a3822 : 0x6b5033, 0.18, x, y));
  TEX.oakEnd = tex((x, y) => { const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)); return r > 6.5 ? speck(0x6b5033, 0.15, x, y) : speck(Math.floor(r) % 2 ? 0xb08a55 : 0x9c7744, 0.1, x, y); });
  // birch: white bark with short black marks
  const marks = Array.from({ length: 8 }, () => [Math.floor(rnd() * 16), Math.floor(rnd() * 16), 2 + Math.floor(rnd() * 4)]);
  TEX.birchBark = tex((x, y) => marks.some(([mx, my, w]) => y === my && x >= mx && x < mx + w) || (y + 1) % 16 === marks[0][1] && x < 3 ? speck(0x2f2a26, 0.2, x, y) : speck(0xe4e0d6, 0.08, x, y));
  // leaves: dense clumps of greens with darker gaps
  TEX.leaves = tex((x, y) => { const v = rnd(); return v < 0.18 ? speck(0x2f5a20, 0.2, x, y) : v < 0.55 ? speck(0x4f8a35, 0.2, x, y) : speck(0x64a043, 0.2, x, y); });
  TEX.birchLeaves = tex((x, y) => { const v = rnd(); return v < 0.18 ? speck(0x48682c, 0.2, x, y) : v < 0.55 ? speck(0x7aa24d, 0.2, x, y) : speck(0x92b862, 0.2, x, y); });
  // glass pane: a light frame round a pale sky reflection
  TEX.glass = tex((x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [214, 226, 230] : (x === y + 3 || x === y + 4) && x > 4 && x < 13 ? [240, 248, 250] : [170, 205, 222]);
  // door: two planks panels with a small window and a handle
  TEX.door = tex((x, y) => (y > 2 && y < 7 && x > 3 && x < 12) ? [150, 190, 205] : (x === 12 && y === 9) ? [60, 50, 40] : speck(x % 5 === 0 ? 0x6e5232 : 0x9d7a4b, 0.1, x, y));
  // wheat: yellow-green stalks in rows
  TEX.wheat = tex((x, y) => x % 3 === 0 ? speck(0x5e4a2a, 0.2, x, y) : speck((x + y) % 5 < 2 ? 0xc9b04e : 0xa9b24a, 0.18, x, y));
  TEX.farmland = tex((x, y) => speck(y % 4 === 0 ? 0x4e3622 : 0x6a4a2e, 0.22, x, y));
  TEX.water = tex((x, y) => speck((x + 2 * y) % 7 === 0 ? 0x6fa6d6 : 0x3f78c0, 0.1, x, y));
  return TEX;
}

/* ---------- block kinds: per-face textures ---------- */
function kinds() {
  const T = makeTextures();
  const lam = (map, extra = {}) => new THREE.MeshLambertMaterial({ map, fog: true, ...extra });
  const all = (m) => [m, m, m, m, m, m];
  const cols = (side, top, bottom = top) => [side, side, top, bottom, side, side];
  return {
    grass: cols(lam(T.grassSide), lam(T.grass), lam(T.dirt)),
    dirt: all(lam(T.dirt)), stone: all(lam(T.stone)), gravel: all(lam(T.gravel)), sand: all(lam(T.sand)),
    cobble: all(lam(T.cobble)), planks: all(lam(T.planks)), roof: all(lam(T.planksDark)),
    oak: cols(lam(T.oakBark), lam(T.oakEnd)), birch: cols(lam(T.birchBark), lam(T.oakEnd)),
    leaves: all(lam(T.leaves)), birchLeaves: all(lam(T.birchLeaves)),
    glass: all(lam(T.glass)), door: all(lam(T.door)),
    wheat: cols(lam(T.wheat), lam(T.wheat)), farmland: cols(lam(T.dirt), lam(T.farmland)),
    water: all(lam(T.water, { transparent: true, opacity: 0.9 })),
    torch: all(new THREE.MeshBasicMaterial({ color: 0xffd27a, fog: true })),
    cane: all(lam(null, { color: 0x86c25a })), tall: all(lam(null, { color: 0x6c9e3e })),
    red: all(lam(null, { color: 0xd8433a })), yellow: all(lam(null, { color: 0xf0cf3a })), blue: all(lam(null, { color: 0x6f8fe0 })),
  };
}

/* ---------- builders: everything in block units, then scaled by b ---------- */
// put(kind, x, y, z, [w, h, d], shade) — x/z in blocks from the world centre, y in blocks above the ground
export function buildScenery(scene, { c, groundY, b, S, narrow = false, near = null, horizon = true, isFree, pathX = null }) {
  const K = kinds(), lists = {};
  const put = (kind, x, y, z, size = [1, 1, 1], shade = 1) => (lists[kind] ||= []).push([x, y, z, size, shade]);
  let s = 31; const rand = () => ((s = s * 16807 % 2147483647) / 2147483647);
  const noise = (x, y) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v); };
  const smooth = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = noise(xi, yi), bb = noise(xi + 1, yi), cc = noise(xi, yi + 1), d = noise(xi + 1, yi + 1); return a + (bb - a) * u + (cc - a) * v + (a - bb - cc + d) * u * v; };
  const R = S / b / 2; // chip half-size in blocks
  const taken = new Set(), key = (x, z) => x + ',' + z;
  const free = (x, z, r = 0) => { for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (taken.has(key(x + i, z + j)) || !isFree(x + i, z + j)) return false; return true; };
  const claim = (x0, z0, x1, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) taken.add(key(x, z)); };

  // oak: a one-block trunk 4-6 tall, a 5x5 two-layer crown with ragged corners, then 3x3 and a plus on top
  const tree = (x, z, y0 = 0, birch = rand() < 0.3) => {
    const h = 4 + Math.floor(rand() * 3), log = birch ? 'birch' : 'oak', leaf = birch ? 'birchLeaves' : 'leaves';
    for (let y = 0; y < h; y++) put(log, x, y0 + y, z);
    for (const [ly, r] of [[h - 3, 2], [h - 2, 2], [h - 1, 1], [h, 1]]) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (i === 0 && j === 0 && ly < h) continue;
      const corner = Math.abs(i) === r && Math.abs(j) === r;
      if (corner && (ly === h || rand() < 0.55)) continue;
      put(leaf, x + i, y0 + ly, z + j, [1, 1, 1], 0.86 + rand() * 0.2);
    }
    claim(x - 2, z - 2, x + 2, z + 2);
  };
  // village house: cobble footing, plank walls with log corners, glass windows, a door, a stepped gable roof
  const house = (x, z, w, d, facing) => {
    const x1 = x + w - 1, z1 = z + d - 1;
    for (let i = x - 1; i <= x1 + 1; i++) for (let j = z - 1; j <= z1 + 1; j++) put('cobble', i, -0.5, j, [1, 1, 1], 0.9 + rand() * 0.15);
    for (let y = 0; y < 3; y++) for (let i = x; i <= x1; i++) for (let j = z; j <= z1; j++) {
      const ex = i === x || i === x1, ez = j === z || j === z1;
      if (!ex && !ez) continue;
      const cornerPost = ex && ez;
      const midX = i === Math.floor((x + x1) / 2), midZ = j === Math.floor((z + z1) / 2);
      const front = facing === 'z' ? (j === z1 && midX) : facing === 'xneg' ? (i === x && midZ) : (i === x1 && midZ);
      if (front && y < 2) { put('door', i, y, j); continue; }
      if (y === 1 && !cornerPost && ((ex && (j - z) % 2 === 1) || (ez && (i - x) % 2 === 1)) && !front) { put('glass', i, y, j); continue; }
      put(cornerPost ? 'oak' : 'planks', i, y, j, [1, 1, 1], 0.92 + rand() * 0.12);
    }
    // gable roof running along the long side, one block per step, overhanging by one
    const along = w >= d, span = along ? d : w;
    for (let k = 0; k <= Math.ceil(span / 2); k++) {
      for (let t = (along ? x : z) - 1; t <= (along ? x1 : z1) + 1; t++) {
        const a = (along ? z : x) - 1 + k, bb = (along ? z1 : x1) + 1 - k;
        for (const q of a === bb ? [a] : [a, bb]) put('roof', along ? t : q, 3 + k, along ? q : t, [1, 1, 1], 0.9 + rand() * 0.1);
      }
      // gable ends filled with planks
      if (k > 0) for (let q = (along ? z : x) - 1 + k; q <= (along ? z1 : x1) + 1 - k; q++) for (const t of along ? [x, x1] : [z, z1]) put('planks', along ? t : q, 2 + k, along ? q : t);
    }
    // a torch by the door
    if (facing === 'z') put('torch', Math.floor((x + x1) / 2) + 1, 1.6, z1 + 1, [0.25, 0.6, 0.25]);
    else if (facing === 'xneg') put('torch', x - 1, 1.6, Math.floor((z + z1) / 2) + 1, [0.25, 0.6, 0.25]);
    else put('torch', x1 + 1, 1.6, Math.floor((z + z1) / 2) + 1, [0.25, 0.6, 0.25]);
    claim(x - 2, z - 2, x1 + 2, z1 + 2);
  };
  // a wheat field: rows of wheat with a water channel through the middle, framed in logs
  const farm = (x, z, w, d) => {
    for (let i = x - 1; i <= x + w; i++) for (let j = z - 1; j <= z + d; j++) {
      const edge = i === x - 1 || i === x + w || j === z - 1 || j === z + d;
      if (edge) { put('oak', i, -0.5, j); continue; }
      if (j === z + Math.floor(d / 2)) { put('water', i, -0.6, j); continue; }
      put('farmland', i, -0.55, j);
      put('wheat', i, 0.2, j, [0.9, 0.75 + rand() * 0.2, 0.9], 0.85 + rand() * 0.25);
    }
    claim(x - 2, z - 2, x + w + 1, z + d + 1);
  };

  // the village: houses on both sides of the path, doors facing it, a wheat field behind them
  if (horizon && pathX) {
    const spots = [[R + 5, -1, 6, 5], [R + 7, 1, 5, 6], [R + 15, -1, 7, 5], [R + 18, 1, 5, 5], [R + 25, -1, 6, 5]];
    for (const [z, side, w, d] of spots) {
      const px = pathX(z), hx = side > 0 ? px + 4 : px - 3 - w;
      if (free(hx, z, 1) && free(hx + w - 1, z + d - 1, 1)) house(hx, z, w, d, side > 0 ? 'xneg' : 'x');
    }
    { const z = R + 27, px = pathX(z) + 5; if (free(px, z, 1) && free(px + 9, z + 7, 1)) farm(px, z, 9, 7); }
  }

  // groves: oaks and birches gather where a slow noise is high; scattered singles elsewhere
  const ring = horizon ? [R * 1.15, R * 5] : [R * 1.12, R * 3.2];
  const count = narrow ? 160 : 300;
  for (let t = 0, placed = 0; t < count * 6 && placed < count; t++) {
    const a = rand() * Math.PI * 2, r = ring[0] + Math.pow(rand(), 1.3) * (ring[1] - ring[0]);
    const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
    if (smooth(x / 26, z / 26) < 0.64 && rand() > 0.012) continue;
    if (!free(x, z, 2)) continue;
    tree(x, z); placed++;
  }
  // a few trees close to the viewer, on the near side, large enough to read their shape
  if (near) for (const [x, z] of near) if (free(x, z, 2)) tree(x, z, 0, false);

  // raised grass terraces: one or two blocks high, dirt showing on their sides
  for (let x = -Math.round(R * 4); x <= R * 4; x += 1) for (let z = -Math.round(R * 4); z <= R * 4; z += 1) {
    const r = Math.hypot(x, z); if (r < R * 1.2 || r > R * 2.6) continue;
    const v = smooth(x / 13 + 40, z / 13 - 7);
    if (v < (horizon ? 0.84 : 0.93) || !free(x, z, 0)) continue;
    const hgt = v > 0.9 ? 2 : 1;
    for (let y = 0; y < hgt; y++) put(y === hgt - 1 ? 'grass' : 'dirt', x, y - 0.5 + 0.5, z, [1, 1, 1], 0.92 + rand() * 0.12);
    taken.add(key(x, z));
  }
  // small things on the grass: tall grass, flowers, stones, sugar cane by the ponds
  for (let i = 0; i < (narrow ? 700 : 1600); i++) {
    const a = rand() * Math.PI * 2, r = R * 1.1 + rand() * R * 2.4, x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
    if (!free(x, z, 0)) continue;
    const k = rand();
    if (k < 0.6) put('tall', x + (rand() - 0.5) * 0.4, 0, z + (rand() - 0.5) * 0.4, [0.18, 0.5 + rand() * 0.4, 0.18]);
    else if (k < 0.75) put(['red', 'yellow', 'blue'][Math.floor(rand() * 3)], x, 0.2, z, [0.25, 0.25, 0.25]);
    else if (k < 0.85) { put('tall', x, 0, z, [0.12, 0.4, 0.12]); }
    else if (k < 0.88) put('stone', x, -0.3, z, [1, 1, 1], 0.9 + rand() * 0.2);
  }

  // build: one instanced mesh per kind, each block scaled from block units to scene units
  const group = new THREE.Group(), geo = new THREE.BoxGeometry(1, 1, 1), m4 = new THREE.Matrix4(), col = new THREE.Color();
  for (const [kind, list] of Object.entries(lists)) {
    const mesh = new THREE.InstancedMesh(geo, K[kind], list.length);
    list.forEach(([x, y, z, [w, h, d], shade], i) => {
      m4.makeScale(w * b, h * b, d * b); m4.setPosition(c.x + (x + 0.5) * b, groundY + (y + h / 2) * b, c.z + (z + 0.5) * b);
      mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.setScalar(shade));
    });
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
    group.add(mesh);
  }
  scene.add(group);
  return { group, taken };
}
