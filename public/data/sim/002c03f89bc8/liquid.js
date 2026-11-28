// Surface water that behaves like a liquid. Rivers and lakes are fixed sources at their own level. Everywhere else,
// water is a depth per 2 m cell that runs downhill toward lower surface (ground plus water), seeps up from a ground-water
// table that is highest beside open water and falls away with distance, and is topped up by rain. A shell crater or a
// trench dug close to a river therefore fills until it matches the river; one dug far from any water stays dry.
// Only cells that are wet or might become wet are simulated, and the number is capped, so the cost stays small.
export const GS = 2, MAX_ACTIVE = 7000;

export function createLiquid({ L, W, hAt, WATER }) {
  const GW = Math.ceil(L / GS) + 1, GH = Math.ceil(W / GS) + 1, N = GW * GH;
  const g = new Float32Array(N), w = new Float32Array(N), table = new Float32Array(N), src = new Uint8Array(N), sentQ = new Uint8Array(N);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const i = x + y * GW; g[i] = hAt(x * GS, y * GS); src[i] = g[i] < WATER ? 1 : 0; }
  // Distance (in cells) to the nearest open water, by breadth-first search; the table falls away from it.
  const dist = new Uint16Array(N).fill(65535), q = []; for (let i = 0; i < N; i++) if (src[i]) { dist[i] = 0; q.push(i); }
  for (let h = 0; h < q.length; h++) { const c = q[h], x = c % GW, d = dist[c] + 1; if (d > 40) continue; for (const n of [x > 0 ? c - 1 : -1, x < GW - 1 ? c + 1 : -1, c >= GW ? c - GW : -1, c + GW < N ? c + GW : -1]) if (n >= 0 && dist[n] > d) { dist[n] = d; q.push(n); } }
  for (let i = 0; i < N; i++) table[i] = dist[i] > 40 ? -99 : WATER + 0.34 - 0.0175 * dist[i] * GS;
  const active = new Set(), out = new Map(); let rainRate = 0;
  const idx = (x, y) => Math.max(0, Math.min(GW - 1, Math.round(x / GS))) + Math.max(0, Math.min(GH - 1, Math.round(y / GS))) * GW;
  const level = (i) => (src[i] ? WATER : g[i] + w[i]);
  // The ground changed (a crater, a trench, a cave-in): re-read it and wake whatever could now hold water.
  const touch = (x0, y0, x1, y1) => {
    const ix0 = Math.max(0, Math.floor(x0 / GS) - 1), ix1 = Math.min(GW - 1, Math.ceil(x1 / GS) + 1), iy0 = Math.max(0, Math.floor(y0 / GS) - 1), iy1 = Math.min(GH - 1, Math.ceil(y1 / GS) + 1);
    for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) { const i = x + y * GW; if (src[i]) continue; g[i] = hAt(x * GS, y * GS); if ((g[i] < table[i] + 0.05 || w[i] > 0) && active.size < MAX_ACTIVE) active.add(i); }
  };
  const depthAt = (x, y) => w[idx(x, y)];
  const tableAt = (x, y) => table[idx(x, y)];
  const step = (dt, rain = 0) => {
    const list = [...active], flowK = 0.22;
    for (const i of list) {
      if (src[i]) { active.delete(i); continue; }
      const x = i % GW, lv = g[i] + w[i];
      if (table[i] > lv) w[i] += Math.min(table[i] - lv, 0.012 * dt * 5); // seepage from the water table
      if (rain > 0) w[i] += rain * 0.0006 * dt * 5;
      if (w[i] <= 0) { if (!(g[i] < table[i] + 0.05)) active.delete(i); continue; }
      const here = g[i] + w[i];
      for (const n of [x > 0 ? i - 1 : -1, x < GW - 1 ? i + 1 : -1, i >= GW ? i - GW : -1, i + GW < N ? i + GW : -1]) {
        if (n < 0) continue; const dl = here - level(n); if (dl <= 0.004) continue;
        const f = Math.min(w[i] * 0.25, dl * flowK); if (f <= 0) continue; w[i] -= f; if (!src[n]) { w[n] += f; if (active.size < MAX_ACTIVE) active.add(n); }
      }
      if (rain <= 0 && table[i] < g[i]) w[i] = Math.max(0, w[i] - 0.0004 * dt * 5); // evaporation, away from the table
      if (w[i] > 3) w[i] = 3;
    }
    // Pools that have drained completely go quiet; mark depth changes for the viewer.
    for (const i of list) { const qd = w[i] < 0.05 ? 0 : Math.min(250, Math.round(w[i] * 20)); if (qd !== sentQ[i]) out.set(i, qd); if (w[i] < 0.0005 && !(g[i] < table[i] + 0.05)) active.delete(i); }
  };
  // Changed cells since the last call, as [cell, depthIn5cm, ...].
  const takeDelta = (cap = 3000) => { const a = []; for (const [i, qd] of out) { a.push(i, qd); sentQ[i] = qd; out.delete(i); if (a.length >= cap * 2) break; } return a; };
  // Take water out of a stretch of ground (bailing a trench).
  const drain = (x0, y0, x1, y1, amount) => { let taken = 0; for (let y = Math.max(0, Math.floor(y0 / GS)); y <= Math.min(GH - 1, Math.ceil(y1 / GS)); y++) for (let x = Math.max(0, Math.floor(x0 / GS)); x <= Math.min(GW - 1, Math.ceil(x1 / GS)); x++) { const i = x + y * GW; if (src[i] || w[i] <= 0) continue; const d = Math.min(w[i], amount); w[i] -= d; taken += d; active.add(i); } return taken; };
  return { GW, GH, GS, w, g, table, src, touch, step, depthAt, tableAt, takeDelta, drain, idx, get active() { return active.size; }, level, setRain: (r) => { rainRate = r; }, get rain() { return rainRate; } };
}
