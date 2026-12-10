import { makeIsland, islandUnit, chipBase } from './world.js';
import { DAY } from './theme.js';
import { makeDayBackdrop } from './dayscape.js';
import { motion, slateTexture, signalLight, beacons } from './night.js';
import { THREE, blockColor, loadSchem, buildModule, makeIsoCamera, frame, frameProjected, addLights, project, makeStage, flowWires } from './voxel.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import * as D from './data.js';
import { packSlots, boardLayout } from './layout.js';

const root = document.getElementById('rp');
const id = new URLSearchParams(location.search).get('id');
const data = await D.loadAll();
const M = data.machine;
const slot = M.slots.find((s) => s.id === id);
if (!slot) { root.innerHTML = '<p class="crumb"><a href="index.html">← 返回整机</a></p><h1>没有这个模块</h1>'; throw new Error('no slot'); }
const rep = data.reports[id];
const judge = data.judge[id];
const state = D.stateAt(data);
const ss = state.slots[id];
const night = () => true;
D.applyPageMetadata('part', slot.name);

let schem = null;
try { if (data.index.slots?.[id]?.model) schem = await loadSchem(`models/${id}.schem`); } catch { /* not built yet */ }

/* ---------- badge ---------- */
function badge() {
  if ((judge?.provisional || judge?.tier === 'PRECHECK') && judge.status === 'PASS') return '<span class="badge">实测通过</span>';
  if (judge?.status === 'PASS' && judge.tier === 'PASS') return '<span class="badge">完整测试已通过</span>';
  if (judge?.status === 'PASS') return `<span class="badge pre">预检通过${ss.status === 'integrated' ? ' · 已并入整机' : ''}</span>`;
  if (judge) return '<span class="badge pre">修改中</span>';
  return '<span class="badge pre">还没实测</span>';
}

/* ---------- binary column sum ---------- */
function sumHTML(s) {
  const r = s.op === '-' ? (s.a - s.b + 256) % 256 : (s.a + s.b) % 256;
  const bits = (n) => n.toString(2).padStart(8, '0').split('').join('');
  return `<div class="sum">
    <div class="row"><span class="op"></span><span>${bits(s.a)}</span><span class="dec">${s.a}</span></div>
    <div class="row"><span class="op">${s.op === '-' ? '−' : '+'}</span><span>${bits(s.b)}</span><span class="dec">${s.b}</span></div>
    <div class="row res"><span class="op"></span><span>${bits(r)}</span><span class="dec">${r}</span></div></div>`;
}

/* ---------- mini map of the machine ---------- */
function miniMap() {
  // the same packed board as the home page's floor plan, so both maps agree
  const slots = M.slots.map((s) => ({ ...s, at: [...s.at], size: [...s.size] }));
  if (!boardLayout(slots, [])) packSlots(slots, M.groups, DAY);
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const s of slots) { minX = Math.min(minX, s.at[0]); minZ = Math.min(minZ, s.at[1]); maxX = Math.max(maxX, s.at[0] + s.size[0]); maxZ = Math.max(maxZ, s.at[1] + s.size[2]); }
  const W = maxX - minX, H = maxZ - minZ;
  const cells = slots.map((s) => {
    const st = state.slots[s.id].status;
    const cls = s.id === id ? 'cur' : D.solid(st) ? 'built' : st === 'open' ? 'open' : '';
    return `<a class="${cls}" href="part.html?id=${encodeURIComponent(s.id)}" title="${D.esc(s.name)} · ${D.statusText(state.slots[s.id])}" style="left:${(s.at[0] - minX) / W * 100}%;top:${(s.at[1] - minZ) / H * 100}%;width:${s.size[0] / W * 100 - 1.2}%;height:${s.size[2] / H * 100 - 2}%">${D.esc(s.name)}</a>`;
  }).join('');
  return `<div class="mini" style="aspect-ratio:${W}/${H};width:min(100%, ${(460 * W / H).toFixed(0)}px)">${cells}</div>`;
}

