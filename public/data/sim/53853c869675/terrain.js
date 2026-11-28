import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// Deformable ground. The base terrain is a coarse 4 m height grid; everything that happens to the ground during a
// battle (shell craters, trenches, scorched rims) lives in a 1 m overlay added on top. The simulation and the viewer
// both replay the same events through the same functions, so what you see is the ground soldiers actually fight on.
export const DS = 1; // overlay cell size in metres
export const MIN_DEFORM = -2.4, MAX_DEFORM = 1.1;

export const makeOverlay = (L, W) => {
  const w = Math.ceil(L / DS) + 2, h = Math.ceil(W / DS) + 2, cw = Math.ceil(w / 8) + 1, ch = Math.ceil(h / 8) + 1;
  return { w, h, cw, ch, d: new Float32Array(w * h), dirty: new Uint8Array(cw * ch), count: 0 };
};

// Height change at a point (bilinear), zero when the 8 m chunk was never touched.
export const overlayAt = (o, x, y) => {
  const fx = x / DS, fy = y / DS, ix = fx | 0, iy = fy | 0;
  if (ix < 0 || iy < 0 || ix >= o.w - 1 || iy >= o.h - 1 || !o.dirty[(ix >> 3) + (iy >> 3) * o.cw]) return 0;
  const kx = fx - ix, ky = fy - iy, i = ix + iy * o.w, d = o.d;
  return (d[i] + (d[i + 1] - d[i]) * kx) * (1 - ky) + (d[i + o.w] + (d[i + o.w + 1] - d[i + o.w]) * kx) * ky;
};

const touch = (o, x0, y0, x1, y1) => { for (let cy = Math.max(0, y0 >> 3); cy <= Math.min(o.ch - 1, y1 >> 3); cy++) for (let cx = Math.max(0, x0 >> 3); cx <= Math.min(o.cw - 1, x1 >> 3); cx++) o.dirty[cx + cy * o.cw] = 1; };

// A bowl with a raised, broken rim. Returns the cell box that changed, so a renderer can refresh just that part.
export const crater = (o, x, y, r, depth) => {
  const R = r * 1.55, x0 = Math.max(0, Math.floor((x - R) / DS)), x1 = Math.min(o.w - 1, Math.ceil((x + R) / DS)), y0 = Math.max(0, Math.floor((y - R) / DS)), y1 = Math.min(o.h - 1, Math.ceil((y + R) / DS));
  touch(o, x0, y0, x1, y1); o.count++;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const d = DM.hypot(cx * DS - x, cy * DS - y) / r; let dz = 0;
    if (d < 1) { const q = 1 - d * d; dz = -depth * q * q; } else if (d < 1.55) { const q = (d - 1) / 0.55; dz = depth * 0.34 * DM.sin(q * Math.PI) * (1 - q * 0.5); }
    if (dz) o.d[cx + cy * o.w] = Math.max(MIN_DEFORM, Math.min(MAX_DEFORM, o.d[cx + cy * o.w] + dz));
  }
  return [x0, y0, x1, y1];
};

// Loose soil slides until no slope is steeper than its angle of repose (rise per metre: about 0.8 dry, 0.45 wet).
// One pass moves half of the excess from each over-steep cell to its lower neighbour, so the earth is conserved and a
// fresh crater rim softens over a minute or two instead of standing forever. Same arguments, same result: the viewer
// replays it exactly.
export const slump = (o, x0m, y0m, x1m, y1m, repose = 0.8) => {
  const x0 = Math.max(1, Math.floor(x0m / DS)), x1 = Math.min(o.w - 2, Math.ceil(x1m / DS)), y0 = Math.max(1, Math.floor(y0m / DS)), y1 = Math.min(o.h - 2, Math.ceil(y1m / DS)), lim = repose * DS, d = o.d, w = o.w; let moved = 0;
  touch(o, x0 - 1, y0 - 1, x1 + 1, y1 + 1);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const i = cx + cy * w;
    for (const j of [i + 1, i + w]) { const diff = d[i] - d[j]; if (Math.abs(diff) <= lim) continue; const m = (Math.abs(diff) - lim) * 0.25 * Math.sign(diff); d[i] -= m; d[j] += m; moved += Math.abs(m); }
  }
  return { box: [x0 - 1, y0 - 1, x1 + 1, y1 + 1], moved };
};

// A trench: a groove of half-width hw from (x0,y0) to (x1,y1), with the spoil heaped along both edges.
export const trench = (o, x0, y0, x1, y1, hw, depth) => {
  const minx = Math.max(0, Math.floor((Math.min(x0, x1) - hw * 2) / DS)), maxx = Math.min(o.w - 1, Math.ceil((Math.max(x0, x1) + hw * 2) / DS)), miny = Math.max(0, Math.floor((Math.min(y0, y1) - hw * 2) / DS)), maxy = Math.min(o.h - 1, Math.ceil((Math.max(y0, y1) + hw * 2) / DS));
  touch(o, minx, miny, maxx, maxy); o.count++; const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1;
  for (let cy = miny; cy <= maxy; cy++) for (let cx = minx; cx <= maxx; cx++) {
    const q = Math.max(0, Math.min(1, ((cx * DS - x0) * dx + (cy * DS - y0) * dy) / len2)), d = DM.hypot(cx * DS - x0 - dx * q, cy * DS - y0 - dy * q) / hw; let dz = 0;
    if (d < 1) dz = -depth * (1 - d * d); else if (d < 2) dz = depth * 0.3 * DM.sin((d - 1) * Math.PI);
    if (dz) o.d[cx + cy * o.w] = Math.max(MIN_DEFORM, Math.min(MAX_DEFORM, o.d[cx + cy * o.w] + dz));
  }
  return [minx, miny, maxx, maxy];
};

// Flatten a footprint a little (used under finished buildings so they do not float over a crater).
export const level = (o, x, y, hx, hy) => {
  const x0 = Math.max(0, Math.floor((x - hx) / DS)), x1 = Math.min(o.w - 1, Math.ceil((x + hx) / DS)), y0 = Math.max(0, Math.floor((y - hy) / DS)), y1 = Math.min(o.h - 1, Math.ceil((y + hy) / DS));
  if (!o.count) return; touch(o, x0, y0, x1, y1);
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) o.d[cx + cy * o.w] *= 0.35;
};
