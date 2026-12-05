// 16×16 pixel-art textures in the spirit of the game, drawn from scratch here
// (the game's own texture files can't be redistributed).
const N = 16;

function rng(seed) { let s = seed * 9301 + 49297; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
function canvas() { const c = document.createElement('canvas'); c.width = c.height = N; return c; }
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

// noisy fill from a palette, with soft clumps so it reads like stone, not static
function noise(g, pal, seed, weights) {
  const r = rng(seed);
  const grid = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let i = Math.floor(r() * pal.length);
    if (weights) { const t = r(); let acc = 0; i = 0; for (; i < weights.length; i++) { acc += weights[i]; if (t < acc) break; } i = Math.min(i, pal.length - 1); }
    if (x > 0 && r() < 0.35) i = grid[y * N + x - 1];
    else if (y > 0 && r() < 0.3) i = grid[(y - 1) * N + x];
    grid[y * N + x] = i;
    g.fillStyle = pal[i]; g.fillRect(x, y, 1, 1);
  }
}
function frame(g, light, dark) {
  g.fillStyle = light; g.fillRect(0, 0, N, 1); g.fillRect(0, 0, 1, N);
  g.fillStyle = dark; g.fillRect(0, N - 1, N, 1); g.fillRect(N - 1, 0, 1, N);
}

const T = {};
export const tex = {
  grass() { if (T.grass) return T.grass; const c = canvas(), g = c.getContext('2d'); noise(g, ['#5f9e34','#6dad3c','#518a2b','#7cba45'], 71); return (T.grass = c); },
  dirt() { if (T.dirt) return T.dirt; const c = canvas(), g = c.getContext('2d'); noise(g, ['#7d5232','#8f6140','#6a4428','#9c6c45'], 73); return (T.dirt = c); },
  grassSide() { if (T.grassSide) return T.grassSide; const c = canvas(), g = c.getContext('2d'); g.drawImage(this.dirt(), 0, 0);
    const r = rng(79); for (let x = 0; x < N; x++) { const d = 3 + Math.floor(r() * 3); for (let y = 0; y < d; y++) { g.fillStyle = pick(r, ['#5f9e34','#6dad3c','#518a2b']); g.fillRect(x, y, 1, 1); } }
    return (T.grassSide = c); },
  stone() { if (T.stone) return T.stone; const c = canvas(), g = c.getContext('2d'); noise(g, ['#7d7d7d', '#747474', '#868686', '#6a6a6a', '#8f8f8f'], 3, [0.34, 0.24, 0.22, 0.1, 0.1]); return (T.stone = c); },
  smooth() { if (T.smooth) return T.smooth; const c = canvas(), g = c.getContext('2d'); noise(g, ['#9e9e9e', '#a6a6a6', '#979797'], 5, [0.6, 0.25, 0.15]); frame(g, '#b8b8b8', '#6e6e6e'); return (T.smooth = c); },
  wool() { if (T.wool) return T.wool; const c = canvas(), g = c.getContext('2d'); noise(g, ['#e9ecec', '#dfe3e3', '#f4f6f6', '#d4d8d8'], 7, [0.4, 0.3, 0.2, 0.1]);
    g.fillStyle = 'rgba(0,0,0,.06)'; for (let i = 0; i < N; i += 2) g.fillRect((i * 3) % N, i, 2, 1); return (T.wool = c); },
  glass() { if (T.glass) return T.glass; const c = canvas(), g = c.getContext('2d'); g.fillStyle = 'rgba(200,235,245,.12)'; g.fillRect(0, 0, N, N);
    g.fillStyle = 'rgba(190,210,214,.35)'; g.fillRect(0, 0, N, 1); g.fillRect(0, 0, 1, N); g.fillStyle = 'rgba(151,177,181,.25)'; g.fillRect(0, N - 1, N, 1); g.fillRect(N - 1, 0, 1, N);
    return (T.glass = c); },
  redstoneBlock() { if (T.rb) return T.rb; const c = canvas(), g = c.getContext('2d'); noise(g, ['#a8170a', '#c3240f', '#8e1006', '#e03a1d', '#721005'], 11, [0.32, 0.28, 0.18, 0.12, 0.1]);
    frame(g, '#e8522e', '#5c0c04'); g.fillStyle = '#ff7a52'; [[4, 4], [11, 6], [7, 10], [3, 12], [12, 12]].forEach(([x, y]) => g.fillRect(x, y, 1, 1)); return (T.rb = c); },
  lamp(on) { const k = on ? 'lampOn' : 'lampOff'; if (T[k]) return T[k]; const c = canvas(), g = c.getContext('2d');
    const P = on ? { f: '#9c6a2c', fd: '#6e4718', fill: ['#f6c95d', '#f9d978', '#efb843'], hot: '#fff4c9', grid: '#c98d2f' } : { f: '#5c3d22', fd: '#3e2914', fill: ['#7a4f2b', '#6c4424', '#86592f'], hot: '#9a6a3a', grid: '#4a3019' };
    noise(g, P.fill, on ? 13 : 17); g.fillStyle = P.grid;
    for (const p of [5, 10]) { g.fillRect(p, 1, 1, 14); g.fillRect(1, p, 14, 1); }
    g.fillStyle = P.hot; [[2, 2], [7, 7], [12, 12], [7, 2], [2, 12], [12, 7]].forEach(([x, y]) => g.fillRect(x, y, 2, 2));
    frame(g, P.f, P.fd); return (T[k] = c); },
  emerald() { if (T.em) return T.em; const c = canvas(), g = c.getContext('2d'); noise(g, ['#2fcf6c', '#22b85a', '#43e07f', '#1a9a48'], 19, [0.4, 0.3, 0.2, 0.1]); frame(g, '#8ff0b4', '#0f6b30');
    g.fillStyle = '#b9f7d0'; [[3, 3], [4, 3], [3, 4]].forEach(([x, y]) => g.fillRect(x, y, 1, 1)); return (T.em = c); },
  gold() { if (T.gold) return T.gold; const c = canvas(), g = c.getContext('2d'); noise(g, ['#f7d340', '#fbe462', '#e8b923', '#d09b12'], 23, [0.4, 0.25, 0.22, 0.13]); frame(g, '#fff6a0', '#9a6c06');
    g.fillStyle = '#fffbe0'; [[3, 3], [4, 3], [3, 4]].forEach(([x, y]) => g.fillRect(x, y, 1, 1)); return (T.gold = c); },
  // a straight run of redstone dust across a stone tile, east–west
  dustTile(powered) { const k = 'dt' + powered; if (T[k]) return T[k]; const c = canvas(), g = c.getContext('2d');
    g.drawImage(tex.stone(), 0, 0);
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 0, N, N);
    dust(g, powered, 'line', 29); return (T[k] = c); },
  dust(powered) { const k = 'd' + powered; if (T[k]) return T[k]; const c = canvas(), g = c.getContext('2d'); dust(g, powered, 'cross', 31); return (T[k] = c); },
  repeater() { if (T.rep) return T.rep; const c = canvas(), g = c.getContext('2d'); g.drawImage(tex.smooth(), 0, 0);
    g.fillStyle = '#5a0f08'; g.fillRect(7, 2, 2, 12); g.fillStyle = '#c8643a'; g.fillRect(7, 3, 2, 10);
    for (const y of [3, 10]) { g.fillStyle = '#4a3220'; g.fillRect(6, y, 4, 3); g.fillStyle = '#f5874f'; g.fillRect(7, y, 2, 2); }
    return (T.rep = c); },
  torch(lit = true) { const k = 'torch' + lit; if (T[k]) return T[k]; const c = canvas(), g = c.getContext('2d');
    g.fillStyle = '#9a6c3e'; g.fillRect(7, 6, 2, 10); g.fillStyle = '#c99a5e'; g.fillRect(7, 6, 1, 10);
    g.fillStyle = lit ? '#ff2a10' : '#5c0d06'; g.fillRect(6, 4, 4, 4); g.fillStyle = lit ? '#ffcf7a' : '#8a2a1a'; g.fillRect(7, 5, 2, 2);
    if (lit) { g.fillStyle = 'rgba(255,80,40,.5)'; [[5, 3], [10, 4], [6, 2], [9, 8]].forEach(([x, y]) => g.fillRect(x, y, 1, 1)); }
    return (T[k] = c); },
};

