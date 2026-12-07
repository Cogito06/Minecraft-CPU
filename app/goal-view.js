import { makeIsland, islandUnit, chipBase } from './world.js';
import { DAY } from './theme.js';
import { makeDayBackdrop } from './dayscape.js';
import { THREE, blockColor, makeStage, makeIsoCamera, frameProjected, addLights, loadSchem, buildModule, buildGhost, fitModuleToBox, flowWires } from './voxel.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { motion, slateTexture, slotColors, signalLight, beacons } from './night.js';

// A small physical counterpart to the existing program replay, using the same schematics.
export function goalView(host, data, goal) {
  const canvas = document.createElement('canvas'); host.append(canvas);
  const stage = makeStage(canvas);
  stage.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  stage.renderer.shadowMap.enabled = false;
  stage.setSky();
  const camera = makeIsoCamera(1); stage.setCamera(camera);
  addLights(stage.scene, true);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !motion.matches; controls.enablePan = false;
  controls.minZoom = 0.7; controls.maxZoom = 4;
  const parts = goal.needs.map(id => data.machine.slots.find(s => s.id === id)).filter(Boolean);
  const cols = 5, spacing = 35, rows = Math.ceil(parts.length / cols);
  const w = cols * spacing, d = rows * spacing;
  if (DAY) {
    const chip = chipBase(stage.scene, { x: -6, z: -6, w: w + 12, d: d + 12 }, { unit: islandUnit(w + 6, d + 6), block: 1, label: 'MC-CPU · 8-BIT' });
    // the same block plain as the homepage, without the far ranges or clouds (this camera has no perspective)
    const land = makeDayBackdrop(stage.scene, new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(w + 6, 1, d + 6)), { groundY: chip.userData.bottom, narrow: true, still: true, horizon: false, block: 1 });
    land.clouds.visible = false;
  }
  else makeIsland(stage.scene, [{ x: -3, z: -3, w: w + 6, d: d + 6 }], { unit: islandUnit(w + 6, d + 6), top: blockColor(data.machine.wire_block) || null });
  if (false) beacons(stage.scene, Array.from({length:10},(_,i) => [8+i*17,1,d+1]),2);
  const roots = parts.map((part, i) => {
    const root = new THREE.Group(); root.position.set(i % cols * spacing + 2, 2, Math.floor(i / cols) * spacing + 2);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(32, 2, 32), new THREE.MeshStandardMaterial({ color: blockColor(part.block) ? new THREE.Color(blockColor(part.block)).lerp(new THREE.Color(0x1a1d24), 0.45) : slotColors[i % slotColors.length], roughness: 0.8 }));
    pad.position.set(16,-1,16); root.add(pad);
    const ghost = buildGhost([32,12,32]); root.add(ghost);
    stage.scene.add(root); return { root, ghost };
  });
  const bounds = new THREE.Box3(new THREE.Vector3(-2,-8,-2), new THREE.Vector3(w+2,23,d+2));
  const resize = () => { stage.setSize(host.clientWidth, host.clientHeight); frameProjected(camera, controls, bounds, host.clientWidth / host.clientHeight, host.clientWidth > 600 ? [1,0.27,1] : [1,0.8,1], 0.88); };
  resize(); new ResizeObserver(resize).observe(host);
  const loop = (now=0) => { controls.update(); signalLight(stage.scene,now); flowWires(now); stage.render(); requestAnimationFrame(loop); }; loop();
  (async () => {
    const fetched = parts.map(part => data.index.slots?.[part.id]?.model ? loadSchem(`models/${part.id}.schem`).catch(e => e) : null);
    for (const [i, part] of parts.entries()) {
      if (!fetched[i]) continue;
      try {
        const schem = await fetched[i];
        if (schem instanceof Error) throw schem;
        const model = buildModule(schem, { maxInstances: 1800, opaque: true, displayPower: true, block: part.block, hull: 0.16 });
        fitModuleToBox(model,[32,12,32]); roots[i].ghost.visible = false; roots[i].root.add(model);
      } catch (e) { console.warn(part.id, e); }
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  })();
}
