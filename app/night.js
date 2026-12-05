// Night-world presentation shared by every viewer. All artwork is procedural.
import { THREE, addLampHalos } from './voxel.js';
import { tex } from './pixel.js';

export const motion = matchMedia('(prefers-reduced-motion: reduce)');
// One clean, cool family so the orange redstone stays the hero.
export const slotColors = [0x5d7487, 0x587d78, 0x6a7290, 0x547083, 0x726e8c, 0x5b807a, 0x627592, 0x5a7a88];

export function slateTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#252b35'; g.fillRect(0, 0, 16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    g.fillStyle = ['#252b35', '#303742', '#343b45', '#292f38'][(x * 17 + y * 7 + x * y) % 4];
    g.fillRect(x, y, 1, 1);
  }
  g.fillStyle = '#121923'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 8, 16, 1);
  g.fillRect(0, 0, 1, 8); g.fillRect(8, 8, 1, 8);
  g.fillStyle = '#47515b'; g.fillRect(1, 1, 14, 1); g.fillRect(1, 9, 6, 1); g.fillRect(9, 9, 6, 1);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function signalLight(scene, time) {
  const beat = motion.matches ? 1 : 0.92 + 0.08 * Math.cos(Math.floor(time / 200) * 1.7);
  scene.traverse(o => {
    if (o.userData.kind !== 'lampOn') return;
    o.material.userData.nightEmission ??= o.material.emissiveIntensity;
    o.material.emissiveIntensity = o.material.userData.nightEmission * beat;
  });
}

// Exhibition plinth indicators are separate from the unchanged schematic states.
export function beacons(scene, points, size = 2) {
  const texture = new THREE.CanvasTexture(tex.lamp(true));
  texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.NearestFilter;
  const material = new THREE.MeshStandardMaterial({ map: texture, emissiveMap: texture, emissive: 0xffcf7a, emissiveIntensity: 1.5, roughness: 0.7 });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size,size,size), material, points.length);
  const matrix = new THREE.Matrix4();
  points.forEach((p,i) => { matrix.makeTranslation(...p); mesh.setMatrixAt(i,matrix); });
  mesh.userData.kind = 'lampOn';
  const group = new THREE.Group(); group.add(mesh);
  addLampHalos(group, points.map(([x,y,z]) => ({ x:x-size/2, y:y-size/2, z:z-size/2 })), size);
  scene.add(group);
}