/* ---------- tech details ---------- */
function tech() {
  if (!judge) return '';
  const rows = [
    ['测试', judge.status === 'PASS' ? ((judge.provisional || judge.tier === 'PRECHECK') ? '实测通过' : judge.tier === 'PASS' ? '完整测试通过' : '预检通过') : '没过'],
    ['用例数', `${judge.cases_run ?? '—'} / ${judge.cases_total ?? '—'}`],
    ['摆放', judge.placements != null ? `${Array.isArray(judge.placements) ? judge.placements.length : judge.placements} 种` : '—'],
    ...Object.entries(judge.max_latency_rt || {}).map(([p, v]) => [`输出 ${p} 最慢`, D.esc(D.latencyText(judge, v))]),
    [D.text('blockLabel'), judge.block_count ?? '—'],
    ['外框尺寸', (judge.size || slot.size).join(' × ')],
    ['测试时间', judge.ran_at ? D.fmtDate(Date.parse(judge.ran_at), true) : '—'],
    ['文件摘要', judge.artifact_sha256 ? `<code style="font-size:12px;word-break:break-all;white-space:normal">${D.esc(judge.artifact_sha256)}</code>` : '—'],
  ];
  const gateLabels = { profile_box: '尺寸检查', function: '功能', latency: '延迟', full_interface: '完整接口' };
  const gateStatus = { PASS: '通过', MEASURED: '已实测', PROVISIONAL: '待核定', BLOCKED: '等待验证', FAIL: '没过' };
  const gates = (judge.gates || []).map((g) => `<tr><td>${D.esc(gateLabels[g.name] || g.name)}</td><td><span class="tag ${g.status === 'FAIL' ? 'bad' : ['PASS', 'MEASURED'].includes(g.status) ? 'ok' : ''}">${D.esc(gateStatus[g.status] || g.status)}</span></td></tr>`).join('');
  const fail = judge.first_failure ? `<p style="font-size:14px">第一个出错的地方：${D.esc(judge.first_failure.message || judge.first_failure.code || '')}</p>` : '';
  return `<details class="tech"><summary>${D.esc(D.text('techSummary'))}</summary>
    ${fail}<div class="tblwrap"><table class="tbl"><tbody>${rows.map(([k, v]) => `<tr><td style="color:var(--card-mute)">${D.esc(k)}</td><td style="white-space:normal">${v}</td></tr>`).join('')}</tbody></table></div>
    ${gates ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>检查项</th><th></th></tr></thead><tbody>${gates}</tbody></table></div>` : ''}
    <p style="font-size:13px"><a href="data/judge/${encodeURIComponent(id)}.json">判分机原始结果</a>${schem ? ` · <a href="models/${encodeURIComponent(id)}.schem" download>${D.esc(D.text('downloadModel'))}</a>` : ''}</p></details>`;
}

/* ---------- page ---------- */
const by = rep ? `<span class="av ${rep.authors?.[0]?.agent ? 'agent' : ''}" style="background:hsl(${D.hue(rep.authors?.[0]?.name)} 55% 42%)">${D.initials(rep.authors?.[0]?.name)}</span>
  <span>${D.authorsLine(rep.authors)} · ${D.fmtDate(Date.parse(rep.date + 'T12:00:00'))}</span>${badge()}` : badge();

const P = (arr) => (arr || []).map((t) => `<p>${D.md(t)}</p>`).join('');
const heroHTML = schem || rep?.hero?.video ? `<div class="hero" id="hero">${rep?.hero?.video ? `<video src="${D.esc(rep.hero.video)}" autoplay muted loop playsinline></video>` : ''}
  ${rep?.hero?.demo && !rep?.hero?.video ? `<button class="demo" id="demo">▶ ${D.esc(rep.hero.demo.label)}</button>` : ''}
  ${!rep?.hero?.video ? '<span class="rotate-hint">拖动旋转</span>' : ''}</div>
  ${rep?.hero?.caption ? `<p class="cap">${D.esc(rep.hero.caption)}</p>` : ''}` : '';

if (!rep) {
  root.innerHTML = `<p class="crumb"><a href="index.html">${D.esc(D.text('breadcrumb'))}</a> · 模块</p>
    <h1>${D.esc(slot.name)}</h1><div class="byline">${by}</div>${heroHTML}
    <h2>职责</h2><p>${D.esc(slot.blurb || '')}</p>
    <p>${D.esc(D.text('noReport'))}</p>
    ${D.canClaim(data, id) ? `<p>${D.esc(D.text('unmeasuredDescription', { size: slot.measuredSize.join('×') }))}</p><p><a class="cta" href="${D.esc(D.claimURL(M))}">${D.esc(D.text('claimPart'))}</a></p>` : ''}
    <h2>${D.esc(D.text('positionHeading'))}</h2>${miniMap()}${tech()}
    <p class="foot"><a href="index.html">← 返回整机</a></p>`;
} else {
  root.innerHTML = `<p class="crumb"><a href="index.html">${D.esc(D.text('breadcrumb'))}</a> · 进展</p>
    <h1>${D.esc(rep.title)}</h1><div class="byline">${by}</div>
    ${heroHTML}
    <h2>职责</h2>${P(rep.what)}${rep.sum ? sumHTML(rep.sum) : ''}
    ${rep.how ? `<h2>实现方式</h2>${schem && rep.how.marks?.length ? `<div class="how" id="how"></div><ol class="marklist">${rep.how.marks.map((m, i) => `<li><span class="mark-n n" style="width:24px;height:24px;border-radius:50%;background:var(--teal);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:12px">${i + 1}</span>${D.esc(m.text)}</li>`).join('')}</ol>` : ''}${P(rep.how.text)}` : ''}
    ${rep.pitfalls?.length ? `<h2>问题与修正</h2><div class="pit">${P(rep.pitfalls)}</div>` : ''}
    <h2>${D.esc(D.text('positionHeading'))}</h2>${miniMap()}${rep.next ? `<p>${D.md(rep.next)}</p>` : ''}
    ${rep.thanks ? `<div class="thanks">${D.md(rep.thanks)}</div>` : ''}
    ${tech()}
    <p class="foot"><a href="index.html">← 返回整机</a></p>`;
}

/* ---------- 3D viewers ---------- */
function viewer(el, { lit, marks, bg } = {}) {
  const canvas = document.createElement('canvas');
  el.prepend(canvas);
  const stage = makeStage(canvas);
  const renderer = stage.renderer, scene = stage.scene;
  stage.setSky('#030711', '#172631');
  renderer.shadowMap.enabled = false;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  const cam = makeIsoCamera(1);
  stage.setCamera(cam);
  addLights(scene, true);
  // the part sits on its own small floating island, like the homepage
  const unit = islandUnit(schem.w + 8, schem.d + 8);
  if (DAY) {
    const chip = chipBase(scene, { x: -6, z: -6, w: schem.w + 12, d: schem.d + 12 }, { unit, block: 1, label: 'MC-CPU · ' + (slot?.id || '').toUpperCase(), sub: `${schem.w} × ${schem.d}` });
    // the same block plain as the homepage, without the far ranges or clouds (this camera has no perspective)
    const land = makeDayBackdrop(scene, new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(schem.w + 6, 1, schem.d + 6)), { groundY: chip.userData.bottom, narrow: true, still: true, horizon: false, block: 1 });
    land.clouds.visible = false;
  }
  else makeIsland(scene, [{ x: -4, z: -4, w: schem.w + 8, d: schem.d + 8 }], { unit, top: blockColor(data.machine.wire_block) || null });
  if (false) beacons(scene, [0.15,0.38,0.62,0.85].map(t => [schem.w*t,1,schem.d+1]), Math.max(1, Math.min(schem.w,schem.d)/35));
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.enableDamping = !motion.matches; controls.enablePan = false; controls.minZoom = 0.6; controls.maxZoom = 6;
  let g = null;
  const setModel = (litSet) => {
    if (g) scene.remove(g);
    g = buildModule(schem, { lit: litSet, displayPower: !litSet, block: slot.block, hull: 0.12 });
    g.position.y = -g.userData.minY;
    scene.add(g);
  };
  setModel(lit);
  const bb = new THREE.Box3().setFromObject(g);
  bb.expandByPoint(new THREE.Vector3(-4,-unit,-4));
  bb.expandByPoint(new THREE.Vector3(schem.w+4,0,schem.d+4));
  let svg = null, labels = [];
  if (marks?.length) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el.appendChild(svg);
    labels = marks.map((m, i) => { const d = document.createElement('div'); d.className = 'mark'; d.innerHTML = `<span class="n">${i + 1}</span><span>${D.esc(m.text)}</span>`; el.appendChild(d); return d; });
  }
  const resize = () => { const w = el.clientWidth, h = el.clientHeight; stage.setSize(w, h); if (marks?.length) frame(cam, controls, bb, w / h, w < 640 ? 0.7 : 1.05);
    else frameProjected(cam, controls, bb, w / h, [1,0.58,1], w < 640 ? 0.92 : 0.98); };
  addEventListener('resize', resize); resize();
  const v = new THREE.Vector3();
  const loop = (now = 0) => {
    signalLight(scene, now);
    controls.update();
    if (svg) {
      const w = el.clientWidth;
      let s = '';
      const pts = marks.map((m) => { v.set(m.at[0] + 0.5, m.at[1] + 0.5 - g.userData.minY, m.at[2] + 0.5); return project(v, cam, el); });
      // labels go to the nearer side; stack them so they do not collide
      const sides = { l: [], r: [] };
      pts.forEach((p, i) => sides[p.x < w / 2 ? 'l' : 'r'].push(i));
      for (const [side, idx] of Object.entries(sides)) {
        idx.sort((a, b) => pts[a].y - pts[b].y);
        let lastY = -99;
        for (const i of idx) {
          const p = pts[i];
          let y = Math.max(p.y, lastY + 34); lastY = y;
          const lx = side === 'l' ? 18 : w - 18;
          labels[i].className = 'mark' + (side === 'r' ? ' r' : '');
          labels[i].style.left = lx + 'px'; labels[i].style.top = y + 'px';
          const lw = labels[i].offsetWidth;
          const ex = side === 'l' ? lx + lw + 6 : lx - lw - 6;
          s += `<line x1="${ex}" y1="${y}" x2="${p.x}" y2="${p.y}"/><circle class="pt" cx="${p.x}" cy="${p.y}" r="4.5"/>`;
        }
      }
      svg.innerHTML = s;
    }
    flowWires(performance.now());
    stage.render();
    requestAnimationFrame(loop);
  };
  loop();
  return { setLit: (set) => setModel(set) };
}

if (schem && document.getElementById('hero') && !rep?.hero?.video) {
  const hv = viewer(document.getElementById('hero'));
  const btn = document.getElementById('demo');
  if (btn) {
    const on = new Set(rep.hero.demo.lit.map((p) => p.join(',')));
    let state = false;
    btn.addEventListener('click', () => {
      state = !state;
      hv.setLit(state ? on : undefined);
      btn.classList.toggle('on', state);
      btn.textContent = (state ? '✓ ' : '▶ ') + rep.hero.demo.label;
    });
  }
}
if (schem && document.getElementById('how')) viewer(document.getElementById('how'), { marks: rep.how.marks });
