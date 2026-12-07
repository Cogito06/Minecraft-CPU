// The world around the machine, all drawn here: a sea of block clouds far
// below, a lit circuit city on the ground under that reaching to the horizon,
// beacon beams rising from a few parts, far-off islands, and two layers
// of near stars that drift against the painted sky. Cheap by design: one
// shader plane, two instanced cloud layers, a few boxes.
import * as THREE from '../vendor/three.module.js';
import { makeIsland } from './world.js';

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) { // smooth value noise
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function makeBackdrop(scene, box, { narrow = false, still = false, beams = [], islandScale = 1 } = {}) {
  const c = box.getCenter(new THREE.Vector3());
  const S = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const far = new THREE.Group(), near = new THREE.Group();
  scene.add(far, near);
  const time = { value: 0 };

  // 1. the ground: a circuit city at night, far below, fading to the horizon
  const groundY = -S * 4.2;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(S * 40, S * 40), new THREE.ShaderMaterial({
    uniforms: { uTime: time, uGain: { value: narrow ? 0.45 : 1 }, uC: { value: new THREE.Vector2(c.x, c.z) }, uCell: { value: S / 36 }, uFade: { value: S * 22 } },
    transparent: true, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vW; uniform float uTime, uCell, uFade, uGain; uniform vec2 uC;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float grid(vec2 p, float w){ vec2 f = abs(fract(p) - 0.5); vec2 fw = fwidth(p); vec2 l = 1.0 - smoothstep(0.5 - w - fw, 0.5 - w + fw, 0.5 - f);
        // when the lines get denser than the pixels, show their average instead of a sparkle
        return mix(max(l.x, l.y), 4.0 * w, smoothstep(0.06, 0.25, max(fw.x, fw.y))); }
      void main(){
        vec2 p = (vW.xz - uC) / uCell;
        vec2 g = floor(p);
        float r = h(g), r2 = h(g + 7.3);
        float d = length(vW.xz - uC);
        float fade = smoothstep(uFade, uFade * 0.08, d);
        // night lights seen from high up: one point of light per block in lit
        // districts, a pixel or two wide at any distance, and faint avenues
        float district = smoothstep(0.35, 0.75, h(floor(p / 7.0)) * 0.6 + h(floor(p / 3.0) + 5.1) * 0.4);
        vec2 o = vec2(h(g + 1.1), h(g + 2.3)) * 0.7 + 0.15;
        vec2 fw = max(fwidth(p), vec2(1e-4));
        float dpx = length((fract(p) - o) / fw);
        float light = exp(-dpx * dpx / 1.6) * step(0.4, r) * district * (0.75 + 0.25 * sin(uTime * 0.0009 + r * 30.0));
        float avenue = grid(p / 4.0, 0.02);
        vec3 amber = vec3(1.0, 0.62, 0.28), cyan = vec3(0.35, 0.82, 0.92);
        vec3 col = mix(amber, cyan, step(0.72, r2)) * light * 1.6 + cyan * avenue * 0.12 * (0.3 + district);
        // a dark ground that melts into the sky at the horizon, lit by its own circuits
        gl_FragColor = vec4(vec3(0.035, 0.04, 0.075) + col * 0.6 * uGain, fade);
      }`,
  }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(c.x, groundY, c.z);
  ground.renderOrder = -2;
  far.add(ground);

  // 2. a sea of block clouds between the machine and the ground: lumps of
  // stacked slabs, taller in the middle with stepped edges, tops lit by the
  // moon and sides in shade, with gaps down to the lit city
  const cloudY = -S * 1.7, cell = S / (narrow ? 10 : 14), span = S * 12, n = Math.round(span / cell);
  const cloudGeo = new THREE.BoxGeometry(1, 1, 1);
  { const col = [], nor = cloudGeo.attributes.normal;
    for (let i = 0; i < nor.count; i++) { const y = nor.getY(i), x = nor.getX(i), v = y > 0.5 ? 1 : y < -0.5 ? 0.34 : x > 0.5 ? 0.62 : 0.5; col.push(v, v, v); }
    cloudGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); }
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0x5f697c, vertexColors: true, fog: false });
  const cells = [], tier = cell * 0.42;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = noise(i / 8, j / 8) * 0.7 + noise(i / 2.6 + 40, j / 2.6) * 0.3;
    if (v > 0.47) cells.push([i, j, 1 + (v > 0.55) + (v > 0.63)]);
  }
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, cells.length);
  { const m4 = new THREE.Matrix4(), tone = new THREE.Color();
    cells.forEach(([i, j, t], k) => { const h = tier * t; m4.makeScale(cell, h, cell); m4.setPosition(i * cell + cell / 2, h / 2, j * cell + cell / 2); clouds.setMatrixAt(k, m4);
      clouds.setColorAt(k, tone.setScalar((0.84 + t * 0.05) * (0.95 + hash(i * 0.37, j * 0.61) * 0.08))); }); }
  clouds.frustumCulled = false;
  clouds.position.set(c.x - span / 2, cloudY, c.z - span / 2);
  far.add(clouds);

  // 3. far islands at different distances, each with a few lights, so the
  // machine has something to be measured against
  const islands = narrow ? [[-2.0, -0.45, -0.3, 0.16], [-3.0, -0.2, -1.6, 0.1]]
    : [[-2.0, -0.45, -0.3, 0.16], [-3.0, -0.2, -1.6, 0.1], [-1.4, -0.12, -3.4, 0.08], [2.4, -0.6, 0.4, 0.12]];
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffc27a, toneMapped: false });
  for (const [dx, dy, dz, k] of islands) {
    const w = S * k * islandScale, d = w * (0.7 + hash(dx, dz) * 0.5), unit = Math.max(3, w / 9);
    const g = makeIsland(far, [{ x: -w / 2, z: -d / 2, w, d }], { unit, top: '#5d6270', block: Math.max(2, unit / 2) });
    g.position.set(c.x + dx * S, dy * S, c.z + dz * S);
    for (let i = 0; i < 5; i++) {
      const tall = i === 0 ? 2.2 : 0.6 + hash(i, dz) * 0.8;
      const l = new THREE.Mesh(new THREE.BoxGeometry(unit * 0.5, unit * tall, unit * 0.5), lamp);
      l.position.set((hash(i, dx) - 0.5) * w * 0.7, unit * tall / 2, (hash(dz, i) - 0.5) * d * 0.7);
      g.add(l);
    }
  }

  // 4. beacon beams: a bright square core in a soft glow, fading out upwards
  // before they reach the top of the page, breathing a little
  const beamMats = [];
  // phones: no beams (they would cross the headline), dimmer ground
  for (const { x, y, z, color } of narrow ? [] : beams) {
    const H = S * 0.34;
    for (const [w, a] of [[S / 300, 0.6], [S / 110, 0.1], [S / 48, 0.035]]) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: time, uCol: { value: new THREE.Color(color) }, uA: { value: a }, uH: { value: H }, uSeed: { value: x * 0.01 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        vertexShader: 'varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: `varying float vY; uniform vec3 uCol; uniform float uA, uH, uTime, uSeed;
          void main(){ float t = clamp(vY / uH, 0., 1.); float breathe = 0.85 + 0.15 * sin(uTime * 0.0011 + uSeed);
            gl_FragColor = vec4(uCol * uA * breathe * pow(1.0 - t, 2.2) * (0.4 + 0.6 * smoothstep(0.0, 0.03, t)), 1.0); }`,
      });
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w, H, w).translate(0, H / 2, 0), m);
      beam.position.set(x, y, z); beam.renderOrder = 3; beam.frustumCulled = false;
      near.add(beam); beamMats.push(m);
    }
  }

  // 5. two layers of near stars that shift against the painted sky as the view drifts
  for (const [R, count, size, op] of [[S * 16, narrow ? 140 : 260, 1.6, 0.7], [S * 26, narrow ? 90 : 160, 2.4, 0.55]]) {
    const p = [];
    for (let i = 0; i < count; i++) {
      const u = hash(i, R) * Math.PI * 2, v = 0.12 + hash(R, i) * 0.85;
      p.push(c.x + R * Math.cos(u) * Math.cos(v), R * Math.sin(v) * 0.7, c.z + R * Math.sin(u) * Math.cos(v));
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    near.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xcfe0ff, size, sizeAttenuation: false, transparent: true, opacity: op, depthWrite: false, fog: false })));
  }

  return {
    far, near,
    update(now) {
      if (still) return;
      time.value = now;
      clouds.position.x = c.x - span / 2 + now * S * 0.0000012; // a few board widths an hour
    },
  };
}
