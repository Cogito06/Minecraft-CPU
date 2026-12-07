// Block materials, drawn from scratch (no game textures): every face is cut into
// one-block cells; each cell shows a 16×16 pixel pattern for its kind, a slight
// shade and hue of its own, and a thin seam. Seen from far away the pattern and
// seams fade to the cell's average colour, so nothing shimmers.
import * as THREE from '../vendor/three.module.js';

const N = 16;
function rng(seed) { let s = (seed * 9301 + 49297) % 233280 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

// Greyscale detail, 128 = no change. Each kind is its own little texture.
const DRAW = {
  concrete(v, r) { for (let i = 0; i < N * N; i++) v[i] = 128 + (r() - 0.5) * 16; },
  terracotta(v, r) {
    for (let y = 0; y < N; y++) { const band = (r() - 0.5) * 14 + (y % 5 === 0 ? -6 : 0); for (let x = 0; x < N; x++) v[y * N + x] = 128 + band + (r() - 0.5) * 12; }
    for (let k = 0; k < 7; k++) v[Math.floor(r() * N * N)] -= 18;
  },
  stone(v, r) {
    for (let i = 0; i < N * N; i++) v[i] = 128 + (r() - 0.5) * 18;
    for (let k = 0; k < 9; k++) { const cx = r() * N, cy = r() * N, rad = 1 + r() * 2.2, d = (r() - 0.5) * 50;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) v[y * N + x] += d; }
  },
  bricks(v, r) { // deepslate-style tiles: two rows of bricks, offset, dark mortar
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const row = y >> 3, xx = (x + (row ? 4 : 0)) % N, mortar = (y % 8 === 7) || (xx % 8 === 7);
      v[y * N + x] = mortar ? 70 + r() * 12 : 132 + (r() - 0.5) * 22 + ((xx >> 3) + row) % 2 * 8;
    }
  },
  blackstone(v, r) {
    for (let i = 0; i < N * N; i++) v[i] = 120 + (r() - 0.5) * 22;
    for (let k = 0; k < 14; k++) v[Math.floor(r() * N * N)] = 175 + r() * 30;
  },
  basalt(v, r) { // vertical grain
    const col = Array.from({ length: N }, () => (r() - 0.5) * 34);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) v[y * N + x] = 128 + col[x] + (r() - 0.5) * 10;
  },
  glass(v) { // clear pane with a frame and two short glints
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const edge = x === 0 || y === 0 || x === N - 1 || y === N - 1;
      v[y * N + x] = edge ? 190 : 128;
    }
    for (const [x, y] of [[3, 4], [4, 3], [5, 2], [10, 11], [11, 10]]) v[y * N + x] = 175;
  },
};
const PAT = {};
function pattern(kind) {
  if (PAT[kind]) return PAT[kind];
  const v = new Float32Array(N * N); DRAW[kind](v, rng(kind.length * 31 + kind.charCodeAt(0)));
  const d = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) { const g = Math.max(0, Math.min(255, Math.round(v[i]))); d.set([g, g, g, 255], i * 4); }
  const t = new THREE.DataTexture(d, N, N);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
  return (PAT[kind] = t);
}

