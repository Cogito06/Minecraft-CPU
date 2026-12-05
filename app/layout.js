// Screen-space layout shared by camera framing and labels.
export const intersects = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;

export function clearFrame(width, height, obstacles, aspect) {
  const xs = [...new Set([12, width - 12, ...obstacles.flatMap(r => [Math.max(12, r.left - 12), Math.min(width - 12, r.right + 12)])])].sort((a,b) => a-b);
  const ys = [...new Set([12, height - 12, ...obstacles.flatMap(r => [Math.max(12, r.top - 12), Math.min(height - 12, r.bottom + 12)])])].sort((a,b) => a-b);
  let best = { left: 12, top: 12, right: width - 12, bottom: height - 12 }, score = 0;
  for (const left of xs) for (const right of xs) for (const top of ys) for (const bottom of ys) {
    if (right <= left || bottom <= top) continue;
    const r = { left, right, top, bottom };
    const fit = Math.min((right-left)/aspect, bottom-top);
    if (fit > score && !obstacles.some(o => intersects(r, o))) { best = r; score = fit; }
  }
  return best;
}

// Fit the projected convex silhouette in the space around the overlays. A
// diagonal board can extend below the heading and beside the goal cards at once.
export function silhouetteFrame(width, height, obstacles, points) {
  const sorted = points.map(p => ({ x: p.x-width/2, y: p.y-height/2 }))
    .sort((a,b) => a.x-b.x || a.y-b.y);
  const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half = list => {
    const out = [];
    for (const p of list) {
      while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
      out.push(p);
    }
    out.pop(); return out;
  };
  const hull = [...half(sorted), ...half([...sorted].reverse())];
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...hull.map((p,i) => {
    const q = hull[(i+1)%hull.length], n = Math.hypot(q.y-p.y, q.x-p.x);
    return { x: (q.y-p.y)/n, y: (p.x-q.x)/n };
  })];
  const ranges = axes.map(a => {
    const values = hull.map(p => p.x*a.x+p.y*a.y);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  const blocks = obstacles.map(r => axes.map(a => {
    const values = [r.left-14,r.right+14].flatMap(x => [r.top-14,r.bottom+14].map(y => x*a.x+y*a.y));
    return { min: Math.min(...values), max: Math.max(...values) };
  }));
  const find = zoom => {
    const left = 16-ranges[0].min*zoom, right = width-16-ranges[0].max*zoom;
    const top = 16-ranges[1].min*zoom, bottom = height-16-ranges[1].max*zoom;
    if (right < left || bottom < top) return null;
    const candidates = (lo,hi,ideal) => {
      const values = [Math.max(lo,Math.min(hi,ideal)),lo,hi];
      for (let v=lo+20; v<hi; v+=20) values.push(v);
      return values.sort((a,b) => Math.abs(a-ideal)-Math.abs(b-ideal));
    };
    for (const y of candidates(top,bottom,height*0.56)) for (const x of candidates(left,right,width*0.48)) {
      const overlaps = blocks.some(block => axes.every((a,i) => {
        const offset = x*a.x+y*a.y;
        return ranges[i].min*zoom+offset < block[i].max && ranges[i].max*zoom+offset > block[i].min;
      }));
      if (!overlaps) return { zoom, x, y };
    }
    return null;
  };
  let lo = 0, hi = Math.min((width-32)/(ranges[0].max-ranges[0].min), (height-32)/(ranges[1].max-ranges[1].min));
  let best = null;
  for (let i=0; i<13; i++) {
    const mid = (lo+hi)/2, fit = find(mid);
    if (fit) { lo=mid; best=fit; } else hi=mid;
  }
  if (best) return best;
  // Retain a conservative fallback for unusually small or fully covered stages.
  const free = clearFrame(width,height,obstacles,(ranges[0].max-ranges[0].min)/(ranges[1].max-ranges[1].min));
  const zoom = Math.max(0.001,Math.min((free.right-free.left)/(ranges[0].max-ranges[0].min),(free.bottom-free.top)/(ranges[1].max-ranges[1].min))*0.94);
  return { zoom, x: (free.left+free.right-(ranges[0].min+ranges[0].max)*zoom)/2, y: (free.top+free.bottom-(ranges[1].min+ranges[1].max)*zoom)/2 };
}

export function placeLabel(p, w, h, width, height, obstacles, distance) {
  // Reserve the hover scale too, so every painted pixel stays inside the frame.
  const pad = 10 + w * 0.03;
  const x = Math.min(width - w/2 - pad, Math.max(w/2 + pad, p.x));
  for (const dy of [0, -h-8, h+8, -2*(h+8), 2*(h+8)]) {
    const y = Math.max(h + 10, Math.min(height - 10, p.y + dy));
    if (Math.abs(y-p.y) > distance) continue;
    // Hover scales from the centre; reserve that painted footprint as well.
    const r = { left: x-w*0.53, right: x+w*0.53, top: y-h*1.03, bottom: y+h*0.03 };
    if (!obstacles.some(o => intersects(r, o, 7))) return { x, y, rect: r };
  }
  return null;
}