function dust(g, powered, shape, seed) {
  const r = rng(seed);
  const pal = powered ? ['#f0864e', '#d86a3a', '#f8a06a', '#c45a32'] : ['#8a7f7c', '#7a706e', '#968a85', '#6c6462'];
  const speck = powered ? '#ffd0a8' : '#8a6458';
  const put = (x, y) => { g.fillStyle = pick(r, pal); g.fillRect(x, y, 1, 1); };
  for (let x = 0; x < N; x++) for (let y = 6; y < 10; y++) if (y > 6 && y < 9 || r() < 0.7) put(x, y);
  if (shape === 'cross') for (let y = 0; y < N; y++) for (let x = 6; x < 10; x++) if (x > 6 && x < 9 || r() < 0.7) put(x, y);
  for (let i = 0; i < 6; i++) { g.fillStyle = speck; g.fillRect(Math.floor(r() * N), 6 + Math.floor(r() * 4), 1, 1); }
}

// inventory-style isometric block icon, drawn pixel-exact into a small canvas
export function isoIcon(top, left = top, right = left, size = 32) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  const s = size / 2, h = size / 4;
  const face = (img, a, b, cc, d, e, f, shade) => {
    g.save(); g.setTransform(a, b, cc, d, e, f); g.drawImage(img, 0, 0);
    if (shade) { g.fillStyle = `rgba(0,0,0,${shade})`; g.fillRect(0, 0, N, N); }
    g.restore();
  };
  const k = s / N;
  face(top, k, k / 2, -k, k / 2, s, 0, 0);                 // top
  face(left, k, k / 2, 0, k, 0, h, 0.22);          // left
  face(right, k, -k / 2, 0, k, s, h * 2, 0.4);     // right
  return c;
}

export const url = (c) => c.toDataURL('image/png');