// kind: concrete | terracotta | stone | bricks | blackstone | basalt | glass
// size: block edge in scene units. space: 'world' (boards, islands), 'local'
// (a module's own block grid, which may be stretched afterwards) or 'instance'
// (instanced blocks of a module, in its own block units).
// seam > 0 darkens the joints, < 0 lightens them (glass frames).
// patch: strength of the 2–4 block patches (visible from far away, like a big
// floor of concrete laid by hand). alt: another kind mixed into a few cells
// (altShare of them, altTone brightness). rim: [x0, z0, x1, z1] of a plate whose
// outermost ring of blocks is laid one shade darker (rimDark).
export function blockMaterial({ color = 0xffffff, kind = 'concrete', size = 1, space = 'world', jitter = 0.07, hue = 0.025, seam = 0.3, detail = 1,
  patch = 0, alt = null, altShare = 0.12, altTone = 0.86, rim = null, rimDark = 0.3, ...std } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.94, metalness: 0, ...std });
  const u = { uPat: { value: pattern(kind) }, uBlk: { value: size }, uJit: { value: jitter }, uHue: { value: hue }, uSeam: { value: seam }, uDet: { value: detail },
    uPatch: { value: patch }, uAlt: { value: pattern(alt || kind) }, uAltP: { value: alt ? altShare : 0 }, uAltT: { value: altTone },
    uRim: { value: new THREE.Vector4(...(rim || [0, 0, 0, 0])) }, uRimD: { value: rim ? rimDark : 0 } };
  m.userData.block = u;
  m.customProgramCacheKey = () => 'blk-' + space;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBlk;\nvarying vec3 vBlkN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 bp = vec4(transformed, 1.0); vec3 bn = objectNormal;
        ${space === 'instance' ? `#ifdef USE_INSTANCING
          bp = instanceMatrix * bp; bn = mat3(instanceMatrix) * bn;
        #endif` : ''}
        ${space === 'world' ? `#ifdef USE_INSTANCING
          bp = instanceMatrix * bp; bn = mat3(instanceMatrix) * bn;
        #endif
        bp = modelMatrix * bp; bn = mat3(modelMatrix) * bn;` : ''}
        vBlk = bp.xyz; vBlkN = bn;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBlk; varying vec3 vBlkN;
        uniform sampler2D uPat, uAlt; uniform float uBlk, uJit, uHue, uSeam, uDet, uPatch, uAltP, uAltT, uRimD; uniform vec4 uRim;
        float blkMul = 1.0;
        float bh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 an = abs(normalize(vBlkN));
          vec3 b = vBlk / uBlk;
          vec2 q = an.y > 0.5 ? b.xz : (an.x > 0.5 ? vec2(b.z, -b.y) : vec2(b.x, -b.y));
          vec3 cell = floor(b + 1e-3 - 0.5 * sign(vBlkN) * step(0.5, an));
          vec2 f = fract(q + 1e-4);
          vec2 fw = fwidth(q);
          float px = 1.0 / max(max(fw.x, fw.y), 1e-5); // screen pixels per block
          float h1 = bh(cell), h2 = bh(cell + 17.13), h3 = bh(cell + 41.7);
          // per block, plus a softer patch every 4 blocks so the grain survives at a distance
          float blot = bh(floor(cell / 4.0) + 3.7);
          float shade = 1.0 + (h1 - 0.5) * 2.0 * uJit * smoothstep(0.6, 2.5, px) + (blot - 0.5) * uJit * 0.6;
          // patches of 2–4 blocks with a visible step in shade and hue between them
          vec3 pc = floor((cell + floor(vec3(bh(floor(cell / 5.0)), bh(floor(cell / 5.0) + 2.1), 0.0) * 3.0)) / 4.0);
          float pa = bh(pc + 9.1), pb = bh(pc + 23.3);
          shade *= 1.0 + (pa - 0.62) * 2.0 * uPatch; // mostly darker: bright saturated colours clip when pushed up
          bool isAlt = h3 < uAltP && px > 0.8;
          float pat = (isAlt ? textureGrad(uAlt, f, dFdx(q), dFdy(q)).r : textureGrad(uPat, f, dFdx(q), dFdy(q)).r) * 2.0;
          pat = mix(1.0, pat, uDet * smoothstep(3.0, 14.0, px));
          if (isAlt) shade *= uAltT;
          // the plate's outer ring of blocks, one shade darker
          if (uRimD > 0.0 && an.y > 0.5) {
            vec2 c2 = cell.xz * uBlk + 0.5 * uBlk;
            float dEdge = min(min(c2.x - uRim.x, uRim.z - c2.x), min(c2.y - uRim.y, uRim.w - c2.y));
            if (dEdge < uBlk) shade *= 1.0 - uRimD;
          }
          float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
          float joint = (1.0 - smoothstep(0.0, 0.7 / 16.0 + 0.6 / px, e)) * smoothstep(2.2, 5.0, px);
          blkMul = shade * pat * (1.0 - uSeam * joint);
          diffuseColor.rgb *= blkMul;
          diffuseColor.rgb += vec3(1.0, 0.0, -1.0) * ((h2 - 0.5) * uHue + (pb - 0.5) * uPatch * 0.5) * diffuseColor.rgb;
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= blkMul;');
  };
  return m;
}
