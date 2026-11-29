import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// One drive step for every ground vehicle in the war: route on the truck grid, steer, slide along cover,
// and — above all — unstick itself. A vehicle that has made no ground reverses out of the wedge and takes a
// fresh route; only after several failed attempts does it report 'hopeless', and its caller decides what the
// cargo does then (troops dismount, goods turn back, and so on). This replaced four near-identical movement
// loops, of which only the troop trucks' had any stuck handling at all — supply trucks could sit on a boulder
// for the rest of the war.
// o: { gx, gy, route, near, clamp, DT, L, W, tick, t, speed, blend, margin, arriveD, probe, speedK }
export const driveStep = (v, o) => {
  const { gx, gy, route, near, clamp, DT, L, W, tick, t } = o, id = v.id | 0, speed = o.speed * (o.speedK ? o.speedK(v) : 1);
  const d = DM.hypot(gx - v.x, gy - v.y);
  if (d < (o.arriveD ?? 6)) { v.vx = v.vy = 0; return 'arrived'; }
  if (t < (v.reverseUntil || 0)) {
    // Reversing out of the wedge: back along the hull, ignoring the route for a moment.
    const bx = -DM.sin(v.yaw || 0), by = -DM.cos(v.yaw || 0);
    v.vx += (bx * speed * 0.5 - v.vx) * 0.12; v.vy += (by * speed * 0.5 - v.vy) * 0.12;
  } else {
    if (!v.way || tick % 6 === id % 6) v.way = route(v, gx, gy, true, v.way || (v.way = [0, 0]));
    const dx = v.way[0] - v.x, dy = v.way[1] - v.y, m = DM.hypot(dx, dy) || 1, sp = speed * (d < 10 ? 0.5 : 1);
    const blend = o.blend ?? 0.07;
    v.vx += (dx / m * sp - v.vx) * blend; v.vy += (dy / m * sp - v.vy) * blend;
  }
  v.x = clamp(v.x + v.vx * DT, 1, L - 1); v.y = clamp(v.y + v.vy * DT, 1, W - 1);
  if (DM.hypot(v.vx, v.vy) > 1 && t >= (v.reverseUntil || 0)) v.yaw = DM.atan2(v.vx, v.vy);
  const margin = o.margin ?? 1.6;
  for (const p of near(v.x, v.y)) { const ox = v.x - p[0], oy = v.y - p[1], lx = p[2] + margin, ly = p[3] + margin; if (Math.abs(ox) < lx && Math.abs(oy) < ly) { if (lx - Math.abs(ox) < ly - Math.abs(oy)) { v.x = p[0] + Math.sign(ox || 1) * lx; v.vx *= 0.3; } else { v.y = p[1] + Math.sign(oy || 1) * ly; v.vy *= 0.3; } v.way = null; } }
  // Bookkeeping: am I actually getting anywhere?
  const probe = o.probe ?? 45;
  if (tick % probe === id % probe) {
    if (DM.hypot(v.x - (v._lx ?? 0), v.y - (v._ly ?? 0)) < 1.2 && t >= (v.reverseUntil || 0)) v.stuck = (v.stuck || 0) + 1; else if (t >= (v.reverseUntil || 0)) v.stuck = 0;
    v._lx = v.x; v._ly = v.y;
    if ((v.stuck || 0) >= 2 && (v.stuck || 0) < 6) { v.reverseUntil = t + 0.9; v.way = null; } // reverse and take a fresh line
    else if ((v.stuck || 0) >= 6) { v.stuck = 0; return 'hopeless'; } // nothing worked: the caller decides
  }
  return 'driving';
};
