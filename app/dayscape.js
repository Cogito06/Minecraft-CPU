// The day world around the machine: a wide block plain fading into warm haze,
// terraced hills further out, small trees and huts near the chip for scale,
// flat block clouds overhead and soft beacon beams. Cheap by design: one shader
// plane for the ground and a handful of instanced meshes.
import * as THREE from '../vendor/three.module.js';
import { buildScenery } from './scenery.js';

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const HAZE = new THREE.Color(0xf1ebe2);

export function makeDayBackdrop(scene, box, { groundY, narrow = false, still = false, beams = [], scale = 1, horizon = true, block = 0 } = {}) {
  const c = box.getCenter(new THREE.Vector3());
  const S = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const far = new THREE.Group(), near = new THREE.Group();
  scene.add(far, near);
  const time = { value: 0 };
  const instanced = (geo, mat, list, colorOf) => {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length), m4 = new THREE.Matrix4(), col = new THREE.Color();
    list.forEach((q, i) => { m4.makeScale(q.w, q.h, q.d); m4.setPosition(q.x, q.y, q.z); mesh.setMatrixAt(i, m4); if (colorOf) mesh.setColorAt(i, colorOf(q, col)); });
    mesh.frustumCulled = false; return mesh;
  };
  const cube = new THREE.BoxGeometry(1, 1, 1);
  { // top faces lit, sides in two shades, bottoms dark: reads as blocks under flat shading
    const col = [], nor = cube.attributes.normal;
    for (let i = 0; i < nor.count; i++) { const y = nor.getY(i), x = nor.getX(i), v = y > 0.5 ? 1 : y < -0.5 ? 0.5 : x < -0.5 ? 0.86 : 0.72; col.push(v, v, v); }
    cube.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }

  // 1. the plain: block-sized fields of grass, meadow and bare earth, a faint
  // grid near the chip, all melting into the haze towards the horizon
  // one scenery block: the plain, the trees and the village all share this size
  const cell = block || S / 175 * scale, RB = S / cell / 2;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(S * 60, S * 60), new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Vector2(c.x, c.z) }, uCell: { value: cell }, uR: { value: RB }, uFade: { value: S * 16 }, uHaze: { value: HAZE } },
    depthWrite: true, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vW; uniform float uCell, uFade, uR; uniform vec2 uC; uniform vec3 uHaze;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 p = (vW.xz - uC) / uCell, g = floor(p);
        vec2 fw = fwidth(p); float px = 1.0 / max(max(fw.x, fw.y), 1e-4); // screen pixels per block
        // mostly grass in a few close shades; meadow and bare earth only in small, scattered fields
        float field = vn(g / 7.0) * 0.7 + vn(g / 2.5 + 7.0) * 0.3;
        vec3 grass = vec3(0.50, 0.62, 0.33), grass2 = vec3(0.44, 0.57, 0.30), meadow = vec3(0.62, 0.64, 0.38), earth = vec3(0.60, 0.51, 0.38);
        vec3 col = field < 0.3 ? grass2 : field < 0.66 ? grass : field < 0.74 ? meadow : field < 0.8 ? grass : earth;
        // small patches of sand, gravel and bare stone, a few blocks each
        float pt = vn(g / 4.0 + 61.0);
        if (pt > 0.9) col = h(g + 3.0) > 0.5 ? vec3(0.55, 0.54, 0.52) : vec3(0.46, 0.45, 0.44); // gravel
        else if (pt < 0.05) col = vec3(0.86, 0.80, 0.60); // sand
        else if (vn(g / 5.0 - 17.0) > 0.94) col = vec3(0.56, 0.56, 0.56); // stone
        col *= 0.92 + h(g) * 0.12;
        // slow swells of lighter and darker grass, a few hundred blocks across
        col *= 0.94 + 0.12 * vn(g / 38.0 + 3.0);
        // a dirt path, three blocks wide, from the chip's near side out through the village
        float w = floor(3.0 * sin(g.y / 9.0) + 1.5 * sin(g.y / 3.7));
        if (g.y > uR + 3.0 && g.y < uR * 2.8 && abs(g.x - floor(uR * 0.72) - w) <= 1.0) col = vec3(0.66, 0.57, 0.40) * (0.92 + h(g + 5.0) * 0.12);
        // two small ponds with a ring of sand
        for (int i = 0; i < 2; i++) {
          vec2 P = (i == 0 ? vec2(0.54, 1.92) : vec2(1.92, 0.42)) * uR; float R = (i == 0 ? 0.15 : 0.13) * uR;
          float dd = length(g + 0.5 - P);
          if (dd < R + 1.2) col = vec3(0.80, 0.74, 0.55) * (0.95 + h(g) * 0.08);
          if (dd < R) col = vec3(0.30, 0.52, 0.66) * (0.94 + h(g + 9.0) * 0.08 + 0.06 * step(0.8, h(g * 8.0 + floor(fract(p) * 8.0))));
        }
        // close up: an 8x8 grain inside every block, like a block texture, and a dark seam between blocks
        vec2 f = fract(p), sub = floor(f * 8.0);
        float near = smoothstep(3.0, 10.0, px);
        col *= 1.0 + (h(g * 8.0 + sub) - 0.5) * 0.34 * near;
        vec2 sub2 = floor(f * 16.0); col *= 1.0 + (h(g * 16.0 + sub2 + 7.0) - 0.5) * 0.16 * smoothstep(12.0, 24.0, px);
        // flowers: a few blocks carry a tiny bloom in the middle, only seen close up
        float fl = h(g + 31.7);
        if (fl > 0.982 && col.g > col.r && all(greaterThanEqual(sub, vec2(3.0))) && all(lessThanEqual(sub, vec2(4.0))))
          col = mix(col, fl > 0.991 ? vec3(0.86, 0.30, 0.25) : vec3(0.95, 0.82, 0.30), near);
        float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
        col *= 1.0 - 0.14 * (1.0 - smoothstep(0.0, 1.3 / px, e)) * smoothstep(3.0, 9.0, px);
        // far away: the fields melt into broad, even colour, then into the haze
        col = mix(col, vec3(0.50, 0.60, 0.35), 0.6 * (1.0 - smoothstep(1.0, 3.0, px)));
        float d = length(vW.xz - uC);
        float haze = smoothstep(uFade * 0.04, uFade, d);
        // colours above are picked as sRGB; the frame is composed in linear light
        gl_FragColor = vec4(mix(pow(col, vec3(2.2)), uHaze, pow(haze, 0.7)), 1.0);
      }`,
  }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(c.x, groundY, c.z);
  far.add(ground);

  // 2. terraced hills further out, stepped, green on top and stone underneath
  const hillMat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: true });
  // big masses far out, so they read as a range on the horizon and not as clutter
  const hills = [], hc = S / (narrow ? 6 : 8), R0 = S * 3.2, R1 = S * 10;
  for (let i = -Math.ceil(R1 / hc); i <= R1 / hc; i++) for (let j = -Math.ceil(R1 / hc); j <= R1 / hc; j++) {
    const x = i * hc, z = j * hc, r = Math.hypot(x, z);
    if (r < R0 || r > R1) continue;
    const n = noise(i / 9 + 3, j / 9) * 0.75 + noise(i / 3, j / 3 + 9) * 0.25;
    const lift = Math.min(1, (r - R0) / (S * 2.5));
    const H = Math.floor(Math.max(0, n - 0.5) * 30 * lift) * hc * 0.28;
    if (H <= 0) continue;
    hills.push({ x: c.x + x, z: c.z + z, y: groundY + H / 2, w: hc, d: hc, h: H, n, r });
  }
  const hillMesh = instanced(cube, hillMat, hills, (q, col) => { const f = Math.min(1, (q.r - R0) / (R1 - R0)); return col.setRGB(0.40 + q.n * 0.08 - f * 0.06, 0.50 + q.n * 0.06 - f * 0.02, 0.50 + f * 0.22); });
  if (new URLSearchParams(location.search).has("hills")) far.add(hillMesh); // the painted ranges in the sky read better than 3D terraces

  // 2b. the horizon: three bands of stepped block hills and mesas, each paler
  // and cooler the further it is, so the distance reads in layers and stays bright
  if (horizon) {
    const bands = [
      { R: S * 4.5, h: S * 0.13, w: S / 16, mix: 0.2, tint: [0.45, 0.62, 0.38] },
      { R: S * 8, h: S * 0.22, w: S / 11, mix: 0.3, tint: [0.56, 0.71, 0.74] },
      { R: S * 13, h: S * 0.4, w: S / 8, mix: 0.4, tint: [0.70, 0.80, 0.92] },
    ];
    const haze = HAZE.clone().convertLinearToSRGB();
    const list = [];
    bands.forEach((b, k) => {
      const n = Math.round(Math.PI * 2 * b.R / b.w);
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2;
        // a low rolling ridge with a few taller summits standing out of it, in whole steps
        const ridge = noise(Math.cos(a) * 4 + k * 13, Math.sin(a) * 4 + k * 7);
        const peak = Math.pow(noise(Math.cos(a) * 9 + k * 5 + 50, Math.sin(a) * 9 - k * 3), 3.2) * 2.2;
        const v = 0.12 + 0.35 * ridge + peak + noise(i / 2 + k * 40, k) * 0.08;
        const steps = Math.max(1, Math.round(v * 8));
        const H = steps / 8 * b.h;
        const r = b.R + (noise(i / 4, k * 3 + 1) - 0.5) * b.w * 3;
        list.push({ x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r, y: groundY + H / 2, w: b.w * 1.05, d: b.w * 1.05, h: H, k, b });
        // a lower shoulder in front of each peak, so the edges come out stepped
        if (steps > 3) list.push({ x: c.x + Math.cos(a) * (r - b.w), z: c.z + Math.sin(a) * (r - b.w), y: groundY + H * 0.3, w: b.w * 1.05, d: b.w * 1.05, h: H * 0.6, k, b });
      }
    });
    // flat colour per block, lit top, and the foot of every hill dissolving into the ground haze
    const mat = new THREE.ShaderMaterial({
      uniforms: { uHaze: { value: HAZE } }, fog: false,
      vertexShader: `attribute vec3 color; varying vec3 vC; varying float vY;
        void main(){ vC = instanceColor * color; vY = position.y + 0.5;
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.);
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform vec3 uHaze; varying vec3 vC; varying float vY;
        void main(){ gl_FragColor = vec4(mix(uHaze, vC, 0.85 + 0.15 * smoothstep(0.0, 0.5, vY)), 1.0); }`,
    });
    const mesh = instanced(cube, mat, list, (q, col) => {
      const t = q.b.tint; col.setRGB(t[0], t[1], t[2]).lerp(haze, q.b.mix);
      return col.convertSRGBToLinear();
    });
    mesh.renderOrder = -1;
    far.add(mesh);
  }

  // 3. block scenery: groves of oak and birch, a small village by the path with a wheat field,
  // raised grass terraces, tall grass, flowers and stones; all on the same block grid as the plain
  {
    const ponds = [[0.54, 1.92, 0.15], [1.92, 0.42, 0.13]].map(([x, z, r]) => [x * RB, z * RB, r * RB]);
    const isFree = (x, z) => {
      if (Math.abs(x + 0.5) < RB + 7 && Math.abs(z + 0.5) < RB + 7) return false; // the chip and a clear margin round it
      const w = Math.floor(3 * Math.sin(z / 9) + 1.5 * Math.sin(z / 3.7));
      if (z > RB + 2 && z < RB * 2.8 + 1 && Math.abs(x - Math.floor(RB * 0.72) - w) <= 2) return false; // the path
      for (const [px, pz, r] of ponds) if (Math.hypot(x + 0.5 - px, z + 0.5 - pz) < r + 1.5) return false;
      return true;
    };
    const nearTrees = horizon ? [[RB * 2.1, RB * 1.5], [RB * 2.2, RB * 1.62], [RB * 1.45, RB * 2.25], [RB * 2.6, RB * 1.9]].map(([x, z]) => [Math.round(x), Math.round(z)]) : null;
    buildScenery(far, { c, groundY, b: cell, S, narrow, near: nearTrees, horizon, isFree, pathX: (z) => Math.floor(RB * 0.72) + Math.floor(3 * Math.sin(z / 9) + 1.5 * Math.sin(z / 3.7)) });
    // sugar cane round the ponds: thin green columns two or three blocks tall
    const cane = [];
    for (const [px, pz, r] of ponds) for (let a = 0; a < Math.PI * 2; a += 0.5) if (noise(px + a * 3, pz) > 0.45) {
      const x = c.x + (px + Math.cos(a) * (r + 0.6)) * cell, z = c.z + (pz + Math.sin(a) * (r + 0.6)) * cell, h = (2 + Math.round(noise(a, px) * 1)) * cell;
      cane.push({ x, z, y: groundY + h / 2, w: cell * 0.45, d: cell * 0.45, h });
    }
    if (cane.length) far.add(instanced(cube, new THREE.MeshLambertMaterial({ color: 0x8cc85e, vertexColors: true, fog: true }), cane));
  }

  // 4. flat block clouds high up, drifting slowly
  const clouds = [], cc = S / 10;
  for (let i = -40; i <= 40; i++) for (let j = -40; j <= 40; j++) {
    const v = noise(i / 5 + 20, j / 5) * 0.75 + noise(i / 1.8, j / 1.8 + 30) * 0.25;
    if (v < 0.62) continue;
    clouds.push({ x: i * cc, z: j * cc, y: 0, w: cc, d: cc, h: cc * 0.3 });
  }
  const cloudMesh = instanced(cube, new THREE.MeshBasicMaterial({ color: 0xfffbf3, vertexColors: true, transparent: true, opacity: 0.85, fog: true, depthWrite: false }), clouds);
  cloudMesh.position.set(c.x, groundY + S * 1.9, c.z);
  far.add(cloudMesh);

  // 5. beacon beams: a pale core in a wide soft glow, fading upwards
  for (const { x, y, z, color } of narrow ? [] : beams) {
    const H = S * 0.5;
    for (const [w, a] of [[S / 260, 0.55], [S / 90, 0.12], [S / 40, 0.05]]) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: time, uCol: { value: new THREE.Color(color) }, uA: { value: a }, uH: { value: H }, uSeed: { value: x * 0.01 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        vertexShader: 'varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: `varying float vY; uniform vec3 uCol; uniform float uA, uH, uTime, uSeed;
          void main(){ float t = clamp(vY / uH, 0., 1.); float breathe = 0.88 + 0.12 * sin(uTime * 0.0011 + uSeed);
            gl_FragColor = vec4(uCol * uA * breathe * pow(1.0 - t, 2.0) * (0.4 + 0.6 * smoothstep(0.0, 0.03, t)), 1.0); }`,
      });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w, H, w).translate(0, H / 2, 0), m);
      beam.position.set(x, y, z); beam.renderOrder = 3; beam.frustumCulled = false;
      near.add(beam);
    }
  }

  return {
    far, near, clouds: cloudMesh,
    update(now) {
      if (still) return;
      time.value = now;
      cloudMesh.position.x = c.x + now * S * 0.0000015;
    },
  };
}
