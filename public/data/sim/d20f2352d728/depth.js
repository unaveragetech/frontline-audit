// The depth layer. Everything here sits on top of the base battle and talks to it through a small context object:
//   * an economy: wood from trees, scrap from rubble and wrecks, supply caches, carried by workers to stockpiles;
//   * construction: pioneers turn those materials into defences (sandbags, bunkers, MG nests, towers, depots, aid
//     posts, wire, mine belts), which are real cover pieces that can be shot down, repaired and rebuilt;
//   * a living battlefield: craters and trenches, felled and burning trees, wildfire that follows the wind;
//   * soldiers that hear, fear, dodge, aid each other, loot ammunition, man guns and take initiative;
//   * a decision interface so a tiny language model (or any policy) can steer generals, squads and soldiers.
// Nothing here uses wall-clock time or Math.random: the same seed gives the same battle. Language-model advice
// arrives as timestamped directives, which are logged, so a battle with advice can be replayed exactly.
import { crater, trench, level, overlayAt, slump } from './terrain.js';
import { driveStep } from './vehicle.js';
import { colonyScores, instinctScores } from './brain.js';
import { createLiquid } from './liquid.js';
import { DAY } from './clock.js';
import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)

export const CAP = 12;
// Costs are materials paid when the site is placed; `work` is worker-seconds. Parts are [dx, dy, hx, hy, height, kind, hp]
// with +x pointing at the enemy for the side that builds them, so every structure faces the right way.
export const BUILDS = {
  sandbags: { name: 'Sandbag line', wood: 2, scrap: 1, work: 6, parts: [[0, 0, 0.5, 2.6, 1.25, 'sandbag', 260]] },
  barricade: { name: 'Barricade', wood: 5, scrap: 0, work: 5, parts: [[0, 0, 0.4, 2.3, 1.35, 'barricade', 190]] },
  rampart: { name: 'Stone rampart', wood: 0, scrap: 9, work: 9, parts: [[0, 0, 0.5, 3.2, 2.2, 'rampart', 480]] },
  bunker: { name: 'Bunker', wood: 6, scrap: 14, work: 20, parts: [[1.7, 0, 0.5, 3.2, 2.4, 'bunker', 560], [0.1, -2.9, 1.7, 0.45, 2.2, 'bunker', 420], [0.1, 2.9, 1.7, 0.45, 2.2, 'bunker', 420]] },
  mg_nest: { name: 'MG nest', wood: 4, scrap: 10, supply: 8, work: 12, parts: [[1, 0, 0.35, 1.5, 1.3, 'sandbag', 300], [0.1, -1.45, 0.95, 0.32, 1.3, 'sandbag', 260], [0.1, 1.45, 0.95, 0.32, 1.3, 'sandbag', 260]] },
  watchtower: { name: 'Watchtower', wood: 10, scrap: 5, work: 14, parts: [[0, 0, 1.1, 1.1, 6.5, 'watchtower', 320]] },
  depot: { name: 'Field depot', wood: 6, scrap: 6, work: 12, parts: [[0, 0, 2.2, 1.6, 2, 'depot', 380]] },
  cache: { name: 'Front-line cache', wood: 8, scrap: 7, work: 15, parts: [[0, 0, 1.9, 1.3, 1.8, 'cache', 320]] },
  aid_post: { name: 'Aid post', wood: 5, scrap: 7, work: 10, parts: [[0, 0, 2, 1.4, 1.8, 'aidpost', 280]] },
  wire: { name: 'Barbed wire', wood: 0, scrap: 4, work: 4, wire: true, parts: [[0, 0, 0.6, 4.5, 0, 'wire', 90]] },
  trench: { name: 'Trench', wood: 1, scrap: 0, work: 7, trench: true, parts: [[0, 0, 0.8, 3.4, 0, 'trench', 1]] },
  tunnel: { name: 'Tunnel', wood: 8, scrap: 4, work: 26, tunnel: true, parts: [[0, 0, 1.4, 1.4, 0, 'portal', 1]] },
  module: { name: 'Blockhouse room', wood: 2, scrap: 8, alt: { wood: 6, scrap: 2 }, work: 11, dynamic: true, parts: [] }, // masonry, or timber when scrap is short // walls, posts and floors laid out on a grid by the modular planner
  minefield: { name: 'Mine belt', wood: 0, scrap: 8, work: 5, mines: 5, parts: [[0, 0, 0.5, 4, 0, 'mines', 1]] },
};
export const BUILD_KEYS = Object.keys(BUILDS);
export const SQUAD_ACTS = ['advance', 'hold', 'flank_left', 'flank_right', 'fortify', 'fall_back', 'support', 'ambush', 'assault', 'gather'];
export const SOLDIER_ACTS = ['charge', 'take_cover', 'retreat', 'suppress', 'aid', 'hold', 'flank', 'scavenge', 'follow'];
export const GENERAL_POSTURES = ['advance', 'hold', 'assault', 'counterattack'];
// What gets left behind when a piece is destroyed: [material, amount].
const SALVAGE = { building: ['scrap', 14], wall: ['scrap', 10], container: ['scrap', 22], pillar: ['scrap', 8], crate: ['wood', 5], barricade: ['wood', 3], rampart: ['scrap', 8], bunker: ['scrap', 10], depot: ['wood', 6], cache: ['wood', 5], aidpost: ['wood', 4], watchtower: ['wood', 8], factory: ['scrap', 12], hq: ['scrap', 0] };
const FLAMMABLE = { tree: 1, hedge: 1, crate: 0.8, barricade: 1, depot: 0.6, cache: 0.5, aidpost: 0.8, watchtower: 0.7, factory: 0.35, building: 0.12 };
const NOISE = { pistol: 24, rifle: 40, smg: 26, shotgun: 38, lmg: 56, marksman: 50, rocket: 70, flamer: 14, mortar: 60, gl: 56, sniper: 66, carbine: 30 };

export function installDepth(c) {
  const { laneOf, route, fire: fireGun, blast: blastAt, order, L, W, WATER, soldiers, teams, trucks, objectives, hqs, cover, lanes, LANES, laneW, mines, burns, nades, shells, wounded, hAt, near, around, lineClear, inCover, say, ignite, launch, linkPiece, dress, hitPiece, markSolid, solid, solidT, BUFFER, TRUCK_BUF, WEAPONS, POSE, A, fieldMaps, cellOf, finishedMines, piecesIn, overlay, SN, KN, DT } = c;
  const now = () => c.t(), tickNo = () => c.tick(), rng = c.makeRng(`${c.seed}:depth`), dist = (ax, ay, bx, by) => DM.hypot(ax - bx, ay - by), clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const corpses = [], directiveLog = [], script = [], ev = [], nodes = [], sites = [], structs = [], wires = [], carved = [], aiLog = [], reqs = new Map(), pendingSites = [];
  let nextCorpse = 0, nextNode = 0, nextSite = 0, nextStruct = 0, nextReq = 1, llmOn = false, featured = new Set(), burningTrees = 0, windAng = rng.next() * 6.283;
  const dirOf = (side) => (side ? -1 : 1);
  const alive = (u) => u && !u.down;
  const isBuilder = (u) => u.role === 'pioneer' || u.role === 'engineer';
  const centroid = (S) => { let x = 0, y = 0, n = 0; for (const u of S.members) if (!u.down) { x += u.x; y += u.y; n++; } return n ? [x / n, y / n, n] : null; };
  for (const T of teams) { T.wood = 70; T.scrap = 45; T.built = 0; T.lost = []; T.hint = null; T.llmNextGen = 14 + T.side * 3; T.gathered = { wood: 0, scrap: 0, supply: 0 }; T.fort = 0; T.needBuild = 0; T.planAt = 8; }

  // Liquid water: fills craters and trenches dug near open water, and runs downhill.
  const liq = createLiquid({ L, W, hAt, WATER }), flares = [];
  // ---- Terrain. Craters and trenches are deformation events: the viewer replays exactly the same ones.
  const fresh = []; // craters whose rims are still settling
  const deform = (type, a, b, d2, e2, f2, g2 = 0.7) => { if (type === 'slump') { slump(overlay, a, b, d2, e2, f2); liq.touch(a, b, d2, e2); ev.push(['deform', now(), 'slump', a, b, d2, e2, f2]); return; } if (type === 'crater') { crater(overlay, a, b, d2, e2); fresh.push({ x: a, y: b, r: d2, t: now() }); if (fresh.length > 40) fresh.shift(); } else trench(overlay, a, b, d2, e2, f2, g2); if (type === 'crater') liq.touch(a - d2 * 1.6, b - d2 * 1.6, a + d2 * 1.6, b + d2 * 1.6); else liq.touch(Math.min(a, d2) - f2 * 2, Math.min(b, e2) - f2 * 2, Math.max(a, d2) + f2 * 2, Math.max(b, e2) + f2 * 2);
    carved.push([now(), type, a, b, d2, e2, f2]); ev.push(['deform', now(), type, a, b, d2, e2, f2, g2]); };
  const inCrater = (x, y) => overlay.count > 0 && overlayAt(overlay, x, y) < -0.32 && liq.depthAt(x, y) < 0.25;
  const onBlast = (x, y, z, power, radius, side) => {
    if (power >= 55 && hAt(x, y) > WATER + 0.25 && carved.length < 1500) { const hole = radius * (power >= 80 ? 0.78 : 0.62); if (!carved.some((q) => q[1] === 'crater' && dist(q[2], q[3], x, y) < hole * 0.5 && now() - q[0] < 3)) deform('crater', x, y, hole, clamp(power / 105, 0.35, 1.05)); }
    tunnelHit(x, y, power); tankHit(x, y, z, power, radius, side); convoyHit(x, y, power, radius); c.hooks?.blast?.(x, y, power, radius, side); for (const s of structs) if (s.alive && s.type === 'trench' && Math.abs(s.x - x) < radius + 3 && Math.abs(s.y - y) < s.hy + radius + 2) s.integrity = Math.max(0, s.integrity - power / 450);
    noise(x, y, 30 + radius * 8, side, 'blast'); mark(1 - side, 'danger', x, y, power / 60); mark(side, 'danger', x, y, power / 200);
    around(x, y, radius * 3 + 8, (q) => { const d = dist(q.x, q.y, x, y); if (q.down || d > radius * 3 + 8) return; q.fear = Math.min(1, (q.fear || 0) + (q.side === side ? 0.03 : 0.09) * (1.3 - courage(q)) * Math.max(0.25, 1 - d / (radius * 3 + 8))); });
    if (power >= 70) for (const o of piecesIn(x - radius - 6, y - radius - 6, x + radius + 6, y + radius + 6)) if (o[5] === 'tree' && o[6] > 0 && dist(o[0], o[1], x, y) < radius + 5) o.shaken = now();
    // Incendiary rounds and flame-soaked cover: explosions near dry growth can start a fire.
    if (power >= 85) for (const o of piecesIn(x - radius, y - radius, x + radius, y + radius)) if ((o[5] === 'tree' || o[5] === 'hedge') && o[6] > 0 && rng.next() < 0.1) igniteTree(o, side);
  };

  // ---- Sound. A shot or a blast alerts enemies nearby; they react to where it came from.
  const noise = (x, y, R, side, kind) => around(x, y, R, (q) => { if (q.side === side || q.down) return; const d = dist(q.x, q.y, x, y); if (d > R * (0.6 + q.anticipation / 250)) return; const h = q.heard; if (!h || now() - h.t > 0.6 || d < h.d) q.heard = { x, y, t: now(), d, kind }; });
  const onShot = (s, W0) => { if (s.noShotNoise) return; c.hooks?.shot?.(s.x, s.y); const t = now(); s.shotAt = t; if (t - (s.lastNoise || -9) > 0.5) { s.lastNoise = t; const w = s.w; noise(s.x, s.y, NOISE[Object.keys(WEAPONS).find((k) => WEAPONS[k] === w)] || 30, s.side, 'shot'); } void W0; };
  const courage = (u) => clamp((u.composure - 25) / 75 + u.merit * 0.012 + (u.rank >= 1 ? 0.1 : 0) - (u.wounded ? 0.2 : 0), 0.05, 1);
  const onHurt = (u, n) => { mark(u.side, 'danger', u.x, u.y, n / 80); u.fear = Math.min(1, (u.fear || 0) + Math.min(0.4, n / 100) * (1.4 - courage(u))); };
  const onDeath = (u, by) => {
    { const C = teams[u.side].col; C.deaths[behOf(u)]++; C.recentDeaths++; mark(u.side, 'death', u.x, u.y, 1); mark(u.side, 'danger', u.x, u.y, 1.2); if (by && by.side !== undefined && by.side !== u.side && teams[by.side]) teams[by.side].col.kills[behOf(by)]++; }
    around(u.x, u.y, 14, (q) => { if (q.side !== u.side || q.down || q === u) return; const d = dist(q.x, q.y, u.x, u.y); q.fear = Math.min(1, (q.fear || 0) + 0.14 * (1.25 - courage(q)) * (1 - d / 16)); });
    if (u.carry) { addNode(u.carry.kind === 'wood' ? 'wood' : u.carry.kind === 'supply' ? 'cache' : 'scrap', u.x, u.y, u.carry.n); u.carry = null; }
    u.job = null; u.manning = null;
  };

  // ---- Fire. Trees, hedges and wooden works burn, and fire spreads downwind.
  const igniteTree = (o, side) => { if (o.burning || burningTrees > 36) return; const t = now(); o.burning = t; burningTrees++; ev.push(['ignite', t, o[7]]); burns.push({ x: o[0], y: o[1], side: -1, by: null, r: 2.6, until: t + 9, tree: o }); c.finishedBurns.push([t, Math.round(o[0] * 10) / 10, Math.round(o[1] * 10) / 10, t + 8]); void side; };
  const stepFire = () => {
    if (tickNo() % 60 === 0) windAng += (rng.next() - 0.5) * 0.35;
    if (tickNo() % 30) return;
    for (const b of burns) if (liq.depthAt(b.x, b.y) > 0.1) b.until = Math.min(b.until, now());
    for (const b of burns) {
      if (!b.tree) { for (const o of piecesIn(b.x - 2.4, b.y - 2.4, b.x + 2.4, b.y + 2.4)) { const f = FLAMMABLE[o[5]]; if (f && o[6] > 0 && dist(o[0], o[1], b.x, b.y) < 3) { o[6] -= 9 * f; if (o[6] <= 40 * f && !o.burning && (o[5] === 'tree' || o[5] === 'hedge')) igniteTree(o, -1); if (o[6] <= 0) { o[6] = 1; hitPiece(o, 2, o[0], o[1]); } } } continue; }
      const o = b.tree; if (o[6] <= 0) { burningTrees = Math.max(0, burningTrees - 1); continue; }
      o[6] -= 16; if (o[6] <= 0) { o[6] = 1; hitPiece(o, 2, o[0], o[1]); burningTrees = Math.max(0, burningTrees - 1); continue; }
      b.until = Math.max(b.until, now() + 1.5);
      // Embers carry downwind to a neighbour.
      if (rng.next() < 0.5) { const a = windAng + (rng.next() - 0.5) * 1.6, d = 2.5 + rng.next() * 4.5, tx = o[0] + DM.cos(a) * d, ty = o[1] + DM.sin(a) * d; for (const n of piecesIn(tx - 2.6, ty - 2.6, tx + 2.6, ty + 2.6)) if (FLAMMABLE[n[5]] >= 0.8 && n[6] > 0 && !n.burning && (n[5] === 'tree' || n[5] === 'hedge')) { igniteTree(n, -1); break; } }
    }
  };

  // ---- Economy. Nodes are piles of material on the ground: scrap, timber from felled trees, supply caches.
  const addNode = (kind, x, y, amount) => { if (amount < 1) return null; const m = nodes.find((q) => q.kind === kind && q.amount > 0 && dist(q.x, q.y, x, y) < 3); if (m) { m.amount += amount; m.max = Math.max(m.max, m.amount); return m; } const n = { id: nextNode++, kind, x, y, amount, max: amount }; nodes.push(n); ev.push(['node', now(), n.id, kind, Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(amount)]); return n; };
  const pieceDown = (o, x, y, chopper) => {
    const k = o[5], t = now();
    if (k === 'tree') {
      if (o.burning) burningTrees = Math.max(0, burningTrees - 1);
      const a = chopper ? DM.atan2(o[1] - chopper.y, o[0] - chopper.x) : o.burning || !o.hitFrom ? rng.next() * 6.283 : o.hitFrom;
      ev.push(['fell', t, o[7], o[0], o[1], Math.round(a * 100) / 100, o.burning ? 1 : 0]);
      if (chopper) { const q = chopper.carry; if (q && q.kind !== 'wood') { chopper.carry = null; teams[chopper.side].scrap += q.n; } chopper.carry = { kind: 'wood', n: Math.min(CAP, (chopper.carry?.n || 0) + 8) }; chopper.wood = 0; } else if (!o.burning) addNode('wood', o[0] + DM.cos(a) * 2.5, o[1] + DM.sin(a) * 2.5, 6);
      return;
    }
    const s = SALVAGE[k]; if (s && s[1] && !chopper) addNode(s[0], o[0], o[1], s[1] * (o.built ? 0.6 : 1));
    const st = o.struct; if (st && st.alive && st.parts.every((p) => p[6] <= 0)) destroyStruct(st);
  };
  const stockNear = (u) => { let best = null, bd = 1e9; const T = teams[u.side]; const h = hqs[u.side], hx = h.x + dirOf(u.side) * 8, hy = h.y; bd = dist(u.x, u.y, hx, hy); best = [hx, hy, 'hq']; for (const s of structs) if (s.alive && s.type === 'depot' && s.side === u.side && !s.site) { const d = dist(u.x, u.y, s.x, s.y); if (d < bd) { bd = d; best = [s.x - dirOf(u.side) * 3.2, s.y, 'depot']; } } void T; return best; };
  const grab = (u, kind, n) => { const q = u.carry; if (q && q.kind !== kind) return false; u.carry = { kind, n: Math.min(CAP, (q?.n || 0) + n) }; return true; };
  const deposit = (u) => { const q = u.carry; if (!q || !q.n) return; teams[u.side].col.work[2] += q.n / 4; mark(u.side, 'supply', u.x, u.y, 0.6); const T = teams[u.side]; if (q.kind === 'wood') T.wood += q.n; else if (q.kind === 'scrap') T.scrap += q.n; else T.supply += q.n; T.gathered[q.kind] = (T.gathered[q.kind] || 0) + q.n; u.merit += q.n * 0.03; u.carry = null; };

  // ---- Construction.
  const rectsOf = (type, x, y, side) => BUILDS[type].dynamic ? modRects(x, y) : BUILDS[type].parts.map(([dx, dy, hx, hy, h, kind, hp]) => [x + dx * dirOf(side), y + dy, hx, hy, h, kind, hp]);
  const slopeOf = (x, y) => DM.hypot(hAt(x + 2, y) - hAt(x - 2, y), hAt(x, y + 2) - hAt(x, y - 2)) / 4;
  const spotOK = (type, x, y, side) => {
    if (BUILDS[type].dynamic && !rectsOf(type, x, y, side).length) return false; // a room with nothing new to raise (or a forgotten plan)
    for (const [cx, cy, hx, hy] of rectsOf(type, x, y, side)) {
      if (cx - hx < 3 || cy - hy < 3 || cx + hx > L - 3 || cy + hy > W - 3 || hAt(cx, cy) < WATER + 0.55 || slopeOf(cx, cy) > 0.5) return false;
      if ((type === 'trench' || type === 'tunnel') && liq.tableAt(cx, cy) > hAt(cx, cy) - 0.95) return false; // it would flood
      const mg = type === 'module' ? 0.12 : 1.1; // a room may stand hard against its neighbours and the town's houses
      for (const o of piecesIn(cx - hx - mg, cy - hy - mg, cx + hx + mg, cy + hy + mg)) if (o.mod) continue; else if (o[5] === 'water' || o[5] === 'cliff' || (o[4] > 0 && o[5] !== 'tree')) return false;
      for (const s of sites) if (!s.done && Math.abs(s.x - cx) < 9 && Math.abs(s.y - cy) < 9 && s.rects.some((r) => Math.abs(r[0] - cx) < r[2] + hx + 0.6 && Math.abs(r[1] - cy) < r[3] + hy + 0.6)) return false;
      for (const o of objectives) if (dist(o.x, o.y, cx, cy) < (o.kind === 'tower' ? o.r * 0.55 : 4.5)) return false;
      for (const H of hqs) if (dist(H.x, H.y, cx, cy) < 15) return false;
      for (const w of wires) if (w.alive && type !== 'wire' && Math.abs(w.x - cx) < w.hx + hx && Math.abs(w.y - cy) < w.hy + hy) return false;
    }
    return true;
  };
  const costOf = (T, type) => { const B = BUILDS[type], a = B.alt; return a && !(T.wood >= B.wood && T.scrap >= B.scrap) && T.wood >= a.wood && T.scrap >= a.scrap ? a : B; };
  const afford = (T, type) => { const B = costOf(T, type); return T.wood >= B.wood && T.scrap >= B.scrap && T.supply >= (BUILDS[type].supply || 0) + 10; };
  const startSite = (T, type, x, y, why, exit = null) => {
    const B = BUILDS[type]; const cut = []; if (!B.wire && !B.mines) for (const [cx, cy, hx, hy] of rectsOf(type, x, y, T.side).concat(exit ? rectsOf(type, exit[0], exit[1], T.side) : [])) for (const o of piecesIn(cx - hx - 0.9, cy - hy - 0.9, cx + hx + 0.9, cy + hy + 0.9)) if (o[5] === 'tree' && o[6] > 0 && !cut.includes(o)) cut.push(o); if (cut.length > 7) return null;
    if (B.tunnel && !exit) { for (let i = 0; i < 8 && !exit; i++) { const ex = clamp(x + dirOf(T.side) * rng.range(34, 56), 8, L - 8), ey = clamp(y + rng.range(-16, 16), 8, W - 8); if (spotOK('tunnel', ex, ey, T.side)) exit = [ex, ey]; } if (!exit) return null; }
    if (!afford(T, type) || !spotOK(type, x, y, T.side) || (exit && !spotOK(type, exit[0], exit[1], T.side))) return null;
    const pay = costOf(T, type); T.wood -= pay.wood; T.scrap -= pay.scrap; T.supply -= B.supply || 0;
    const s = { id: nextSite++, type, side: T.side, x, y, done: 0, need: B.work, rects: rectsOf(type, x, y, T.side), builders: new Set(), born: now(), blockedUntil: 0, paid: [pay.wood, pay.scrap, B.supply || 0], why, exit, cut };
    s.need += cut.length * 2.5;
    if (exit) s.rects.push(...rectsOf(type, exit[0], exit[1], T.side));
    sites.push(s); ev.push(['site', now(), s.id, type, T.side, Math.round(x * 10) / 10, Math.round(y * 10) / 10, s.rects.map((r) => [r[0], r[1], r[2], r[3], r[4]])]);
    if (now() > 20) say(`${SN[T.side]} pioneers start ${/^[aeiou]/i.test(B.name) ? 'an' : 'a'} ${B.name.toLowerCase()}${why ? ` (${why})` : ''}`, KN[T.side], 'build', x, y);
    return s;
  };
  const finish = (s) => {
    const B = BUILDS[s.type], T = teams[s.side], parts = [];
    s.done = s.need; s.finished = true; T.built++;
    for (const o of s.cut || []) if (o[6] > 0) { o[6] = 1; hitPiece(o, 2, s.x, s.y); } // the trees in the way come down with the ground-breaking
    if (B.wire) { const [cx, cy, hx, hy] = s.rects[0], w = { id: s.id, x: cx, y: cy, hx, hy, side: s.side, hp: 90, alive: true }; wires.push(w); ev.push(['built', now(), s.id, s.type, s.side, cx, cy, []]); }
    else if (B.trench) { const [cx, cy, hx, hy] = s.rects[0]; deform('trench', cx, cy - hy + 0.5, cx, cy + hy - 0.5, 0.7, 0.85); const st = { id: nextStruct++, type: 'trench', side: s.side, x: cx, y: cy, hy, parts: [], alive: true, born: now(), integrity: 1, slump: 1, fouled: 0, bodies: 0, site: false }; structs.push(st); ev.push(['built', now(), s.id, 'trench', s.side, cx, cy, []]); }
    else if (B.tunnel) { const a = [s.rects[0][0], s.rects[0][1]], b = [s.exit[0], s.exit[1]], tn = { id: tunnels.length + nextStruct++, side: s.side, a, b, state: 'open', integrity: 1, occ: [], born: now() }; tunnels.push(tn); level(overlay, a[0], a[1], 2, 2); ev.push(['tunnel', now(), tn.id, a[0], a[1], b[0], b[1], s.side]); ev.push(['built', now(), s.id, 'tunnel', s.side, a[0], a[1], []]); }
    else if (B.mines) { const dir = dirOf(s.side); for (let i = 0; i < B.mines; i++) { const mx = clamp(s.x + dir * rng.range(-1, 4), 1, L - 1), my = clamp(s.y + (i - 2) * 1.7 + rng.range(-0.4, 0.4), 1, W - 1); mines.push({ x: mx, y: my, side: s.side, by: null }); finishedMines.push([now(), mx, my, s.side]); } ev.push(['built', now(), s.id, s.type, s.side, s.x, s.y, []]); }
    else {
      for (const [cx, cy, hx, hy, h, kind, hp] of s.rects) { const o = dress([cx, cy, hx, hy, h, kind]); o[6] = hp; o[9] = hp; o.built = true; linkPiece(o); parts.push(o); level(overlay, cx, cy, hx + 0.5, hy + 0.5); const m = BUFFER + 0.2; markSolid(solid, BUFFER, cx - hx - m, cy - hy - m, cx + hx + m, cy + hy + m); markSolid(solidT, TRUCK_BUF, cx - hx - 3, cy - hy - 3, cx + hx + 3, cy + hy + 3); }
      c.dirtyFields();
      const st = { id: nextStruct++, type: s.type, side: s.side, x: s.x, y: s.y, parts, alive: true, born: now(), cool: 0, heat: 0, crew: null, shots: 0, site: false }; structs.push(st); for (const o of parts) o.struct = st; T.fort++;
      if (st.type === 'depot' || st.type === 'cache') { st.store = { guns: 0, ammo: 0, armor: 0 }; st.cap = st.type === 'cache' ? { guns: 12, ammo: 24, armor: 8 } : { guns: 30, ammo: 60, armor: 20 }; }
      ev.push(['built', now(), s.id, s.type, s.side, s.x, s.y, parts.map((o) => [o[7], o[0], o[1], o[2], o[3], o[4], o[5], o[8]])]);
      if (BUILDS[s.type].dynamic) modBuilt(s, st, parts);
    }
    say(`${SN[s.side]} ${B.name.toLowerCase()} completed`, KN[s.side], 'build', s.x, s.y);
    for (const id of s.builders) { const u = soldiers[id]; if (u?.job?.site === s) { u.merit += 1.2; u.job = null; } }
  };
  const destroyStruct = (st) => { st.alive = false; const T = teams[st.side]; T.fort = Math.max(0, T.fort - 1); T.lost.push({ type: st.type, x: st.x, y: st.y, t: now() }); if (T.lost.length > 8) T.lost.shift(); if (st.crew) { const u = soldiers[st.crew]; if (u) u.manning = null; st.crew = null; }
    // A depot or cache that is blown up spills what it still held: the goods become a pile anyone can salvage.
    if ((st.type === 'depot' || st.type === 'cache') && st.store) { const left = st.store.guns + st.store.ammo + st.store.armor; if (left >= 2) { addNode('cache', st.x, st.y, Math.max(2, Math.round(left * 0.6))); say(`${SN[st.side]} supplies are scattered where the ${BUILDS[st.type].name.toLowerCase()} stood`, KN[st.side], 'build', st.x, st.y); } st.store = null; }
    say(`${SN[st.side]} ${BUILDS[st.type].name.toLowerCase()} destroyed`, KN[st.side], 'build', st.x, st.y); };
  // Moves soldiers standing inside a finished site's footprint to its nearest edge; false while a truck still sits on it.
  const clearOut = (s) => { for (const tr of trucks) if (tr.state !== 'dead') for (const [cx, cy, hx, hy] of s.rects) if (Math.abs(tr.x - cx) < hx + 2.4 && Math.abs(tr.y - cy) < hy + 2.4) return false; for (const [cx, cy, hx, hy] of s.rects) around(cx, cy, Math.max(hx, hy) + 3, (q) => { const dx = q.x - cx, dy = q.y - cy; if (Math.abs(dx) < hx + 0.8 && Math.abs(dy) < hy + 0.8) { if (hx + 0.8 - Math.abs(dx) < hy + 0.8 - Math.abs(dy)) q.x = cx + Math.sign(dx || 1) * (hx + 1); else q.y = cy + Math.sign(dy || 1) * (hy + 1); } }); return true; };
  const occupied = (s) => { let any = false; for (const [cx, cy, hx, hy] of s.rects) around(cx, cy, Math.max(hx, hy) + 3, (q) => { if (Math.abs(q.x - cx) < hx + 0.8 && Math.abs(q.y - cy) < hy + 0.8) any = true; }); for (const tr of trucks) if (tr.state !== 'dead') for (const [cx, cy, hx, hy] of s.rects) if (Math.abs(tr.x - cx) < hx + 2.4 && Math.abs(tr.y - cy) < hy + 2.4) any = true; return any; };

  // ---- The planner: what does this side most need built, and where? It runs for each side every few seconds.
  const hotLane = (T) => { let best = 0, bs = -1e9; for (const l of lanes) { const sc = (T.sector?.[l.id] ?? 0) + l.str[1 - T.side] * 0.1 + (T.llmGen?.focus === l.id ? 3 : 0); if (sc > bs) { bs = sc; best = l.id; } } return lanes[best]; };
  const nearFort = (side, x, y, r, types) => structs.filter((s) => s.alive && s.side === side && (!types || types.includes(s.type)) && dist(s.x, s.y, x, y) < r).length + sites.filter((s) => !s.finished && s.side === side && (!types || types.includes(s.type)) && dist(s.x, s.y, x, y) < r).length;
  const plan = (T) => {
    const side = T.side, dir = dirOf(side), open = sites.filter((s) => !s.finished && s.side === side).length, pioneers = soldiers.filter((u) => u.side === side && !u.down && isBuilder(u) && u.armed).length;
    if (!pioneers || open >= 1 + Math.ceil(pioneers / 3)) return;
    const lane = hotLane(T), line = clamp(lane.x - dir * 13, 20, L - 20), gen = T.llmGen && now() < T.llmGen.until ? T.llmGen : null, hint = gen?.build || T.hint, wishes = [];
    const front = lanes.reduce((a, l) => a + l.x, 0) / lanes.length, threat = lane.str[1 - side] > 0 ? 1 : 0.3;
    const phase = c.phase ? c.phase() : 'engage';
    // The opening of a war is for digging in, then for stocking the line before the first push.
    if (phase === 'fortify') { wishes.push([7.6, 'trench', line - dir * 4, lane.y + rng.range(-18, 18), 10, 'fortifying the line']); wishes.push([7.3, 'sandbags', line + dir * 2, lane.y + rng.range(-16, 16), 6, 'fortifying the line']); }
    if (phase === 'supply' || phase === 'engage') { if (!nearFort(side, line - dir * 8, lane.y, 26, ['cache']) && T.built > 1) wishes.push([phase === 'supply' ? 8.2 : 5.2, 'cache', line - dir * 7, lane.y + rng.range(-10, 10), 8, 'a front-line cache']); }
    const lost = T.lost.find((q) => now() - q.t < 120 && lane.str[1 - side] > 0);
    if (lost) wishes.push([4.5, lost.type, lost.x, lost.y, 6, 'rebuilding what was lost']);
    if (!nearFort(side, front - dir * 38, W / 2, 300, ['depot'])) wishes.push([9, 'depot', front - dir * 36, lane.y, 20, 'a stockpile near the front']);
    else if (T.built > 5 && !nearFort(side, line - dir * 18, lane.y, 55, ['depot']) && T.wood > 30) wishes.push([4.2, 'depot', line - dir * 24, lane.y, 14, 'depot near the line']);
    if (!nearFort(side, line - dir * 20, lane.y, 60, ['aid_post'])) wishes.push([6, 'aid_post', line - dir * 22, lane.y + rng.range(-12, 12), 12, 'a place to heal']);
    const mine = objectives.filter((o) => o.kind === 'point' && o.owner === side);
    for (const o of mine) { const th = objectives.length ? Math.abs(o.x - lane.x) < 60 : 0; if (!nearFort(side, o.x, o.y, 22, ['bunker'])) wishes.push([5 + threat + (th ? 1.5 : 0), 'bunker', o.x + dir * 6, o.y, 8, `holding objective ${o.name}`]); if (!nearFort(side, o.x, o.y, 30, ['watchtower']) && T.wood > 14) wishes.push([3.2, 'watchtower', o.x - dir * 3, o.y + rng.range(-9, 9), 8, 'a lookout']); if (!nearFort(side, o.x, o.y, 22, ['mg_nest'])) wishes.push([4.2 + threat, 'mg_nest', o.x + dir * 3, o.y + rng.range(-10, 10), 8, `guns for objective ${o.name}`]); }
    if (!nearFort(side, line, lane.y, 24, ['mg_nest'])) wishes.push([4 + threat, 'mg_nest', line, lane.y + rng.range(-14, 14), 12, 'a machine gun on the line']);
    if (nearFort(side, line, lane.y, 26, ['sandbags', 'barricade', 'rampart']) < 3) wishes.push([3.6 + threat, T.wood > T.scrap ? (rng.next() < 0.5 ? 'barricade' : 'sandbags') : 'rampart', line + dir * rng.range(-3, 4), lane.y + rng.range(-16, 16), 6, 'cover for the line']);
    for (const st of structs) if (st.alive && st.side === side && (st.type === 'bunker' || st.type === 'mg_nest' || st.type === 'sandbags') && Math.abs(st.x - lane.x) < 70) { if (!wires.some((w) => w.alive && dist(w.x, w.y, st.x + dir * 10, st.y) < 8) && !sites.some((q) => !q.finished && q.type === 'wire' && dist(q.x, q.y, st.x, st.y) < 14)) { wishes.push([3, 'wire', st.x + dir * 10, st.y, 2, 'wire in front of the line']); break; } }
    for (const st of structs) if (st.alive && st.side === side && st.type !== 'depot' && st.type !== 'aid_post' && Math.abs(st.x - lane.x) < 60 && !mines.some((m) => m.side === side && dist(m.x, m.y, st.x + dir * 15, st.y) < 8)) { wishes.push([2.4, 'minefield', st.x + dir * 15, st.y, 3, 'mines on the approach']); break; }
    if (nearFort(side, line, lane.y, 30, ['trench']) < 5) wishes.push([4.4 + threat * 0.6, 'trench', line - dir * 4, lane.y + rng.range(-18, 18), 10, 'a trench for the line']);
    if (T.built > 6 && structs.filter((s) => s.alive && s.side === side && s.type === 'trench').length >= 2 && tunnels.filter((q) => q.side === side && q.state === 'open').length + sites.filter((q) => q.type === 'tunnel' && q.side === side && !q.finished).length < 2) wishes.push([3.3, 'tunnel', line - dir * 14, lane.y + rng.range(-20, 20), 10, 'a tunnel under the front', true]);
    for (const w of modWishes(T, line, lane, dir)) wishes.push(w);
    if (c.wishHook) for (const w of c.wishHook(T)) wishes.push(w);
    if (hint && BUILDS[hint]) wishes.push([7, hint, line, lane.y, 16, 'ordered by command']);
    wishes.sort((a, b) => b[0] - a[0]);
    for (const [, type, x, y, spread, why, tun] of wishes) { if (!afford(T, type)) continue; const p = tryPlaceAt(T, type, x, y, spread); if (!p) continue; let exit = null; if (tun) { for (let i = 0; i < 8 && !exit; i++) { const ex = clamp(p[0] + dir * rng.range(34, 56), 8, L - 8), ey = clamp(p[1] + rng.range(-16, 16), 8, W - 8); if (spotOK('tunnel', ex, ey, side)) exit = [ex, ey]; } if (!exit) continue; } if (startSite(T, type, p[0], p[1], why, exit)) return; }
    // Nothing worth building yet: that is a reason to stock up.
    T.needBuild = wishes.length;
  };
  const tryPlaceAt = (T, type, cx, cy, spread) => { for (let i = 0; i < 10; i++) { const a = rng.next() * 6.283, r = i ? Math.sqrt(rng.next()) * spread : 0, x = clamp(cx + DM.cos(a) * r, 8, L - 8), y = clamp(cy + DM.sin(a) * r, 8, W - 8); if (spotOK(type, x, y, T.side)) return [x, y]; } return null; };

  // ---- Modular buildings: rooms on a 3.2 m grid, each a floor (one or two storeys) carried by four corner posts and braced by
  // its walls. Posts and walls are ordinary cover (they stop rounds, burn, get shelled); neighbouring rooms share posts and the
  // wall between them is knocked through, so a complex grows room by room: along the firing line, around a town's houses, or
  // off its own earlier rooms. Each floor's support is checked every 1.5 s: a floor that has lost its posts sags, then falls in,
  // crushing whoever is under it. The viewer shows the frame, the load paths and the strain (events mcell, msup, mfall).
  const G = 3.2, STOREY = 2.7, complexes = [], plans = new Map(); let nextCx = 0;
  const pkey = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const cellAt = (C, i, j) => C.cells.get(`${i},${j}`);
  const centre = (C, i, j) => [C.ox + (i + 0.5) * G, C.oy + (j + 0.5) * G];
  const EDGES = [['n', 0, -1], ['s', 0, 1], ['w', -1, 0], ['e', 1, 0]];
  const edgeKey = (i, j, e) => (e === 'n' ? `h${i},${j}` : e === 's' ? `h${i},${j + 1}` : e === 'w' ? `v${i},${j}` : `v${i + 1},${j}`);
  const modRects = (x, y) => {
    const P = plans.get(pkey(x, y)); if (!P) return [];
    const { C, i, j, floors } = P, h = STOREY * floors + 0.3, out = [], rear = C.side ? 'e' : 'w';
    for (const [vi, vj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) if (!C.posts.has(`${vi},${vj}`)) out.push([C.ox + vi * G, C.oy + vj * G, 0.17, 0.17, h + 0.2, 'mpost', 240, { post: `${vi},${vj}` }]);
    for (const [e, di, dj] of EDGES) {
      if (cellAt(C, i + di, j + dj)) continue; // shared with a neighbour: no wall, the room opens into it
      const [cx, cy] = centre(C, i, j), hor = e === 'n' || e === 's', ex = hor ? cx : cx + di * G / 2, ey = hor ? cy + dj * G / 2 : cy, half = G / 2 - 0.2, tag = { edge: edgeKey(i, j, e) };
      if (e === rear) { const seg = (half * 2 - 1.3) / 4; for (const sgn of [-1, 1]) out.push(hor ? [ex + sgn * (half - seg), ey, seg, 0.14, h, 'mwall', 260, tag] : [ex, ey + sgn * (half - seg), 0.14, seg, h, 'mwall', 260, tag]); } // a doorway at the back
      else out.push(hor ? [ex, ey, half, 0.14, h, 'mwall', 300, tag] : [ex, ey, 0.14, half, h, 'mwall', 300, tag]);
    }
    return out;
  };
  // Where the next room goes: off an existing complex (along the line first), against a friendly town's house, or a new
  // blockhouse on the firing line. Each candidate is offered as an exact spot (spread 0) and remembered for modRects.
  const planCell = (C, i, j, floors) => { const [x, y] = centre(C, i, j); plans.set(pkey(x, y), { C, i, j, floors }); if (plans.size > 2000) plans.delete(plans.keys().next().value); return [x, y]; };
  const modWishes = (T, line, lane, dir) => {
    const side = T.side, out = []; if (T.built < 6 || now() < 90 || sites.some((q) => q.type === 'module' && q.side === side && !q.finished)) return out;
    const mine = complexes.filter((C) => C.side === side && C.alive);
    for (const C of mine) {
      if (C.cells.size >= 9) continue; const free = [];
      for (const cl of C.cells.values()) if (cl.slab) for (const [, di, dj] of EDGES) { const ni = cl.i + di, nj = cl.j + dj; if (!cellAt(C, ni, nj) && !free.some((f) => f[0] === ni && f[1] === nj)) free.push([ni, nj, di === 0 ? 2 : di === -dir ? 1 : 0]); }
      for (const f of free) f.push(f[2] + rng.next() - 0.5); free.sort((a, b) => b[3] - a[3]); // jitter drawn once per spot: a comparator that draws random numbers would consume them differently on each engine's sort
      for (const [ni, nj] of free.slice(0, 3)) { const fl = C.cells.size >= 2 && rng.next() < 0.35 ? 2 : 1, [x, y] = planCell(C, ni, nj, fl); out.push([5.2 + (C.front ? 0.6 : 0) - C.cells.size * 0.12, 'module', x, y, 0, C.front ? 'extending the blockhouse along the line' : 'adding a room']); }
    }
    if (mine.length < 4) {
      const newC = (ox, oy, front, why, pr) => { const C = { id: nextCx++, side, ox: ox - G / 2, oy: oy - G / 2, cells: new Map(), posts: new Map(), walls: new Map(), alive: true, front, fresh: true }; const [x, y] = planCell(C, 0, 0, front ? 2 : 1); out.push([pr, 'module', x, y, 0, why]); };
      if (!mine.some((C) => C.front && Math.abs(C.ox - line) < 40 && Math.abs(C.oy - lane.y) < 40)) newC(line - dir * 9, lane.y + rng.range(-12, 12), true, 'a blockhouse on the firing line', mine.length ? 5.2 : 5.9);
      // a town house on our side of the line: build a room hard against it, so the street becomes a strongpoint
      let best = null; for (const o of piecesIn(Math.min(line - dir * 70, line - dir * 10) - 10, lane.y - 40, Math.max(line - dir * 70, line - dir * 10) + 10, lane.y + 40)) if ((o[5] === 'building' || o[5] === 'house' || o[5] === 'hall') && o[6] > 0 && (o[0] - line) * dir < 0) { if (!best || Math.abs(o[0] - line) < Math.abs(best[0] - line)) best = o; }
      if (best) newC(best[0] + dir * (best[2] + G / 2 + 0.2), best[1], false, 'fortifying the town', mine.length ? 4.7 : 5.4);
    }
    return out;
  };
  // A room is finished: record its posts, walls and floor; knock through the neighbours' walls it now opens into.
  const modBuilt = (s, st, parts) => {
    const P = plans.get(pkey(s.x, s.y)); if (!P) return; const { C, i, j, floors } = P; if (C.fresh) { C.fresh = false; complexes.push(C); }
    const cl = { i, j, floors, slab: true, sup: 100, posts: [], walls: [] }; C.cells.set(`${i},${j}`, cl);
    s.rects.forEach((rc, k) => { const o = parts[k], tag = rc[7]; if (!o || !tag) return; o.mod = C; if (tag.post) C.posts.set(tag.post, o); else { const l = C.walls.get(tag.edge) || []; l.push(o); C.walls.set(tag.edge, l); } });
    for (const [vi, vj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) cl.posts.push(`${vi},${vj}`);
    for (const [e, di, dj] of EDGES) { const k = edgeKey(i, j, e); cl.walls.push(k); if (cellAt(C, i + di, j + dj) && C.walls.has(k)) { for (const o of C.walls.get(k)) if (o[6] > 0) { o[6] = 1; hitPiece(o, 2, o[0], o[1]); } C.walls.delete(k); } }
    st.complex = C; const [cx, cy] = centre(C, i, j);
    ev.push(['mcell', now(), C.id, C.side, i, j, Math.round(cx * 10) / 10, Math.round(cy * 10) / 10, G, floors, cl.posts.map((k) => { const o = C.posts.get(k); return o ? [o[7], o[0], o[1]] : null; }).filter(Boolean)]);
  };
  // What holds each floor up: its four posts (each counts fully), its walls (half each) and a sound floor next door (a quarter,
  // through the joists). Two storeys weigh more, so they need more.
  const modTick = () => {
    for (const C of complexes) {
      if (!C.alive) continue; let any = false;
      for (const cl of C.cells.values()) {
        if (!cl.slab) continue; any = true; let p = 0, w = 0, nb = 0;
        for (const k of cl.posts) { const o = C.posts.get(k); if (o && o[6] > 0) p++; }
        for (const k of cl.walls) { const l = C.walls.get(k); if (l && l.some((o) => o[6] > 0)) w++; }
        for (const [, di, dj] of EDGES) if (cellAt(C, cl.i + di, cl.j + dj)?.slab) nb++;
        const sup = Math.round(Math.min(1, (p + 0.5 * w + 0.25 * nb) / 4) * 100), need = cl.floors > 1 ? 62 : 50;
        if (sup !== cl.sup) { const band = (v) => (v >= 85 ? 2 : v >= need + 12 ? 1 : 0); if (band(sup) !== band(cl.sup) || Math.abs(sup - cl.sup) >= 10) ev.push(['msup', now(), C.id, cl.i, cl.j, sup]); cl.sup = sup; }
        if (sup < need) { // it gives way
          cl.slab = false; const [cx, cy] = centre(C, cl.i, cl.j); ev.push(['mfall', now(), C.id, cl.i, cl.j, cl.floors]);
          around(cx, cy, G, (u) => { if (!u.down && Math.abs(u.x - cx) < G / 2 && Math.abs(u.y - cy) < G / 2) c.damage(u, 35 + 30 * cl.floors, null); });
          for (const k of cl.walls) for (const o of C.walls.get(k) || []) if (o[6] > 0) hitPiece(o, 60 * cl.floors, cx, cy);
          addNode('scrap', cx, cy, 4 + 3 * cl.floors); addNode('wood', cx, cy, 3); say(`${SN[C.side]} ${cl.floors > 1 ? 'two-storey ' : ''}blockhouse room caves in`, KN[C.side], 'build', cx, cy);
        }
      }
      if (!any) C.alive = false;
    }
  };

  // ---- Workers.
  const treeNear = (u, R) => { let best = null, bd = R; const T = teams[u.side]; for (const o of piecesIn(u.x - R, u.y - R, u.x + R, u.y + R)) { if (o[5] !== 'tree' || o[6] <= 0 || o.burning) continue; const d = dist(o[0], o[1], u.x, u.y); if (d >= bd) continue; if (fieldMaps[u.side].foe[cellOf(o[0], o[1])] > 0.4) continue; if (Math.abs(o[0] - (T.side ? L : 0)) > L * 0.62 && !o.log) continue; bd = d; best = o; } return best; };
  const nodeNear = (u, kinds, R) => { let best = null, bd = R; for (const n of nodes) { if (n.amount < 1 || !kinds.includes(n.kind)) continue; const d = dist(n.x, n.y, u.x, u.y) + (n.claim && n.claim !== u.id && alive(soldiers[n.claim]) ? 14 : 0); if (d < bd && fieldMaps[u.side].foe[cellOf(n.x, n.y)] < 0.4) { bd = d; best = n; } } return best; };
  const openSite = (u) => { let best = null, bd = 160; for (const s of sites) { if (s.finished || s.side !== u.side) continue; const d = dist(u.x, u.y, s.x, s.y) + s.builders.size * 12; if (d < bd && (s.builders.size < 3 || s.builders.has(u.id))) { bd = d; best = s; } } return best; };
  // How many soldiers already work on a thing (a wall piece, a trench, a body): rebuilt every 3 s and bumped on each new claim,
  // so a repair or a burial takes two or three hands, not a whole squad.
  const crew = new Map(), busy = (o, cap) => (crew.get(o) || 0) >= cap, claim = (o) => { crew.set(o, (crew.get(o) || 0) + 1); return o; };
  const damaged = (u) => { let best = null, bd = 60; for (const st of structs) { if (!st.alive || st.side !== u.side) continue; for (const o of st.parts) if (o[6] > 0 && o[6] < (o[9] || 1) * 0.65 && !busy(o, 2)) { const d = dist(o[0], o[1], u.x, u.y); if (d < bd) { bd = d; best = o; } } } return best; };
  const stand = (s, u) => { const dir = dirOf(s.side), r = s.rects[0] || [s.x, s.y, 1, 1], a = (u.id % 5 - 2) * 1.4; return [r[0] - dir * (r[2] + 2.4) , clamp(r[1] + a, 2, W - 2)]; };
  // A squad ordered through a grove: the pioneers go ahead and cut a lane along the line of march.
  const clearTarget = (u) => {
    const dest = destFor(u.squad) || u.squad.order; if (!dest || dest.hold) return null; const dx = dest.x - u.x, dy = dest.y - u.y, len = DM.hypot(dx, dy); if (len < 14 || len > 220) return null;
    const ux = dx / len, uy = dy / len; let best = null, bt = 1e9, n = 0;
    for (const o of piecesIn(u.x - 46, u.y - 46, u.x + 46, u.y + 46)) { if (o[5] !== 'tree' || o[6] <= 0 || o.burning) continue; const t = (o[0] - u.x) * ux + (o[1] - u.y) * uy; if (t < 3 || t > 46) continue; if (Math.abs((o[0] - u.x) * uy - (o[1] - u.y) * ux) > 3.4) continue; n++; if (t < bt) { bt = t; best = o; } }
    return n >= 3 ? best : null;
  };
  const pickJob = (u, T) => {
    const q = u.carry, sq = u.squad, fort = now() < (sq.fortifyUntil || 0), gatherNow = now() < (sq.gatherUntil || 0);
    if (q && q.n >= CAP * 0.7) return { k: 'deposit' };
    const s = openSite(u); if (s && !gatherNow) { s.builders.add(u.id); return { k: 'build', site: s }; }
    const rep = damaged(u); if (rep && (T.wood >= 2 || T.scrap >= 2)) return { k: 'repair', piece: claim(rep) };
    { const ct = clearTarget(u); if (ct && T.wood < 140) return { k: 'chop', piece: ct, clear: true }; }
    { let tr = null, td = 90; for (const st of structs) if (st.alive && st.type === 'trench' && st.side === u.side && (st.integrity < 0.75 || st.fouled > 0.2 || st.bodies > 0 || st.flood > 0.12) && !busy(st, 3)) { const d = dist(st.x, st.y, u.x, u.y); if (d < td) { td = d; tr = st; } } if (tr) return { k: 'maintain', st: claim(tr) }; let cb = null, cd = 80; for (const cp of corpses) if (cp.side === u.side && !busy(cp, 2)) { const d = dist(cp.x, cp.y, u.x, u.y); if (d < cd) { cd = d; cb = cp; } } if (cb) return { k: 'bury', cp: claim(cb) }; }
    const wantW = (T.needBuild ? 60 : 38) + (fort ? 25 : 0), wantS = (T.needBuild ? 50 : 30) + (fort ? 20 : 0);
    const wood = T.wood < wantW || gatherNow, scrap = T.scrap < wantS || gatherNow, sup = T.supply < 70;
    let pick = null, pd = 1e9;
    if ((!q || q.kind === 'wood') && wood) { const o = treeNear(u, 90); if (o) { const d = dist(o[0], o[1], u.x, u.y); pick = { k: 'chop', piece: o }; pd = d - (T.wood < T.scrap ? 20 : 0); } }
    if ((!q || q.kind === 'scrap') && scrap) { const n = nodeNear(u, ['scrap'], 110); if (n) { const d = dist(n.x, n.y, u.x, u.y) - (T.scrap < T.wood ? 20 : 0); if (d < pd) { pd = d; pick = { k: 'salvage', node: n }; } } }
    if (!pick && (!q || q.kind === 'wood')) { const n = nodeNear(u, ['wood'], 110); if (n && wood) pick = { k: 'salvage', node: n }; }
    if (!pick && sup && (!q || q.kind === 'supply')) { const n = nodeNear(u, ['cache'], 120); if (n) pick = { k: 'salvage', node: n }; }
    if (pick) { if (pick.node) pick.node.claim = u.id; return pick; }
    return q && q.n ? { k: 'deposit' } : null;
  };
  const valid = (u, j) => j.k === 'build' ? !j.site.finished : j.k === 'chop' ? j.piece[6] > 0 && !j.piece.burning : j.k === 'repair' ? j.piece[6] > 0 && j.piece[6] < (j.piece[9] || 1) : j.k === 'maintain' ? j.st.alive && (j.st.integrity < 0.97 || j.st.fouled > 0.04 || j.st.bodies > 0 || j.st.flood > 0.08) : j.k === 'bury' ? corpses.includes(j.cp) : j.k === 'salvage' ? j.node.amount >= 1 : true;
  const work = (u, e) => {
    const T = teams[u.side], t = now();
    if (u.manning) { const st = u.manning; if (!st.alive || (u.contact && t - u.contact.t > 25 && !u.squad.order?.hold) || dist(u.x, u.y, st.x, st.y) > 40) { st.crew = null; u.manning = null; } else { u.task = A['Manning gun']; u.mode = 'fight'; if (dist(u.x, u.y, st.x, st.y) > 1.2) u.goal = [st.x, st.y]; else u.goal = null; return true; } }
    const danger = (u.contact && t - u.contact.t < 4 && dist(u.x, u.y, u.contact.x, u.contact.y) < 22) || u.fear > 0.62 || u.suppressed > 0.9 || (e && dist(u.x, u.y, e.x, e.y) < 26);
    // Engineers sow mines ahead of a squad that is holding or in contact.
    if (u.role === 'engineer' && u.mines > 0 && !danger && t > (u.mineAt || 0) && (u.squad.order?.hold || (u.squad.contact && t - u.squad.contact.t < 6)) && mines.filter((m) => m.side === u.side).length < 60) { const dir = dirOf(u.side), mx = clamp(u.x + dir * (5 + rng.next() * 7), 1, L - 1), my = clamp(u.y + (rng.next() * 2 - 1) * 8, 1, W - 1); mines.push({ x: mx, y: my, side: u.side, by: u }); u.mines--; finishedMines.push([t, mx, my, u.side]); u.merit += 0.5; u.mineAt = t + 4; }
    if (!isBuilder(u)) return chores(u, e, danger);
    if (danger) { if (u.job?.site) u.job.site.builders.delete(u.id); u.job = null; return false; }
    if (u.job && (!valid(u, u.job) || t - (u.job.since || 0) > 70)) { if (u.job.site) u.job.site.builders.delete(u.id); if (u.job.node) u.job.node.claim = 0; u.job = null; }
    if (!u.job || (u.job.k === 'deposit' && !u.carry)) { u.job = pickJob(u, T); if (u.job) u.job.since = t; }
    const j = u.job; if (!j) return false;
    u.mode = 'fight'; u.pace = 0.9; u.holding = false;
    if (j.k === 'deposit') { const [sx, sy] = stockNear(u); u.task = A.Hauling; if (dist(u.x, u.y, sx, sy) < 4.2) { deposit(u); u.job = null; u.goal = null; } else if (!u.goal || dist(u.goal[0], u.goal[1], sx, sy) > 3) u.goal = [sx, sy]; return true; }
    const [tx, ty] = j.k === 'build' ? stand(j.site, u) : j.k === 'salvage' ? [j.node.x, j.node.y] : j.k === 'maintain' ? [j.st.x + 1.5, j.st.y + ((u.id % 5) - 2) * 1.1] : j.k === 'bury' ? [j.cp.x, j.cp.y] : [j.piece[0] + (u.x < j.piece[0] ? -1.1 : 1.1), j.piece[1]];
    const reach = j.k === 'build' ? 1.8 : j.k === 'salvage' ? 1.6 : 1.9, d = dist(u.x, u.y, tx, ty);
    u.task = j.k === 'build' ? (j.site.type === 'trench' || j.site.type === 'tunnel' ? A['Digging trench'] : A.Building) : j.k === 'chop' ? A.Chopping : j.k === 'repair' ? A.Repairing : j.k === 'maintain' ? A['Digging trench'] : j.k === 'bury' ? A.Burying : A.Salvaging;
    if (d > reach) { if (!u.goal || dist(u.goal[0], u.goal[1], tx, ty) > 2) u.goal = [tx, ty]; } else u.goal = null;
    return true;
  };
  // Runs every tick for someone who is working: swings, hammer blows and hauling.
  const workTick = (u) => {
    const j = u.job; if (!j || u.down) return;
    const tx = j.k === 'build' ? j.site.x : j.k === 'salvage' ? j.node.x : j.k === 'deposit' ? 1e9 : j.k === 'maintain' ? j.st.x : j.k === 'bury' ? j.cp.x : j.piece[0], ty = j.k === 'build' ? j.site.y : j.k === 'salvage' ? j.node.y : j.k === 'deposit' ? 1e9 : j.k === 'maintain' ? j.st.y : j.k === 'bury' ? j.cp.y : j.piece[1];
    const reach = j.k === 'build' ? Math.max(...j.site.rects.map((r) => Math.max(r[2], r[3]))) + 3.4 : j.k === 'maintain' ? j.st.hy + 2.5 : 3.2;
    if (dist(u.x, u.y, tx, ty) > reach || u.suppressed > 1 || DM.hypot(u.vx, u.vy) > 1.2) return;
    const t = now(); u.faceT = t; u.faceX = tx; u.faceY = ty;
    if (j.k === 'build') { const s = j.site; if (s.finished) return; const rate = 0.7 + (u.composure + u.decision) / 260 + (isBuilder(u) ? 0.45 : 0); s.done += DT * rate; if (tickNo() % 40 === u.id % 40) noise(u.x, u.y, 22, u.side, 'work'); if (s.done >= s.need) { if (occupied(s)) { s.done = s.need - 0.01; s.blockedUntil = t + 2; s.blockedSince ??= t; if (t - s.blockedSince > 6 && clearOut(s)) finish(s); } else finish(s); } }
    else if (j.k === 'chop') { u.workT = (u.workT || 0) + DT; if (u.workT >= 0.85) { u.workT = 0; const o = j.piece; noise(u.x, u.y, 20, u.side, 'work'); o[6] -= 26; if (o[6] <= 0) { o[6] = 1; c.setChopper(u); hitPiece(o, 2, u.x, u.y); c.setChopper(null); u.job = null; u.merit += 0.4; } } }
    else if (j.k === 'salvage') { const n = j.node; u.workT = (u.workT || 0) + DT; if (u.workT >= 0.5) { u.workT = 0; const take = Math.min(3, n.amount); if (!grab(u, n.kind === 'cache' ? 'supply' : n.kind, take)) { u.job = null; return; } n.amount -= take; if (n.amount < 1) { ev.push(['nodeGone', t, n.id]); u.job = null; } else if ((u.carry?.n || 0) >= CAP) u.job = { k: 'deposit', since: t }; } }
    else if (j.k === 'maintain') { const st = j.st; u.workT = (u.workT || 0) + DT; if (u.workT >= 0.8) { u.workT = 0; if (st.flood > 0.04) liq.drain(st.x - 1.3, st.y - st.hy, st.x + 1.3, st.y + st.hy, 0.14); const cp = corpses.find((q) => Math.abs(q.x - st.x) < 1.4 && Math.abs(q.y - st.y) < st.hy + 0.5); if (cp) { burn(cp); u.merit += 0.2; } st.fouled = Math.max(0, st.fouled - 0.12); st.integrity = Math.min(1, st.integrity + 0.07); if (st.integrity > st.slump + 0.12) { st.slump = st.integrity; deform('trench', st.x, st.y - st.hy + 0.5, st.x, st.y + st.hy - 0.5, 0.7, 0.14); } teams[u.side].col.work[2] += 0.4; if (st.integrity >= 0.97 && st.fouled < 0.05 && !(st.flood > 0.04)) u.job = null; } }
    else if (j.k === 'bury') { u.workT = (u.workT || 0) + DT; if (u.workT >= 2) { u.workT = 0; burn(j.cp); u.merit += 0.3; u.job = null; teams[u.side].col.work[2] += 0.5; } }
    else if (j.k === 'repair') { const o = j.piece, T = teams[u.side]; u.workT = (u.workT || 0) + DT; if (u.workT >= 0.6) { u.workT = 0; if (T.wood >= 0.5 || T.scrap >= 0.5) { if (T.scrap >= 0.5 && o[5] !== 'barricade') T.scrap -= 0.5; else T.wood -= 0.5; o[6] = Math.min(o[9] || o[6], o[6] + 30); u.merit += 0.03; } else u.job = null; } }
  };
  // What everyone else does when nothing is shooting at them: help the wounded, loot ammunition, man a gun.
  const chores = (u, e, danger) => {
    const t = now(), S = u.squad;
    if (danger) return false;
    // Ammunition is life: take it from a fallen comrade if you are dry.
    if (u.ammoMags === 0 && u.ammo < u.w.mag * 0.4 && u.w.id !== 0 && u.w.mags < 90) {
      let best = null, bd = 16; for (const q of wounded) if (q.side === u.side && q.ammoMags > 0 && q.ammoMags < 90 && q.w.id === u.w.id) { const d = dist(q.x, q.y, u.x, u.y); if (d < bd) { bd = d; best = q; } }
      if (best) { u.task = A.Looting; u.mode = 'fight'; if (bd > 1.2) { u.goal = [best.x, best.y]; } else { const take = Math.max(1, Math.floor(best.ammoMags / 2)); best.ammoMags -= take; u.ammoMags += take; u.goal = null; u.merit += 0.2; } return true; }
    }
    // Buddy aid: not as quick as a medic, but better than watching.
    if (u.role !== 'medic' && u.armed) {
      let best = null, bd = 11; for (const q of wounded) if (q.side === u.side && q.down && q.wounded) { const d = dist(q.x, q.y, u.x, u.y); if (d < bd && !soldiers.some((m) => m.role === 'medic' && !m.down && m.side === u.side && dist(m.x, m.y, q.x, q.y) < 12)) { bd = d; best = q; } }
      if (best && (courage(u) > 0.35 || u.squad.morale > 50)) { u.task = A.Aiding; u.mode = 'fight'; if (bd > 1.3) u.goal = [best.x, best.y]; else { u.goal = null; u.aidT = (u.aidT || 0) + 0.3; if (u.aidT >= 4) { u.aidT = 0; c.revive(best, u); } } return true; }
    }
    // A free machine-gun nest is an invitation.
    if (!u.manning && (u.role === 'rifle' || u.role === 'lmg' || u.role === 'smg' || u.role === 'grenadier') && u.armed && tickNo() % 60 === u.id % 60) {
      for (const st of structs) if (st.alive && st.side === u.side && st.type === 'mg_nest' && (!st.crew || !alive(soldiers[st.crew])) && dist(st.x, st.y, u.x, u.y) < 28 && (S.order?.hold || now() < (S.fortifyUntil || 0))) { st.crew = u.id; u.manning = st; return true; }
    }
    // Idle, with a site next door and an order to hold: lend a hand.
    if (S.order?.hold || now() < (S.fortifyUntil || 0)) { const s = openSite(u); if (s && dist(u.x, u.y, s.x, s.y) < 16) { s.builders.add(u.id); u.job = { k: 'build', site: s, since: t }; const [sx, sy] = stand(s, u); u.task = A.Building; u.mode = 'fight'; if (dist(u.x, u.y, sx, sy) > 1.8) u.goal = [sx, sy]; else u.goal = null; return true; } }
    if (u.job && u.job.k === 'build' && !isBuilder(u)) u.job = null;
    return false;
  };

  // ---- How a soldier reacts, right now. Returns true when it took over the decision.
  const away = (u, fx, fy, d) => { const dx = u.x - fx, dy = u.y - fy, m = DM.hypot(dx, dy) || 1; u.goal = [clamp(u.x + dx / m * d, 1, L - 1), clamp(u.y + dy / m * d, 1, W - 1)]; u.way = null; u.commit = now() + 0.5; };
  const react = (u, e) => {
    const t = now(); u.fear = Math.max(0, (u.fear || 0) - 0.02 - (inCover(u.x, u.y) ? 0.02 : 0));
    if (u.rank >= 1 || u.officer) { /* officers steady the people around them */ }
    else if (u.fear > 0.05) { let calm = false; around(u.x, u.y, 10, (q) => { if (q.side === u.side && q.rank >= 1 && !q.down) calm = true; }); if (calm) u.fear = Math.max(0, u.fear - 0.025); }
    if (u.suppressed > 0.8) u.fear = Math.min(1, u.fear + 0.012);
    if (e) u.fear = Math.min(1, u.fear + (dist(u.x, u.y, e.x, e.y) < 6 ? 0.015 : 0));
    // Directives from a commander or a language model, while they last.
    const L2 = u.llm; if (L2 && t > L2.until) u.llm = null;
    // Panic: low nerve, high fear. They break and run for the rear, then recover.
    if (t < (u.panicUntil || 0)) { u.task = A.Panicking; u.mode = 'safe'; const h = hqs[u.side]; if (!u.goal) u.goal = [clamp(h.x + dirOf(u.side) * 30, 1, L - 1), clamp(u.y + (rng.next() - 0.5) * 20, 1, W - 1)]; return true; }
    if (u.fear > 0.86 + courage(u) * 0.14 && t > (u.panicCool || 0)) { u.panicUntil = t + 2.2 + rng.next() * 2.5; u.panicCool = u.panicUntil + 14; u.fear = 0.5; u.goal = null; u.holding = false; u.merit -= 0.5; say(`${u.name} panics and runs`, KN[u.side], 'morale', u.x, u.y); return true; }
    // Live grenades, incoming shells and flames: get away, quickly.
    let danger = null, dd = 99;
    for (const n of nades) { if (n.smoke) continue; const left = n.at - t; if (left > 0.15 && left < 1.6) { const d = dist(n.x, n.y, u.x, u.y); if (d < 4.6 && d < dd) { dd = d; danger = [n.x, n.y, 7]; } } }
    for (const h of shells) { if (h.smoke) continue; const left = h.at - t; if (left > 0 && left < (h.mortar ? 1.6 : 3)) { const d = dist(h.x, h.y, u.x, u.y), R = (h.radius || 5) + 2.4; if (d < R && d < dd) { dd = d; danger = [h.x, h.y, R + 3]; u.proneUntil = Math.max(u.proneUntil, t + 1.2); } } }
    for (const b of burns) { const d = dist(b.x, b.y, u.x, u.y); if (d < b.r + 1.3 && d < dd) { dd = d; danger = [b.x, b.y, 6]; } }
    if (danger) { away(u, danger[0], danger[1], danger[2]); u.task = A.Dodging; u.mode = 'safe'; u.fear = Math.min(1, u.fear + 0.03); if (u.stamina > 40) u.roll = 0; return true; }
    // Tiredness builds with the hours; at night, away from the fighting, the exhausted lie down and sleep.
    u.tired = clamp((u.tired || 0) + (u.task === A.Resting ? -0.3 / (DAY * 0.12) : 0.3 / (DAY * 0.8)), 0, 1);
    if (t < (u.restUntil || 0)) { if (u.tired > 0.2 && !e && u.fear < 0.3 && !(u.contact && t - u.contact.t < 10)) { u.task = A.Resting; u.mode = 'safe'; u.goal = null; u.holding = true; u.proneUntil = Math.max(u.proneUntil, t + 0.8); return true; } u.restUntil = 0; }
    else if (u.tired > 0.8 && !e && !isBuilder(u) && u.fear < 0.2 && !(u.contact && t - u.contact.t < 25) && (c.clock().night > 0.5 || u.tired > 0.95)) u.restUntil = t + 99999;
    const dr = u.llm; if (dr) { const r = soldierDirective(u, dr, e); if (r) return true; }
    if (instinctAct(u, e)) return true;
    // A sound with no one in sight: look, take cover, or go and see, depending on nerve and orders.
    const h = u.heard;
    if (h && t - h.t < 2.5 && !e && !(u.contact && t - u.contact.t < 5)) {
      const d = dist(u.x, u.y, h.x, h.y);
      if (d < 20 && h.kind !== 'work') { u.squad.contact = u.squad.contact && t - u.squad.contact.t < 3 ? u.squad.contact : { x: h.x, y: h.y, t: t - 3 }; u.heard = null; }
      else if (d < 45 && courage(u) > 0.55 && !u.squad.order?.hold && u.role !== 'medic' && !isBuilder(u) && u.squad.morale > 50 && u.fear < 0.3 && rng.next() < 0.08) { u.goal = [h.x - (h.x - u.x) * 0.45, h.y - (h.y - u.y) * 0.45]; u.task = A.Scouting; u.pace = 0.8; u.commit = t + 2; u.heard = null; return true; }
    }
    return false;
  };
  const nearestFoe = (u, R) => { let best = null, bd = R; around(u.x, u.y, R, (q) => { if (q.side !== u.side && !q.down) { const d = dist(q.x, q.y, u.x, u.y); if (d < bd) { bd = d; best = q; } } }); return best; };
  const soldierDirective = (u, dr, e) => {
    const t = now(), foe = e || nearestFoe(u, 40), tx = foe ? foe.x : u.contact?.x, ty = foe ? foe.y : u.contact?.y;
    switch (dr.act) {
      case 'charge': if (tx === undefined) return false; u.task = A.Fighting; u.mode = 'fight'; u.fear = Math.max(0, u.fear - 0.05); u.goal = [tx - (tx - u.x) * 0.25, ty - (ty - u.y) * 0.25]; u.commit = t + 1; return true;
      case 'take_cover': { let best = null, bd = 1e9; for (const p of c.candidates(u)) { if (!inCover(p[0], p[1])) continue; const d = dist(p[0], p[1], u.x, u.y) + (tx !== undefined ? -dist(p[0], p[1], tx, ty) * 0.05 : 0); if (d < bd) { bd = d; best = p; } } u.mode = 'safe'; u.task = A['In cover']; u.goal = best && dist(best[0], best[1], u.x, u.y) > 0.6 ? best : null; return true; }
      case 'retreat': { const h = hqs[u.side]; u.mode = 'safe'; u.task = A.Retreating; if (!u.goal) u.goal = [clamp(u.x - dirOf(u.side) * 18, 1, L - 1), clamp(u.y + (h.y - u.y) * 0.1, 1, W - 1)]; return true; }
      case 'suppress': u.llmSup = t + 6; return false;
      case 'aid': return chores(u, e, false);
      case 'hold': u.goal = null; u.mode = 'fight'; u.task = A.Holding; u.holding = true; return true;
      case 'flank': { if (tx === undefined) return false; const side = u.id % 2 ? 1 : -1, px = -(ty - u.y), py = tx - u.x, m = DM.hypot(px, py) || 1; u.goal = [clamp(tx + px / m * 14 * side, 1, L - 1), clamp(ty + py / m * 14 * side, 1, W - 1)]; u.task = A.Flanking; u.mode = 'fight'; u.pace = 0.85; return true; }
      case 'scavenge': { const n = nodeNear(u, ['cache', 'scrap', 'wood'], 40); if (n) { u.goal = [n.x, n.y]; u.task = A.Looting; if (dist(u.x, u.y, n.x, n.y) < 1.6 && n.kind === 'cache') { const take = Math.min(n.amount, 6); n.amount -= take; u.ammoMags = Math.min(u.w.mags, u.ammoMags + 1); teams[u.side].supply += take; if (n.amount < 1) ev.push(['nodeGone', t, n.id]); } return true; } return false; }
      case 'follow': { const o = u.squad.members.find((m) => m.officer && !m.down); if (o && dist(o.x, o.y, u.x, u.y) > 4) { u.goal = [o.x, o.y]; u.task = A.Regrouping; return true; } return false; }
      default: return false;
    }
  };

  // ---- Structures at work.
  const shooter = (side) => ({ id: -1, side, x: 0, y: 0, vx: 0, vy: 0, aim: 78, composure: 75, anticipation: 70, pose: POSE.AIM, suppressed: 0, recoil: 0, kills: 0, merit: 0, squad: null, w: WEAPONS.lmg, noShotNoise: true, nest: true });
  const stepStructs = () => {
    const tk = tickNo(), t = now();
    for (const st of structs) {
      if (!st.alive) continue; const T = teams[st.side], dir = dirOf(st.side);
      if (st.type === 'mg_nest') {
        if (st.crew !== null && (!alive(soldiers[st.crew]) || soldiers[st.crew].manning !== st)) st.crew = null;
        st.cool = Math.max(0, st.cool - DT); st.heat = Math.max(0, st.heat - DT * 0.25);
        if (st.cool <= 0 && st.heat < 1 && T.supply > 3 && !c.truce?.() && tk % 3 === (st.id % 3)) {
          let target = null, bd = 1e9; around(st.x, st.y, 22, (q) => { if (q.side === st.side || q.down) return; const d = dist(q.x, q.y, st.x, st.y); if (d < bd && d < 20 && lineClear(st.x, st.y, 1.4, q.x, q.y, 1.2)) { bd = d; target = q; } });
          if (target) { const crewed = st.crew !== null, sh = st.sh || (st.sh = shooter(st.side)); sh.x = st.x; sh.y = st.y; sh.aim = crewed ? 86 : 62; sh.composure = crewed ? 80 : 55; for (let i = 0; i < (crewed ? 2 : 1); i++) { launch(sh, target, 1.1, WEAPONS.lmg); T.supply -= 0.03; } st.cool = crewed ? 0.1 : 0.2; st.heat += 0.03; st.shots++; if (st.heat >= 1) st.cool = 2.6; target.suppressed = Math.max(target.suppressed, 1); noise(st.x, st.y, 50, st.side, 'shot'); }
        }
      } else if (st.type === 'watchtower' && tk % 20 === st.id % 20) {
        const seen = []; around(st.x, st.y, 46, (q) => { if (q.side !== st.side && !q.down && seen.length < 4 && dist(q.x, q.y, st.x, st.y) < 44 && lineClear(st.x, st.y, 6.6, q.x, q.y, 1.2)) seen.push(q); });
        if (seen.length) for (const S of T.squads) { const cc = centroid(S); if (cc && dist(cc[0], cc[1], st.x, st.y) < 50) S.contact = { x: seen[0].x, y: seen[0].y, t }; }
      } else if ((st.type === 'depot' || st.type === 'cache') && tk % 30 === st.id % 30) {
        // Soldiers draw from the stock here. The stock itself arrives physically, by truck, from the headquarters'
        // materiel (see stepConvoys): nothing is teleported forward, so a cut supply line empties the front.
        const mat = T.materiel;
        around(st.x, st.y, st.type === 'cache' ? 6 : 7, (q) => {
          if (q.side !== st.side || q.down || !q.armed || q.w.id === 0) return;
          if (q.ammoMags < q.w.mags / 2) {
            if (st.store && st.store.ammo >= 1) { st.store.ammo -= 1; q.ammoMags = q.w.mags; q.ammo = q.w.mag; }
            else if (!mat && T.supply > 2) { q.ammoMags = q.w.mags; q.ammo = q.w.mag; T.supply -= 0.6; } // no civilian economy: the old open supply
            q.merit += 0.05;
          }
          if (q.carry && q.job?.k !== 'deposit' && dist(q.x, q.y, st.x, st.y) < 4) { deposit(q); }
        });
      } else if (st.type === 'aid_post' && tk % 10 === st.id % 10) {
        around(st.x, st.y, 8, (q) => { if (q.side === st.side && !q.down && q.hp < 100) { q.hp = Math.min(100, q.hp + 1.1); q.fear = Math.max(0, (q.fear || 0) - 0.02); } });
        for (const q of wounded) if (q.side === st.side && dist(q.x, q.y, st.x, st.y) < 8) { q.postT = (q.postT || 0) + 0.33; if (q.postT >= 3) { q.postT = 0; c.revive(q, { revives: 0, merit: 0, squad: q.squad }); } }
      }
    }
    // Wire: slows and scratches whoever crosses it. Enemy fire and blasts cut it.
    for (const w of wires) if (w.alive && w.hp <= 0) { w.alive = false; ev.push(['wireGone', t, w.id]); }
  };
  const wireSlow = (u) => { const dw = liq.depthAt(u.x, u.y), ls = dw > 0.8 ? 0.4 : dw > 0.3 ? 0.65 : 1; for (const w of wires) if (w.alive && w.side !== u.side && Math.abs(u.x - w.x) < w.hx && Math.abs(u.y - w.y) < w.hy) { if (tickNo() % 45 === u.id % 45) { damage(u, 1.5); w.hp -= 6; } return Math.min(0.4, ls); } return ls; };
  const damage = (u, n) => c.damage(u, n, null);
  const cutWire = (x, y, r, n) => { for (const w of wires) if (w.alive && Math.abs(w.x - x) < w.hx + r && Math.abs(w.y - y) < w.hy + r) w.hp -= n; };

  // ---- Command-level reactions: a squad in trouble asks for help, and someone answers.
  const stepCommand = () => {
    if (tickNo() % 90 !== 17) return;
    for (const T of teams) {
      const me = T.side; let weakest = null;
      for (const S of T.squads) { const cc = centroid(S); if (!cc || !S.contact || now() - S.contact.t > 6) continue; const strength = cc[2] / c.squadSize, foes = (() => { let n = 0; around(S.contact.x, S.contact.y, 14, (q) => { if (q.side !== me && !q.down) n++; }); return n; })(); S.foes = foes; if ((S.morale < 45 || foes > cc[2] * 1.8) && (!weakest || strength < weakest.str)) weakest = { S, str: strength, cc }; }
      if (!weakest || now() < (T.nextHelp || 0)) continue;
      let helper = null, hd = 110; for (const S of T.squads) { if (S === weakest.S || !S.alive || S.morale < 55 || t0(S) < 5 || (S.contact && now() - S.contact.t < 6) || now() < S.brokenUntil) continue; const cc = centroid(S); if (!cc) continue; const d = dist(cc[0], cc[1], weakest.cc[0], weakest.cc[1]); if (d < hd) { hd = d; helper = S; } }
      if (helper) { T.nextHelp = now() + 24; helper.llm = null; helper.help = { x: weakest.cc[0] - dirOf(me) * 6, y: weakest.cc[1], until: now() + 26, for: weakest.S.name }; say(`${weakest.S.name} calls for help: ${helper.name} moves to support`, KN[me], 'order', weakest.cc[0], weakest.cc[1]); }
    }
  };
  const t0 = (S) => S.alive || 0;
  // Where a squad is headed when something other than its standing order is steering it.
  const destFor = (S) => {
    const t = now(); if (S.help && t < S.help.until) return { x: S.help.x, y: S.help.y, r: 8 };
    const l = S.llm; if (!l || t > l.until) return null;
    switch (l.act) { case 'hold': case 'fortify': case 'ambush': case 'gather': return { x: l.x, y: l.y, r: 7, hold: true }; case 'advance': case 'support': case 'assault': return { x: l.tx, y: l.ty, r: 9 }; case 'flank_left': case 'flank_right': return { x: l.tx, y: l.ty, r: 8, flank: true }; case 'fall_back': return { x: l.tx, y: l.ty, r: 9, hold: true }; default: return null; }
  };

  // ---- Advice. Anything can decide; here it is only checked and applied. Each request names who is asking,
  // and a few facts about their situation. Each answer is an action from a fixed list, a short reason, and a time to live.
  const compass = (side, dx, dy) => { const f = dx * dirOf(side), l = dy * dirOf(side) * (side ? -1 : 1) * -1; return Math.abs(f) > Math.abs(dy) ? (f > 0 ? 'ahead' : 'behind') : (dy * (side ? -1 : 1) < 0 ? 'left' : 'right'); void l; };
  const squadFacts = (S) => {
    const cc = centroid(S); if (!cc) return null; const me = S.side, T = teams[me]; let hp = 0, low = 0, men = 0, fear = 0, pio = 0; for (const u of S.members) if (!u.down) { men++; hp += u.hp; fear += u.fear || 0; if (isBuilder(u)) pio++; const mag = u.w.mag || 1; if (u.ammo + (u.ammoMags === 99 ? 9 : u.ammoMags) * mag <= mag * 0.5) low++; }
    let foes = 0, near = 99; if (S.contact && now() - S.contact.t < 8) { around(S.contact.x, S.contact.y, 16, (q) => { if (q.side !== me && !q.down) foes++; }); near = dist(cc[0], cc[1], S.contact.x, S.contact.y); }
    const obj = objectives.filter((o) => o.kind === 'point').sort((a, b) => dist(a.x, a.y, cc[0], cc[1]) - dist(b.x, b.y, cc[0], cc[1]))[0];
    const friends = (() => { let n = 0; around(cc[0], cc[1], 20, (q) => { if (q.side === me && !q.down && q.squad !== S) n++; }); return n; })();
    return { side: me, name: S.name, type: S.kind, alive: men, size: c.squadSize, morale: Math.round(S.morale), health: Math.round(hp / Math.max(1, men)), ammoLow: Math.round(low / Math.max(1, men) * 100), fear: Math.round(fear / Math.max(1, men) * 100), foes, foeDist: near > 90 ? null : Math.round(near), foeDir: S.contact && near < 90 ? compass(me, S.contact.x - cc[0], S.contact.y - cc[1]) : null, friends, order: S.order ? (S.order.hold ? 'hold' : S.order.flank ? 'flank' : S.order.assault ? 'assault' : 'advance') : 'none', objective: obj ? { name: obj.name, owner: obj.owner === me ? 'ours' : obj.owner < 0 ? 'neutral' : 'enemy', dist: Math.round(dist(obj.x, obj.y, cc[0], cc[1])) } : null, forts: nearFort(me, cc[0], cc[1], 30), pioneers: pio, wood: Math.round(T.wood), scrap: Math.round(T.scrap), broken: now() < S.brokenUntil, t: Math.round(now()) };
  };
  const generalFacts = (T) => { const me = T.side, E = teams[1 - me], all = objectives.filter((o) => o.kind === 'point'); return { side: me, tickets: T.tickets, enemyTickets: E.tickets, held: all.filter((o) => o.owner === me).length, lost: all.filter((o) => o.owner === 1 - me).length, total: all.length, morale: Math.round(T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length), posture: T.posture, supply: Math.round(T.supply), ordnance: Math.round(T.ordnance ?? 0), wood: Math.round(T.wood), scrap: Math.round(T.scrap), forts: T.fort, lanes: lanes.map((l) => [l.id + 1, l.str[me], l.str[1 - me]]), t: Math.round(now()), builds: BUILD_KEYS }; };
  const soldierFacts = (u) => { const foe = nearestFoe(u, 40), S = u.squad; let friends = 0, foes = 0; around(u.x, u.y, 14, (q) => { if (q.down) return; if (q.side === u.side) friends++; else foes++; }); return { side: u.side, name: u.name, role: u.role, rank: c.RANK_SHORT[u.rank], hp: Math.round(u.hp), ammo: u.ammo, mags: u.ammoMags === 99 ? 9 : u.ammoMags, fear: Math.round((u.fear || 0) * 100), cover: inCover(u.x, u.y), friends, foes, foeDist: foe ? Math.round(dist(foe.x, foe.y, u.x, u.y)) : null, foeDir: foe ? compass(u.side, foe.x - u.x, foe.y - u.y) : null, squadMorale: Math.round(S.morale), task: c.ACTIONS[u.task] || 'Advancing', carrying: u.carry?.kind || null, t: Math.round(now()) }; };
  const wants = () => {
    if (!llmOn || tickNo() % 30 !== 5) return; const t = now(); for (const [k, r] of reqs) if (t - r.t > 14) reqs.delete(k);
    const push = (kind, key, side, prio, facts, allowed) => { if (reqs.size > 36 || reqs.has(key) || !facts) return; reqs.set(key, { id: nextReq++, kind, key, side, prio, t, facts, allowed }); };
    for (const T of teams) { if (t >= T.llmNextGen) { T.llmNextGen = t + 24; push('general', `g${T.side}`, T.side, 4, generalFacts(T), { postures: GENERAL_POSTURES, builds: BUILD_KEYS, lanes: lanes.length }); } }
    for (const T of teams) for (const S of T.squads) { if (!S.alive) continue; const hot = S.contact && t - S.contact.t < 8, gap = t - (S.llmAt || -99), every = hot ? 8 : S.morale < 50 ? 10 : 20; if (gap < every || S.llmPending) continue; const f = squadFacts(S); push('squad', `s${S.side}:${S.id}`, S.side, (hot ? 3 : 1) + (S.morale < 50 ? 1 : 0) + gap / 40, f, SQUAD_ACTS); }
    for (const T of teams) for (const S of T.squads) { for (const u of S.members) { if (u.down || !(featured.has(u.id) || (u.officer && S.contact && t - S.contact.t < 5 && S.id % 3 === Math.floor(t / 10) % 3))) continue; if (t - (u.llmAt || -99) < 7) continue; push('soldier', `u${u.id}`, u.side, featured.has(u.id) ? 6 : 2, soldierFacts(u), SOLDIER_ACTS); } }
  };
  const poll = (n = 2) => { const list = [...reqs.values()].filter((r) => !r.sent).sort((a, b) => b.prio - a.prio).slice(0, n); for (const r of list) { r.sent = true; if (r.kind === 'squad') { const S = teams[r.side].squads[+r.key.split(':')[1]]; if (S) { S.llmPending = true; S.llmAt = now(); } } if (r.kind === 'soldier') { const u = soldiers[+r.key.slice(1)]; if (u) u.llmAt = now(); } } return list; };
  const directive = (res) => {
    const t = now(), req = reqs.get(res.key); if (req) reqs.delete(res.key); const why = String(res.why || '').slice(0, 90), tag = res.model ? ` [${res.model.split(':')[0].split('/').pop()}${res.ms ? ` ${res.ms}ms` : ''}]` : '';
    let applied = false, who = '', side = res.side ?? req?.side ?? 0;
    if (res.kind === 'squad') {
      const S = teams[side]?.squads[+String(res.key).split(':')[1]]; if (S) S.llmPending = false; if (!S || !S.alive || !SQUAD_ACTS.includes(res.act)) return false;
      const cc = centroid(S), dir = dirOf(side), lv = (side ? 1 : -1); who = S.name; if (!cc) return false;
      const l = { act: res.act, why, until: t + 24, x: cc[0], y: cc[1], tx: cc[0], ty: cc[1] };
      if (res.act === 'advance') { l.tx = clamp(cc[0] + dir * 22, 4, L - 4); }
      else if (res.act === 'flank_left' || res.act === 'flank_right') { const sgn = (res.act === 'flank_left' ? lv : -lv); l.tx = clamp(cc[0] + dir * 14, 4, L - 4); l.ty = clamp(cc[1] + sgn * 42, 4, W - 4); }
      else if (res.act === 'fall_back') { const f = structs.filter((s) => s.alive && s.side === side && ['bunker', 'depot', 'aid_post', 'mg_nest'].includes(s.type)).sort((a, b) => dist(a.x, a.y, cc[0], cc[1]) - dist(b.x, b.y, cc[0], cc[1]))[0]; l.tx = f ? f.x - dir * 4 : clamp(cc[0] - dir * 34, 4, L - 4); l.ty = f ? f.y : cc[1]; }
      else if (res.act === 'support') { let best = null, bd = 120; for (const o of teams[side].squads) { if (o === S || !o.contact || t - o.contact.t > 8) continue; const c2 = centroid(o); if (!c2) continue; const d = dist(c2[0], c2[1], cc[0], cc[1]); if (d < bd) { bd = d; best = c2; } } if (!best) return false; l.tx = best[0] - dir * 5; l.ty = best[1]; }
      else if (res.act === 'assault') { const o = objectives.filter((q) => q.kind === 'point' && q.owner !== side).sort((a, b) => dist(a.x, a.y, cc[0], cc[1]) - dist(b.x, b.y, cc[0], cc[1]))[0]; if (!o) return false; l.tx = o.x; l.ty = o.y; l.r = 12; }
      else if (res.act === 'fortify') S.fortifyUntil = t + 30; else if (res.act === 'gather') S.gatherUntil = t + 30; else if (res.act === 'ambush') { for (const u of S.members) u.ambushUntil = t + 20; }
      S.llm = l; applied = true;
    } else if (res.kind === 'soldier') {
      const u = soldiers[+String(res.key).slice(1)]; if (!u || u.down || !SOLDIER_ACTS.includes(res.act)) return false; who = u.name; u.llm = { act: res.act, why, until: t + 9 }; u.commit = 0; applied = true; side = u.side;
    } else if (res.kind === 'general') {
      const T = teams[side]; if (!T) return false; who = `${SN[side]} command`; const g = { why, until: t + 40 }; if (GENERAL_POSTURES.includes(res.posture)) g.posture = res.posture; if (BUILD_KEYS.includes(res.build)) g.build = res.build; const f = Number(res.focus); if (Number.isFinite(f) && f >= 1 && f <= lanes.length) g.focus = Math.round(f) - 1; if (!g.posture && !g.build && g.focus === undefined) return false;
      // The chain of command: while a President's directive is in force, the field adviser may only fill in what the President
      // left open (what to build, where to focus); it never overrules the President's posture or focus. (It used to replace the
      // directive outright, so the general followed the field adviser's posture instead of the President's.)
      const P0 = T.llmGen; if (P0?.pres && t < P0.until) { if (P0.posture) delete g.posture; if (P0.focus !== undefined) delete g.focus; if (!g.build && g.focus === undefined && !g.posture) return false; T.llmGen = { ...P0, ...g, pres: true, until: P0.until, why: P0.why }; } else T.llmGen = g; applied = true; res.act = [g.posture, g.build && `build ${g.build}`, g.focus !== undefined && `sector ${g.focus + 1}`].filter(Boolean).join(', ');
    }
    if (!applied) return false;
    directiveLog.push({ t, res: { kind: res.kind, key: res.key, side, act: res.act, why: res.why, posture: res.posture, build: res.build, focus: res.focus, model: res.model, ms: res.ms, mock: res.mock } });
    const entry = { t: Math.round(t * 10) / 10, kind: res.kind, side, who, act: res.act, why, ms: res.ms || 0, model: res.model || '', mock: !!res.mock }; aiLog.push(entry); if (aiLog.length > 400) aiLog.shift(); ev.push(['ai', t, entry]);
    if (res.kind !== 'soldier' || featured.has(+String(res.key).slice(1))) say(`${who}: ${res.act}${why ? ` — ${why}` : ''}${res.mock ? '' : tag}`, KN[side], 'ai');
    return true;
  };
  const fail = (key) => { const req = reqs.get(key); reqs.delete(key); if (key[0] === 's' && key[1] !== undefined && key.includes(':')) { const S = teams[+key[1]]?.squads[+key.split(':')[1]]; if (S) S.llmPending = false; } return req; };

  // ---- The colony. Pheromone trails (danger, death, rally, supply) soak into the ground and fade; a colony net reads the
  // whole army and broadcasts drives; each soldier's instinct net reads themselves, the drives and the trails underfoot.
  // The colony also learns inside a battle: behaviours that keep soldiers alive and get things done are favoured.
  const PS = 8, PW = Math.ceil(L / PS) + 1, PH = Math.ceil(W / PS) + 1, BEH = 7, brainsOf = c.brains || [null, null];
  const phNew = () => ({ danger: new Float32Array(PW * PH), death: new Float32Array(PW * PH), rally: new Float32Array(PW * PH), supply: new Float32Array(PW * PH) });
  const prior = (side) => { const m = (c.campaign?.memory || []).filter((q) => q.colony?.[side]).at(-1); return m ? m.colony[side] : null; };
  for (const T of teams) T.col = { ph: phNew(), drives: [0, 0, 0, 0, 0, 0], hand: [0, 0, 0, 0, 0, 0], bias: prior(T.side)?.slice() || new Array(BEH).fill(0), exposure: new Array(BEH).fill(0), deaths: new Array(BEH).fill(0), kills: new Array(BEH).fill(0), work: new Array(BEH).fill(0), recentDeaths: 0, fit: new Array(BEH).fill(0), net: [0, 0] };
  const pcell = (x, y) => clamp(Math.floor(x / PS), 0, PW - 1) + clamp(Math.floor(y / PS), 0, PH - 1) * PW;
  const mark = (side, kind, x, y, v) => { const a = teams[side].col.ph[kind], i = pcell(x, y); a[i] = Math.min(4, a[i] + v); };
  const trail = (side, kind, x, y) => teams[side].col.ph[kind][pcell(x, y)];
  const trailGrad = (side, kind, x, y) => { const a = teams[side].col.ph[kind], g = (dx, dy) => a[pcell(x + dx * PS, y + dy * PS)]; return [g(1, 0) - g(-1, 0), g(0, 1) - g(0, -1)]; };
  const behOf = (u) => { const k = u.task; if (u.job) return 2; if (k === A.Retreating || k === A.Panicking || k === A.Dodging) return 5; if (k === A.Aiding || k === A.Medic) return 3; if (k === A.Flanking) return 4; if (k === A.Scouting || k === A.Sniping) return 6; if (k === A['Digging in'] || k === A['In cover'] || k === A.Holding) return 1; return 0; };
  const colonyTick = () => {
    const t = now();
    for (const T of teams) {
      const C = T.col, tk = tickNo();
      for (const k of ['danger', 'death', 'rally', 'supply']) { const a = C.ph[k], f = k === 'death' ? 0.995 : 0.97; for (let i = 0; i < a.length; i++) a[i] *= f; }
      if (tk % 60 === 0) for (const k of ['danger', 'rally', 'supply']) { const a = C.ph[k], b = new Float32Array(a); for (let y = 1; y < PH - 1; y++) for (let x = 1; x < PW - 1; x++) { const i = x + y * PW; a[i] = b[i] * 0.7 + (b[i - 1] + b[i + 1] + b[i - PW] + b[i + PW]) * 0.075; } }
      let n = 0, fear = 0; for (const u of soldiers) if (u.side === T.side && !u.down) { n++; fear += u.fear || 0; C.exposure[behOf(u)]++; if (u.officer || u.rank >= 1) mark(T.side, 'rally', u.x, u.y, 0.05); }
      const E = teams[1 - T.side], all = objectives.filter((o) => o.kind === 'point'), held = all.filter((o) => o.owner === T.side).length, morale = T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length / 100;
      let ownS = 0, foeS = 0; for (const l of lanes) { ownS += l.str[T.side]; foeS += l.str[1 - T.side]; }
      const tr = structs.filter((s) => s.side === T.side && s.type === 'trench' && s.alive), integ = tr.length ? tr.reduce((a, s) => a + s.integrity, 0) / tr.length : 0.5, unburied = corpses.filter((q) => q.side === T.side).length;
      const f = [morale, n ? fear / n : 0, clamp(C.recentDeaths / 20, 0, 1), clamp(T.supply / 300, 0, 1), clamp((T.wood + T.scrap) / 200, 0, 1), clamp(T.fort / 20, 0, 1), clamp((T.tickets - E.tickets) / 300, -1, 1), clamp((foeS - ownS) / Math.max(10, ownS + foeS), -1, 1), all.length ? held / all.length : 0, integ, clamp(unburied / 10, 0, 1), clamp(t / 900, 0, 1)];
      // The hand-written baseline: confident armies press, frightened ones dig in, rich ones build, battered ones tend wounds.
      const h = C.hand; h[0] = clamp((morale - 0.5) * 0.9 + f[6] * 0.3 - f[1] * 0.5, -1, 1); h[1] = clamp(f[1] * 0.9 + f[2] * 0.6 + f[7] * 0.4 - morale * 0.3, -1, 1); h[2] = clamp(f[4] * 0.8 + (1 - f[5]) * 0.3 - f[7] * 0.3, -1, 1); h[3] = clamp(0.3 + (0.5 - f[1]) * 0.5, -1, 1); h[4] = clamp(f[2] * 0.8 + f[10] * 0.4, -1, 1); h[5] = clamp(f[3] * 0.5 + f[4] * 0.3, -1, 1);
      const th = brainsOf[T.side], net = th ? colonyScores(th, f) : [0, 0, 0, 0, 0, 0]; C.net[0] = net.reduce((a, v) => a + Math.abs(v), 0); for (let i = 0; i < 6; i++) C.drives[i] = clamp(h[i] + net[i], -1, 1);
      C.recentDeaths *= 0.9;
      // Learning: which behaviours kept people alive and got things done? Favour them a little, and let the rest fade.
      if (tk % 300 === 0) {
        const fit = C.exposure.map((e, i) => (e > 150 ? (C.kills[i] * 1 + C.work[i] * 0.5 - C.deaths[i] * 3) / e * 100 : null)), ok = fit.filter((v) => v !== null), mean = ok.length ? ok.reduce((a, v) => a + v, 0) / ok.length : 0;
        for (let i = 0; i < BEH; i++) { if (fit[i] !== null) { C.fit[i] = fit[i]; C.bias[i] = clamp(C.bias[i] * 0.99 + clamp((fit[i] - mean) * 0.04, -0.05, 0.05), -0.5, 0.5); } C.exposure[i] *= 0.5; C.deaths[i] *= 0.5; C.kills[i] *= 0.5; C.work[i] *= 0.5; }
      }
    }
  };
  // What this soldier's instinct says right now: [fight, shelter, work, aid, flank, withdraw, scout].
  const instinct = (u, e) => {
    const t = now(); if (u.ins && t - u.insT < 0.7) return u.ins; const T = teams[u.side], C = T.col, d = C.drives, cover = inCover(u.x, u.y) ? 1 : 0;
    let fr = 0, fo = 0; around(u.x, u.y, 14, (q) => { if (q.down) return; if (q.side === u.side) fr++; else fo++; });
    const f = [u.hp / 100, u.ammo / Math.max(1, u.w.mag), u.fear || 0, cover, clamp(fo / 6, 0, 1), clamp(fr / 8, 0, 1), isBuilder(u) ? 1 : 0, clamp(trail(u.side, 'danger', u.x, u.y) / 2, 0, 1), clamp(trail(u.side, 'rally', u.x, u.y) / 2, 0, 1), clamp(trail(u.side, 'supply', u.x, u.y) / 2, 0, 1), d[0], d[1], d[2], d[4]];
    const hand = [d[0] * 0.5 + (fo < fr ? 0.15 : -0.15) - f[2] * 0.4, d[1] * 0.5 + f[2] * 0.6 + f[7] * 0.3 - cover * 0.2, d[2] * 0.6 * (isBuilder(u) ? 1 : 0.3), d[4] * 0.7, d[0] * 0.3 + courage(u) * 0.2 - 0.2, f[2] * 0.7 + (f[0] < 0.35 ? 0.5 : 0) + d[1] * 0.3 - d[0] * 0.2 + f[7] * 0.3, (u.role === 'scout' ? 0.6 : 0) - 0.2];
    const th = brainsOf[u.side], net = th ? instinctScores(th, f) : null, out = hand.map((v, i) => clamp(v + (net ? net[i] : 0) + C.bias[i], -1.5, 1.5));
    u.ins = out; u.insT = t; return out;
  };
  const instinctAct = (u, e) => {
    const o = instinct(u, e), t = now(), foe = e || nearestFoe(u, 20); u.beh = behOf(u);
    if (o[5] > 0.8 && (foe || u.fear > 0.4) && !isBuilder(u)) { const g = trailGrad(u.side, 'danger', u.x, u.y), m = DM.hypot(g[0], g[1]) || 1; u.goal = [clamp(u.x - g[0] / m * 14 - dirOf(u.side) * 6, 1, L - 1), clamp(u.y - g[1] / m * 14, 1, W - 1)]; u.mode = 'safe'; u.task = A.Retreating; u.commit = t + 1; u.beh = 5; return true; }
    if (o[1] > 0.6 && !inCover(u.x, u.y) && (foe || u.suppressed > 0.5) && !u.job) { u.beh = 1; return soldierDirective(u, { act: 'take_cover' }, e); }
    if (o[4] > 0.7 && foe && u.fear < 0.4 && !isBuilder(u) && u.role !== 'medic') { u.beh = 4; return soldierDirective(u, { act: 'flank' }, e); }
    if (o[0] > 0.8 && foe && dist(foe.x, foe.y, u.x, u.y) < 14 && u.fear < 0.3 && u.hp > 50) { u.beh = 0; return soldierDirective(u, { act: 'charge' }, e); }
    return false;
  };
  // ---- Earthworks. Trenches are carved into the ground and slump with weather and shelling; the dead lie where they fell
  // and foul them; pioneers clear bodies and re-dig. Tunnels run underground between two portals, hide whoever uses
  // them, and can be hit from above or found by the enemy and then come down on the people inside.
  const tunnels = [];
  const trenchOf = (x, y, side) => { for (const s of structs) if (s.alive && s.type === 'trench' && (side === undefined || s.side === side) && Math.abs(s.x - x) < 1.1 && Math.abs(s.y - y) < s.hy + 0.3) return s; return null; };
  const onCorpse = (q) => {
    if (corpses.length >= 120) { const o = corpses.shift(); ev.push(['buried', now(), o.id]); }
    const cp = { id: nextCorpse++, x: q.x, y: q.y, side: q.side, t: now(), yaw: Math.round(rng.next() * 628) / 100 }; corpses.push(cp); q.corpse = cp;
    ev.push(['corpse', now(), cp.id, Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10, q.side, cp.yaw]);
  };
  const burn = (cp) => { const i = corpses.indexOf(cp); if (i >= 0) corpses.splice(i, 1); ev.push(['buried', now(), cp.id]); };
  // Night: flares light up the ground where there is contact; light decides how far anyone can see.
  const stepFlares = () => {
    if (tickNo() % 30 !== 7) return; const t = now(), clk = c.clock();
    for (let i = flares.length - 1; i >= 0; i--) if (t > flares[i].until) flares.splice(i, 1);
    if (clk.light > 0.5) return;
    for (const T of teams) { if (t < (T.nextFlare || 0) || T.supply < 10 || (T.ordnance ?? 0) < 1) continue; for (const S of T.squads) { const k = S.contact; if (k && t - k.t < 4 && S.alive) { T.supply -= 4; T.ordnance -= 1; T.nextFlare = t + 20; flares.push({ x: k.x, y: k.y, side: T.side, until: t + 14 }); ev.push(['flare', t, Math.round(k.x), Math.round(k.y), t + 14]); say(`${SN[T.side]} fires a flare over sector ${laneOf(k.y) + 1}`, KN[T.side], 'battle', k.x, k.y); break; } } }
  };
  const vis = (u) => { const clk = c.clock(); let l = clk.light; if (l < 1 && flares.length) for (const f of flares) if (dist(f.x, f.y, u.x, u.y) < 48) { l = 1; break; } return 0.5 + 0.5 * l; };
  const stepEarth = () => {
    const tk = tickNo(), t = now();
    // Fresh crater rims slide back toward the angle of repose for a minute and a half; rain makes the soil give more.
    if (tk % 90 === 45) { const wet = c.weather?.() || 0; for (let i = fresh.length - 1; i >= 0; i--) { const q = fresh[i]; if (t - q.t > 90) { fresh.splice(i, 1); continue; } const R = q.r * 1.8; deform('slump', q.x - R, q.y - R, q.x + R, q.y + R, wet > 0.3 ? 0.45 : 0.8); } }
    if (tk % 30 === 0) {
      for (const cp of corpses.slice()) { if (t - cp.t > 360) { burn(cp); continue; } around(cp.x, cp.y, 8, (q) => { if (q.side === cp.side && !q.down) q.fear = Math.min(1, (q.fear || 0) + 0.008); }); }
      for (const s of structs) {
        if (!s.alive || s.type !== 'trench') continue;
        const T = teams[s.side]; let bodies = 0; for (const cp of corpses) if (Math.abs(cp.x - s.x) < 1.4 && Math.abs(cp.y - s.y) < s.hy + 0.5) bodies++; s.bodies = bodies; s.flood = (liq.depthAt(s.x, s.y) + liq.depthAt(s.x, s.y - s.hy * 0.6) + liq.depthAt(s.x, s.y + s.hy * 0.6)) / 3; if (s.flood > 0.15) { s.integrity = clamp(s.integrity - 0.0015, 0, 1); s.fouled = clamp(s.fouled + 0.004, 0, 1); }
        s.fouled = clamp(s.fouled + bodies * 0.012 - 0.0015, 0, 1); s.integrity = clamp(s.integrity - 0.0006 - (c.weather?.() || 0) * 0.0012, 0, 1);
        if (s.integrity < s.slump - 0.15) { s.slump = s.integrity; deform('trench', s.x, s.y - s.hy + 0.5, s.x, s.y + s.hy - 0.5, 0.7, -0.16); }
        if (s.fouled > 0.3) around(s.x, s.y, s.hy + 1, (q) => { if (q.side === s.side && Math.abs(q.x - s.x) < 1.2 && Math.abs(q.y - s.y) < s.hy + 0.4) { q.hp = Math.max(25, q.hp - 0.8 * s.fouled); q.fear = Math.min(1, (q.fear || 0) + 0.015); } });
        void T;
      }
    }
    for (let i = tunnels.length - 1; i >= 0; i--) {
      const tn = tunnels[i]; if (tn.state !== 'open') { if (t - tn.collapsedAt > 60) tunnels.splice(i, 1); continue; }
      for (let k = tn.occ.length - 1; k >= 0; k--) { const o = tn.occ[k]; if (t >= o.t1) { tn.occ.splice(k, 1); const u = o.u; if (!u.inTruck) continue; u.inTruck = null; u.down = false; u.x = clamp(tn.b[0] + (rng.next() - 0.5) * 3, 1, L - 1); u.y = clamp(tn.b[1] + (rng.next() - 0.5) * 3, 1, W - 1); u.vx = u.vy = 0; u.goal = null; u.think = 0.05; u.fear = 0; u.pose = POSE.RUN; if (!tn.used) { tn.used = true; say(`${SN[tn.side]} troops emerge from a tunnel behind the lines`, KN[tn.side], 'highlight', tn.b[0], tn.b[1]); } } }
      if (tk % 30 === 0) {
        tn.integrity = clamp(tn.integrity - 0.0004 - (c.weather?.() || 0) * 0.0008 - Math.max(0, tn.occ.length - 12) * 0.01, 0, 1);
        for (const p of [tn.a, tn.b]) around(p[0], p[1], 5, (q) => { if (q.side !== tn.side && !q.down && dist(q.x, q.y, p[0], p[1]) < 3.5) { tn.integrity -= 0.06; if (!tn.found) { tn.found = true; say(`${SN[1 - tn.side]} soldiers find a tunnel mouth`, KN[1 - tn.side], 'battle', p[0], p[1]); } } });
        if (tn.integrity <= 0) collapse(tn);
      }
    }
  };
  const collapse = (tn) => {
    tn.state = 'collapsed'; tn.collapsedAt = now(); let dead = 0;
    for (const o of tn.occ) { const u = o.u, f = clamp(1 - (o.t1 - now()) / Math.max(1, o.t1 - o.t0), 0, 1); if (!u.inTruck) continue; u.inTruck = null; u.down = false; u.x = tn.a[0] + (tn.b[0] - tn.a[0]) * f; u.y = tn.a[1] + (tn.b[1] - tn.a[1]) * f; u.hp = 0; c.damage(u, 999, null); dead++; }
    tn.occ.length = 0; deform('trench', tn.a[0], tn.a[1], tn.b[0], tn.b[1], 1.5, 0.45);
    ev.push(['collapse', now(), tn.id, tn.a[0], tn.a[1], tn.b[0], tn.b[1]]);
    say(`${SN[tn.side]} tunnel collapses${dead ? ` with ${dead} men inside` : ''}!`, KN[tn.side], 'highlight', (tn.a[0] + tn.b[0]) / 2, (tn.a[1] + tn.b[1]) / 2);
    const T = teams[tn.side]; T.lost.push({ type: 'tunnel', x: tn.a[0], y: tn.a[1], t: now() }); if (T.lost.length > 8) T.lost.shift();
  };
  const tunnelHit = (x, y, power) => {
    for (const tn of tunnels) { if (tn.state !== 'open') continue; const dx = tn.b[0] - tn.a[0], dy = tn.b[1] - tn.a[1], q = clamp(((x - tn.a[0]) * dx + (y - tn.a[1]) * dy) / (dx * dx + dy * dy), 0, 1), d = dist(x, y, tn.a[0] + dx * q, tn.a[1] + dy * q); if (d < 5) { tn.integrity -= power / 220 * (1 - d / 6); if (tn.integrity <= 0) collapse(tn); } }
  };
  const tunnelUse = (u, dest) => {
    if (u.role === 'medic' || isBuilder(u) || !dest || !u.armed || u.fear > 0.5) return false;
    for (const tn of tunnels) {
      if (tn.state !== 'open' || tn.side !== u.side || tn.integrity < 0.4 || tn.occ.length >= 12) continue;
      const da = dist(u.x, u.y, tn.a[0], tn.a[1]); if (da > 22) continue;
      if (dist(tn.b[0], tn.b[1], dest.x, dest.y) > dist(u.x, u.y, dest.x, dest.y) - 28) continue;
      if (da < 2.6) { const len = dist(tn.a[0], tn.a[1], tn.b[0], tn.b[1]), t1 = now() + len / 4.5; u.inTruck = tn; u.down = true; u.respawnAt = Infinity; u.goal = null; u.pose = POSE.RUN; tn.occ.push({ u, t0: now(), t1 }); return true; }
      u.goal = [tn.a[0], tn.a[1]]; u.task = A.Tunnelling; u.mode = 'fight'; return true;
    }
    return false;
  };
  // Ground cover: someone crouched in a trench or crater takes a fraction of the damage.
  const shelter = (u) => { if (!overlay.count) return 1; const d = -overlayAt(overlay, u.x, u.y); if (d < 0.3 || liq.depthAt(u.x, u.y) > 0.25) return 1; const low = u.pose === POSE.COVER || u.pose === POSE.PRONE || u.pose === POSE.RELOAD; return low ? 0.4 : 0.7; };
  // ---- Armour and air. Tanks drive up behind the line, shell what they can see and rake infantry with a coaxial gun; they
  // are only hurt by explosions (rockets, grenades, mines, shells), and leave a burning wreck that is cover and scrap.
  // Bombers come in low over a concentration of enemy, drop a stick of bombs, and can be shot down by machine guns.
  const tanks = [], planes = [];
  let nextTank = 0, nextPlane = 0;
  const depotOf = (side) => [side ? L - 24 : 24, W / 2];
  const AA = (q) => q.w && (q.w.id === 4 || q.w.id === 5 || q.w.id === 10);
  const spawnTank = (T) => {
    const [x, y] = depotOf(T.side); T.supply -= 90; T.scrap -= 25; T.nextTank = now() + 85;
    tanks.push({ id: nextTank++, side: T.side, x, y: y + rng.range(-8, 8), vx: 0, vy: 0, yaw: T.side ? -Math.PI / 2 : Math.PI / 2, tur: T.side ? -Math.PI / 2 : Math.PI / 2, hp: 520, cool: 3, mg: 0, fired: -9, way: null, dead: false, stuck: 0, lx: x, ly: y });
    say(`${SN[T.side]} tank rolls out of the depot`, KN[T.side], 'highlight', x, y);
  };
  const tankShooter = (tk) => tk.sh || (tk.sh = { ...shooter(tk.side), w: WEAPONS.lmg });
  const killTank = (tk) => {
    tk.dead = true; const o = dress([tk.x, tk.y, 1.8, 1.1, 1.7, 'wreck']); o[6] = 260; o[9] = 260; linkPiece(o); markSolid(solid, BUFFER, tk.x - 3, tk.y - 2.5, tk.x + 3, tk.y + 2.5); markSolid(solidT, TRUCK_BUF, tk.x - 5, tk.y - 4, tk.x + 5, tk.y + 4); c.dirtyFields();
    addNode('scrap', tk.x + 2.5, tk.y, 45); burns.push({ x: tk.x, y: tk.y, side: -1, by: null, r: 2.6, until: now() + 16 }); c.finishedBurns.push([now(), Math.round(tk.x * 10) / 10, Math.round(tk.y * 10) / 10, now() + 16]);
    blastAt(tk.x, tk.y, 1, 60, 4, tk.side, null); ev.push(['tankDead', now(), tk.id]); say(`${SN[tk.side]} tank destroyed!`, KN[tk.side], 'highlight', tk.x, tk.y);
  };
  const tankHit = (x, y, z, power, radius, side) => { if (power < 55) return; for (const tk of tanks) if (!tk.dead && dist(tk.x, tk.y, x, y) < radius + 2.2) { tk.hp -= power * (1 - dist(tk.x, tk.y, x, y) / (radius + 3)); if (tk.hp <= 0) killTank(tk); } };
  const stepTanks = () => {
    const tk0 = tickNo(), t = now();
    if (tk0 % 30 === 0 && t > 60) for (const T of teams) { if (!T.general || t < (T.nextTank || 70)) continue; const mine = tanks.filter((q) => q.side === T.side && !q.dead).length, held = objectives.filter((o) => o.kind === 'point' && o.owner === T.side).length; if (mine < Math.min(3, 1 + Math.floor(held / 2)) && T.supply >= 130 && T.scrap >= 30) spawnTank(T); }
    for (const tk of tanks) {
      if (tk.dead) continue; const T = teams[tk.side], dir = dirOf(tk.side);
      let tgt = null, bd = 34; around(tk.x, tk.y, 34, (q) => { if (q.side === tk.side || q.down) return; const d = dist(q.x, q.y, tk.x, tk.y); if (d < bd && lineClear(tk.x, tk.y, 2.2, q.x, q.y, 1.0)) { bd = d; tgt = q; } });
      const lane = hotLane(T), gx = clamp(lane.x - dir * 22, 12, L - 12), gy = lane.y;
      let sp = 0; if ((!tgt || bd > 22) && !c.truce?.()) { const d = dist(tk.x, tk.y, gx, gy); if (d > 6) { const [rx, ry] = tk0 % 6 === tk.id % 6 || !tk.way ? (tk.way = route(tk, gx, gy, true)) : tk.way, dx = rx - tk.x, dy = ry - tk.y, m = DM.hypot(dx, dy) || 1; sp = 4.2; tk.vx += (dx / m * sp - tk.vx) * 0.06; tk.vy += (dy / m * sp - tk.vy) * 0.06; } }
      if (sp === 0) { tk.vx *= 0.9; tk.vy *= 0.9; }
      tk.x = clamp(tk.x + tk.vx * DT, 2, L - 2); tk.y = clamp(tk.y + tk.vy * DT, 2, W - 2); if (DM.hypot(tk.vx, tk.vy) > 0.6) { const yw = DM.atan2(tk.vy, tk.vx); tk.yaw += DM.atan2(DM.sin(yw - tk.yaw), DM.cos(yw - tk.yaw)) * 0.1; }
      for (const o of near(tk.x, tk.y)) { const ox = tk.x - o[0], oy = tk.y - o[1], lx = o[2] + 1.7, ly = o[3] + 1.7; if (Math.abs(ox) < lx && Math.abs(oy) < ly) { if (o[6] > 0 && (o[4] < 2.4 || o[5] === 'tree')) hitPiece(o, 60 * DT * 10, tk.x, tk.y); if (lx - Math.abs(ox) < ly - Math.abs(oy)) { tk.x = o[0] + Math.sign(ox || 1) * lx; tk.vx *= 0.3; } else { tk.y = o[1] + Math.sign(oy || 1) * ly; tk.vy *= 0.3; } tk.way = null; } }
      for (const w of wires) if (w.alive && w.side !== tk.side && Math.abs(tk.x - w.x) < w.hx + 1 && Math.abs(tk.y - w.y) < w.hy + 1) w.hp -= 90 * DT;
      if (tk0 % 15 === tk.id % 15) around(tk.x, tk.y, 3, (q) => { if (q.side !== tk.side && !q.down && dist(q.x, q.y, tk.x, tk.y) < 2.2) damage(q, 45, null); else if (q.side !== tk.side && !q.down) q.fear = Math.min(1, (q.fear || 0) + 0.2); });
      if (tk0 % 90 === tk.id % 90) { if (dist(tk.x, tk.y, tk.lx, tk.ly) < 1.5 && sp > 0) { tk.stuck++; if (tk.stuck > 3) { tk.stuck = 0; tk.way = null; tk.vx = -tk.vx; tk.vy = -tk.vy; } } else tk.stuck = 0; tk.lx = tk.x; tk.ly = tk.y; }
      tk.cool = Math.max(0, tk.cool - DT); tk.mg = Math.max(0, tk.mg - DT);
      if (tgt) {
        const want = DM.atan2(tgt.y - tk.y, tgt.x - tk.x); tk.tur += DM.atan2(DM.sin(want - tk.tur), DM.cos(want - tk.tur)) * 0.12;
        if (tk.cool <= 0 && bd > 7 && !(c.friendsNear(tgt.x, tgt.y, tk.side, 7) > 0) && !c.truce?.() && !c.roeBlocks?.(tk.side, tgt.x, tgt.y) && (T.ordnance ?? 0) >= 0.5 && Math.abs(DM.atan2(DM.sin(want - tk.tur), DM.cos(want - tk.tur))) < 0.15) { tk.cool = 4.2; tk.fired = t; T.ordnance -= 0.5; let cx = 0, cy = 0, n = 0; around(tgt.x, tgt.y, 7, (q) => { if (q.side !== tk.side && !q.down) { cx += q.x; cy += q.y; n++; } }); const ex = n ? cx / n : tgt.x, ey = n ? cy / n : tgt.y; shells.push({ side: tk.side, x: ex + rng.range(-1.5, 1.5), y: ey + rng.range(-1.5, 1.5), t0: t, at: t + 0.45, power: 80, radius: 3.8, direct: true, from: [tk.x, tk.y] }); noise(tk.x, tk.y, 80, tk.side, 'blast'); }
        if (tk.mg <= 0 && bd < 22 && !c.truce?.() && !c.roeBlocks?.(tk.side, tgt.x, tgt.y)) { const sh = tankShooter(tk); sh.x = tk.x; sh.y = tk.y; launch(sh, tgt, 1.0, WEAPONS.lmg); tk.mg = 0.14; }
      } else tk.tur += DM.atan2(DM.sin(tk.yaw - tk.tur), DM.cos(tk.yaw - tk.tur)) * 0.05;
      // Infantry with rockets and launchers go for the tank.
      if (tk0 % 10 === tk.id % 10) around(tk.x, tk.y, 26, (q) => { if (q.side === tk.side || q.down || !q.armed || !(q.w.id === 6 || q.w.id === 9) || q.cool > 0 || q.reload > 0 || q.ammo <= 0 || q.fear > 0.7) return; if (dist(q.x, q.y, tk.x, tk.y) < q.w.range - 2 && lineClear(q.x, q.y, 1.4, tk.x, tk.y, 1.0)) fireGun(q, { x: tk.x, y: tk.y, vx: tk.vx, vy: tk.vy }, 1.0); });
    }
  };
  const stepAir = () => {
    const tk0 = tickNo(), t = now();
    if (tk0 % 90 === 40 && t > 100) for (const T of teams) {
      if (!T.general || t < (T.nextAir || 110) || T.supply < 100 || (T.ordnance ?? 0) < 10) continue; let spot = null, most = 6; for (const S of T.squads) { const k = S.contact; if (!k || t - k.t > 6) continue; let n = 0; around(k.x, k.y, 12, (q) => { if (q.side !== T.side && !q.down) n++; }); if (n > most) { most = n; spot = k; } }
      if (!spot || c.truce?.() || c.roeBlocks?.(T.side, spot.x, spot.y) || c.friendsNear(spot.x, spot.y, T.side, 28) > 0 || structs.some((st) => st.alive && st.side !== T.side && st.type === 'aid_post' && dist(st.x, st.y, spot.x, spot.y) < 16)) continue; // aid posts are protected T.supply -= 70; T.ordnance -= 10; T.nextAir = t + 110; const dir = dirOf(T.side); planes.push({ id: nextPlane++, side: T.side, x: T.side ? L + 60 : -60, y: spot.y, dir, tx: spot.x, bombs: 8, nextBomb: 0, hp: 60, dead: false, born: t });
      say(`${SN[T.side]} bombers roar in toward sector ${laneOf(spot.y) + 1}`, KN[T.side], 'highlight', spot.x, spot.y); order(T, `air strike on sector ${laneOf(spot.y) + 1}`, spot.x, spot.y);
    }
    for (let i = planes.length - 1; i >= 0; i--) {
      const p = planes[i]; p.x += p.dir * 62 * DT; const T = teams[p.side];
      if (p.bombs > 0 && t >= p.nextBomb && (p.x - p.tx) * p.dir > -70 && (p.x - p.tx) * p.dir < 60) { p.bombs--; p.nextBomb = t + 0.2; { const bx = clamp(p.x + p.dir * 66 + rng.range(-3, 3), 1, L - 1), by2 = clamp(p.y + rng.range(-5, 5), 1, W - 1); if (!(c.friendsNear(bx, by2, p.side, 10) > 0) && !c.roeBlocks?.(p.side, bx, by2) && !structs.some((st) => st.alive && st.side !== p.side && st.type === 'aid_post' && dist(st.x, st.y, bx, by2) < 12)) shells.push({ side: p.side, x: bx, y: by2, t0: t, at: t + 1.05, power: 78, radius: 4, bomb: true }); } }
      if (tk0 % 15 === 0 && !p.dead) { let n = 0; around(p.x, p.y, 40, (q) => { if (q.side !== p.side && !q.down && AA(q) && dist(q.x, q.y, p.x, p.y) < 38 && rng.next() < 0.4) n++; }); for (const st of structs) if (st.alive && st.side !== p.side && st.type === 'mg_nest' && dist(st.x, st.y, p.x, p.y) < 36) n += 2; p.hp -= n * 2.5; if (p.hp <= 0) { p.dead = true; blastAt(p.x, p.y, 0.5, 80, 5, p.side, null); burns.push({ x: p.x, y: p.y, side: -1, by: null, r: 2.8, until: t + 12 }); c.finishedBurns.push([t, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, t + 12]); ev.push(['planeDead', t, p.id, p.x, p.y]); say(`${SN[p.side]} bomber shot down!`, KN[p.side], 'highlight', p.x, p.y); } }
      if (p.dead || p.x < -90 || p.x > L + 90) planes.splice(i, 1);
      void T;
    }
  };
  const tankFrame = () => tanks.flatMap((tk) => [Math.round(tk.x * 10), Math.round(tk.y * 10), Math.round(tk.yaw * 100), Math.round(tk.tur * 100), tk.dead ? 0 : Math.max(1, Math.round(tk.hp / 520 * 100)), now() - tk.fired < 0.25 ? 1 : 0, Math.round(DM.hypot(tk.vx, tk.vy) * 10), tk.side]);
  const planeFrame = () => planes.flatMap((p) => [Math.round(p.x * 10), Math.round(p.y * 10), p.dir, p.dead ? 0 : 1, p.side]);
  // ---- Supply convoys: the physical last mile of the war economy. What the towns made and freight brought to the
  // headquarters is loaded here and driven out to the field depots and front-line caches the pioneers have built, so
  // soldiers rearm near the fight instead of walking home. When there is nowhere stocked to deliver to and the line is
  // running dry, a truck parks behind the hottest sector instead and rearms whoever comes to it. Loads not delivered come
  // home; loads on a destroyed truck spill where it fell, and anyone can salvage them.
  const convoys = []; let nextConvoy = 0;
  const lowAmmoShare = (side) => { let n = 0, low = 0; for (const u of soldiers) if (u.side === side && !u.down && u.armed && u.w.id !== 0) { n++; const mag = u.w.mag || 1; if (u.ammo + (u.ammoMags === 99 ? 9 : u.ammoMags) * mag <= mag * 0.6) low++; } return n ? low / n : 0; };
  // The depot or cache most in need of a delivery: the emptiest one with real room.
  const neediestStore = (T) => { let best = null, bs = 0.78; for (const st of structs) { if (!st.alive || st.side !== T.side || (st.type !== 'depot' && st.type !== 'cache') || !st.store) continue; const fill = (st.store.guns + st.store.ammo + st.store.armor) / (st.cap.guns + st.cap.ammo + st.cap.armor); if (fill < bs) { bs = fill; best = st; } } return best; };
  const loadTotal = (q) => q.load.guns + q.load.ammo + q.load.armor;
  const spillLoad = (q) => { const left = Math.round(Math.max(0, q.cargo) + loadTotal(q)); if (left >= 3) addNode('cache', q.x, q.y, left); };
  const stepConvoys = () => {
    const tk0 = tickNo(), t = now();
    if (tk0 % 60 === 21 && t > 25) for (const T of teams) {
      const mine = convoys.filter((q) => q.side === T.side).length;
      if (!T.general || mine >= 2 || t < (T.nextConvoy || 0)) continue;
      const mat = T.materiel, want = mat ? neediestStore(T) : null;
      if (want) { if (mat.guns + mat.ammo + mat.armor < 12) continue; }
      else { if (T.supply < 45) continue; const need = lowAmmoShare(T.side); if (need < 0.22 && T.priority !== 'supply') continue; }
      const [x, y] = depotOf(T.side);
      T.nextConvoy = t + (want ? 26 : 50);
      convoys.push({ id: nextConvoy++, side: T.side, x, y: y + rng.range(-6, 6), vx: 0, vy: 0, yaw: 0, state: 'load', t0: t, wait: 0, cargo: 0, load: { guns: 0, ammo: 0, armor: 0 }, hp: 160, way: null, dest: null, served: 0, target: want ? want.id : null });
      if (want && t > 30) say(`${SN[T.side]} supply truck loads guns and ammunition for the front`, KN[T.side], 'truck', x, y);
    }
    for (let i = convoys.length - 1; i >= 0; i--) {
      const q = convoys[i], T = teams[q.side], dir = dirOf(q.side), home = depotOf(q.side), mat = T.materiel;
      if (q.state === 'load') {
        q.wait += DT;
        if (q.wait > 5) {
          const st = q.target !== null ? structs.find((s) => s.id === q.target && s.alive && s.store) : null;
          if (q.target !== null) {
            // Load from the headquarters' materiel, up to what the destination can hold.
            if (st && mat) for (const k of ['guns', 'ammo', 'armor']) { const take = Math.max(0, Math.min(st.cap[k] - st.store[k], mat[k], 40)); q.load[k] += take; mat[k] -= take; }
            if (st && loadTotal(q) > 0) { q.dest = [clamp(st.x - dir * 4, 8, L - 8), st.y]; q.state = 'drive'; }
            else q.state = 'return'; // nothing to carry: it is already home
          } else {
            q.cargo = Math.max(0, Math.min(70, T.supply - 12)); T.supply -= q.cargo;
            const lane = hotLane(T); q.dest = [clamp(lane.x - dir * 30, 12, L - 12), lane.y]; q.state = 'drive';
          }
          q.way = null;
        }
        continue;
      }
      if (q.state === 'unload') {
        // Delivering to a depot or cache: crates cross onto its shelves, up to its cap.
        const st = structs.find((s) => s.id === q.target && s.alive && s.store);
        if (st) { q.wait += DT; for (const k of ['guns', 'ammo', 'armor']) { const give = Math.min(Math.max(0, st.cap[k] - st.store[k]), q.load[k]); st.store[k] += give; q.load[k] -= give; } if (q.wait > 2.5) { q.state = 'return'; q.way = null; } }
        else { const lane = hotLane(T); q.target = null; q.dest = [clamp(lane.x - dir * 30, 12, L - 12), lane.y]; q.state = 'drive'; q.way = null; } // the site is gone: serve the line directly instead
        continue;
      }
      if (q.state === 'serve') {
        q.wait += DT; if (tk0 % 15 === q.id % 15) around(q.x, q.y, 13, (u) => { if (u.side !== q.side || u.down || !u.armed || u.w.id === 0) return; if (u.ammoMags < u.w.mags * 0.8 || u.ammo < u.w.mag * 0.5) { if (q.load.ammo >= 1) q.load.ammo -= 1; else if (q.cargo >= 1.2) q.cargo -= 1.2; else return; u.ammoMags = u.w.mags; u.ammo = u.w.mag; q.served++; u.merit += 0.05; } });
        if (q.wait > 22 || (q.cargo < 1 && q.load.ammo < 1)) { q.state = 'return'; q.way = null; } continue;
      }
      const [gx, gy] = q.state === 'drive' ? q.dest : home;
      const res = driveStep(q, { gx, gy, route, near, clamp, DT, L, W, tick: tk0, t, speed: 9.5, blend: 0.07, margin: 1.6, arriveD: 6 });
      if (res === 'arrived') { if (q.state === 'drive') { q.state = q.target !== null ? 'unload' : 'serve'; q.wait = 0; } else { T.supply += Math.max(0, q.cargo); if (mat) for (const k of ['guns', 'ammo', 'armor']) { mat[k] += q.load[k]; q.load[k] = 0; } convoys.splice(i, 1); } continue; }
      // It cannot reach the drop: it serves where it stands if close, otherwise gives up and turns for home.
      if (res === 'hopeless') { if (q.state === 'drive') { if (dist(q.x, q.y, gx, gy) < 14) { q.state = q.target !== null ? 'unload' : 'serve'; q.wait = 0; } else { q.state = 'return'; q.way = null; } } continue; }
      if (t - q.t0 > 260) { spillLoad(q); convoys.splice(i, 1); }
    }
  };
  const convoyHit = (x, y, power, radius) => { for (let i = convoys.length - 1; i >= 0; i--) { const q = convoys[i]; if (dist(q.x, q.y, x, y) < radius + 2.4) { q.hp -= power; if (q.hp <= 0) { spillLoad(q); convoys.splice(i, 1); say(`${SN[q.side]} supply truck destroyed${Math.max(q.cargo, loadTotal(q)) > 5 ? ' with its load' : ''}`, KN[q.side], 'highlight', q.x, q.y); } } } };
  const convoyFrame = () => convoys.flatMap((q) => [Math.round(q.x * 10), Math.round(q.y * 10), Math.round(q.yaw * 100), q.state === 'serve' || q.state === 'unload' ? 1 : q.state === 'load' ? 2 : 0, q.side, Math.round(q.cargo + loadTotal(q))]);
  // ---- Resupply points. A soldier who is dry or unarmed picks the nearest place that can actually serve them: a depot, a
  // front-line cache, a serving truck, or (added by the battle) the headquarters and its armoury towers. `stock` breaks
  // down exactly what a point can hand out, so an unarmed soldier is only ever sent somewhere with guns. The lists are
  // rebuilt at most once a tick and shared between every soldier who asks that tick — this is the hottest query in the war.
  let rpTick = -1, rpLists = null;
  const rpBuild = (side) => {
    const out = [];
    for (const st of structs) if (st.alive && st.side === side && (st.type === 'depot' || st.type === 'cache') && st.store) {
      const total = st.store.guns + st.store.ammo + st.store.armor;
      if (total > 0) out.push({ x: st.x, y: st.y, kind: st.type, ref: st, total, stock: st.store, cargo: 0 });
    }
    for (const q of convoys) if (q.side === side && q.state === 'serve' && (q.cargo > 0 || loadTotal(q) > 0)) out.push({ x: q.x, y: q.y, kind: 'convoy', ref: q, total: q.cargo + loadTotal(q), stock: q.load, cargo: q.cargo });
    return out;
  };
  const resupplyPoints = (side) => { if (rpTick !== tickNo()) { rpTick = tickNo(); rpLists = [rpBuild(0), rpBuild(1)]; } return rpLists[side]; };
  // Draw from a point, taking the kinds in the order given. A serving truck hands out its own materiel load first,
  // then the generic crates.
  const takeSupply = (node, n = 1, order = ['ammo', 'guns', 'armor']) => {
    const r = node?.ref; if (!r) return 0;
    if (node.kind === 'convoy') { let left = n, got = 0; for (const k of order) { const take = Math.min(r.load[k], left); r.load[k] -= take; left -= take; got += take; } const take = Math.min(r.cargo, left); r.cargo -= take; got += take; return got; }
    if (!r.store) return 0;
    let left = n;
    for (const k of order) { const take = Math.min(r.store[k], left); r.store[k] -= take; left -= take; }
    return n - left;
  };
  // A whole kit for an unarmed soldier, drawn off the shelves they are standing at: one gun, and one crate of
  // ammunition and a vest if the place stocks them. Without a gun on the shelf there is no arming here.
  const drawKit = (node) => {
    const r = node?.ref, kit = { guns: 0, ammo: 0, armor: 0 }; if (!r) return kit;
    const from = node.kind === 'convoy' ? r.load : r.store; if (!from) return kit;
    for (const k of ['guns', 'ammo', 'armor']) if (from[k] >= 1) { from[k] -= 1; kit[k] = 1; }
    return kit;
  };
  // ---- A stocked, varied battlefield: scrap heaps and supply caches, mirrored so neither side has the edge.
  const seedNodes = () => {
    const big = L > 300, n = big ? 12 : 5;
    for (let i = 0; i < n * 2 + 6; i++) { const x = rng.range(46, L / 2 - 6), y = rng.range(8, W - 8); if (hAt(x, y) < WATER + 0.7 || piecesIn(x - 2, y - 2, x + 2, y + 2).some((o) => o[4] > 0)) continue; const kind = i % 4 === 0 ? 'cache' : 'scrap', amt = kind === 'cache' ? rng.range(40, 90) : rng.range(18, 60); addNode(kind, x, y, amt); addNode(kind, L - x, W - y, amt); }
    // Each base starts with a heap by the gate, so the first jobs are never far away.
    for (const side of [0, 1]) { const h = hqs[side]; addNode('scrap', h.x + dirOf(side) * 30, h.y + 24, 40); addNode('scrap', h.x + dirOf(side) * 30, h.y - 24, 40); }
  };
  const step = () => {
    const tk = tickNo(); if (tk % 30 === 0) colonyTick(); stepEarth(); stepTanks(); stepAir(); stepConvoys(); stepFlares(); stepFire(); if (tk % 6 === 0) liq.step(0.2, c.weather?.() || 0); if (tk % 30 === 11) { const d = liq.takeDelta(); if (d.length) ev.push(['wet', now(), d]); } stepStructs(); stepCommand(); wants(); if (ev.length > 20000) ev.splice(0, 10000);
    if (tk % 30 === 0) for (const T of teams) { T.wood += 0.04; T.scrap += 0.03; if (now() >= T.planAt && T.general) { T.planAt = now() + 5.5; plan(T); } }
    if (tk % 15 === 7) modTick();
    if (tk % 30 === 1) { crew.clear(); for (const u of soldiers) { const j = u.job; if (!u.down && j) { const o = j.piece || j.st || j.cp; if (o) claim(o); } } }
    if (tk % 30 === 1) for (let i = sites.length - 1; i >= 0; i--) { const s = sites[i]; if (s.finished) { sites.splice(i, 1); continue; } for (const id of [...s.builders]) { const u = soldiers[id]; if (!u || u.down || !u.job || u.job.site !== s) s.builders.delete(id); } if (now() - s.born > 240 && s.done < s.need * 0.2) { const T = teams[s.side]; T.wood += s.paid[0] * 0.6; T.scrap += s.paid[1] * 0.6; s.finished = true; ev.push(['siteGone', now(), s.id]); } }
    if (tk % 60 === 0) { featured = new Set([...featured].filter((id) => soldiers[id] && !soldiers[id].down)); }
  };
  // Scouts range ahead of the squad; snipers find high, hidden ground and lie still.
  const roleGoal = (u, dest) => {
    const t = now(), S = u.squad, cc = centroid(S); if (!cc || !dest) return false; const dir = dirOf(u.side);
    if (tunnels.length && tunnelUse(u, dest)) return true;
    if (u.role === 'scout' && !dest.hold && u.armed && (c.phase?.() ?? 'engage') === 'engage') {
      const dx = dest.x - cc[0], dy = dest.y - cc[1], m = DM.hypot(dx, dy) || 1; if (m < 24) return false;
      const spread = (u.slot % 4 - 1.5) * 8, gx = clamp(cc[0] + dx / m * 26 - dy / m * spread, 2, L - 2), gy = clamp(cc[1] + dy / m * 26 + dx / m * spread, 2, W - 2);
      u.task = A.Scouting; u.mode = 'fight'; u.pace = 1; if (!u.goal || dist(u.goal[0], u.goal[1], gx, gy) > 7) u.goal = [gx, gy]; return true;
    }
    if (u.role === 'sniper' && u.armed) {
      if (!u.snipe || t > u.snipe.until || dist(u.snipe.x, u.snipe.y, cc[0], cc[1]) > 48) {
        let best = null, bs = -1e9; for (let i = 0; i < 14; i++) { const x = clamp(cc[0] + dir * rng.range(-6, 26), 4, L - 4), y = clamp(cc[1] + rng.range(-24, 24), 4, W - 4); if (hAt(x, y) < WATER + 0.6) continue; const sc = hAt(x, y) * 0.9 + (inCover(x, y) ? 1.6 : 0) - Math.abs(y - dest.y) * 0.004 + rng.next() * 0.6; if (sc > bs) { bs = sc; best = [x, y]; } }
        u.snipe = best ? { x: best[0], y: best[1], until: t + 28 } : null;
      }
      if (!u.snipe) return false;
      u.mode = 'fight'; if (dist(u.x, u.y, u.snipe.x, u.snipe.y) > 1.6) { u.task = A.Advancing; u.pace = 0.9; if (!u.goal) u.goal = [u.snipe.x, u.snipe.y]; } else { u.goal = null; u.task = A.Sniping; u.proneUntil = Math.max(u.proneUntil, t + 2.5); u.holding = true; }
      return true;
    }
    return false;
  };
  // Which way the body faces when it is not walking: at the target it is shooting, or the job it is doing.
  const yawByte = (u) => {
    const t = now(); let tx = null, ty = 0;
    const tg = u.aimAt !== null && u.aimAt !== undefined ? soldiers[u.aimAt] : null;
    if (tg && !tg.down) { tx = tg.x; ty = tg.y; } else if (t - (u.faceT || -9) < 0.7) { tx = u.faceX; ty = u.faceY; } else if (u.contact && t - u.contact.t < 2 && u.mode === 'fight') { tx = u.contact.x; ty = u.contact.y; }
    if (tx === null) return 255; const a = DM.atan2(tx - u.x, ty - u.y); return Math.round(((a + Math.PI) / (Math.PI * 2)) * 254) % 255;
  };
  const exBytes = (u) => (u.carry ? (u.carry.kind === 'wood' ? 1 : u.carry.kind === 'scrap' ? 2 : 3) : 0) | (u.manning ? 4 : 0) | (u.llm ? 8 : 0) | ((u.heard && now() - u.heard.t < 2) ? 16 : 0) | (now() < (u.panicUntil || 0) ? 32 : 0) | (u.job?.k === 'build' ? 64 : 0) | (u.job?.k === 'chop' ? 128 : 0);
  const snap = () => ({
    econ: teams.map((T) => ({ wood: Math.round(T.wood), scrap: Math.round(T.scrap), built: T.built, forts: T.fort, gathered: { ...T.gathered }, hint: T.llmGen && now() < T.llmGen.until ? { ...T.llmGen } : null })),
    sites: sites.filter((s) => !s.finished).map((s) => [s.id, s.type, s.side, Math.round(s.x), Math.round(s.y), Math.round(s.done / s.need * 100), s.builders.size]),
    structs: structs.filter((s) => s.alive).map((s) => [s.id, s.type, s.side, Math.round(s.x), Math.round(s.y), s.type === 'trench' ? Math.round(s.integrity * 100) : Math.round(s.parts.reduce((a, o) => a + Math.max(0, o[6]), 0) / s.parts.reduce((a, o) => a + (o[9] || 1), 0) * 100), s.crew !== null ? 1 : 0, s.store ? Math.round(s.store.guns + s.store.ammo + s.store.armor) : 0]),
    tunnels: tunnels.filter((q) => q.state === 'open').map((q) => [q.id, q.side, Math.round(q.a[0]), Math.round(q.a[1]), Math.round(q.b[0]), Math.round(q.b[1]), q.occ.length, Math.round(q.integrity * 100)]), corpses: corpses.length, nodes: nodes.filter((n) => n.amount >= 1).length, craters: carved.length, burning: burningTrees, wind: Math.round(windAng * 100) / 100, wires: wires.filter((w) => w.alive).length,
    liquid: { active: liq.active }, flares: flares.length, armour: [tanks.filter((q) => !q.dead).length, planes.length], workers: teams.map((T) => { const o = { chop: 0, build: 0, salvage: 0, deposit: 0, repair: 0, idle: 0 }; for (const u of soldiers) if (u.side === T.side && !u.down && isBuilder(u)) o[u.job?.k || 'idle']++; return o; }),
    colony: teams.map((T) => ({ drives: T.col.drives.map((v) => Math.round(v * 100) / 100), bias: T.col.bias.map((v) => Math.round(v * 100) / 100), fit: T.col.fit.map((v) => Math.round(v * 10) / 10) })),
    ai: { on: llmOn, queued: reqs.size, log: aiLog.slice(-14) },
  });
  // Advice recorded in an earlier run is applied before the tick it was first applied ahead of, so a replay is exact.
  const pre = () => { while (script.length && script[0].t <= now()) directive(script.shift().res); };
  seedNodes();
  return { pre, igniteTree, startSite: (side, type, x, y, exit = null) => startSite(teams[side], type, x, y, 'test', exit), tunnelHit, tankHit, finishSite: finish, addNode, step, work, react, roleGoal, yawByte, workTick, onBlast, onShot, onHurt, onDeath, pieceDown, wireSlow, cutWire, inCrater, destFor, deform, snap, exBytes, poll, directive, fail, resupplyPoints, takeSupply, drawKit,
    featuredIds: () => [...featured], colonyBias: () => teams.map((T) => T.col.bias.map((v) => Math.round(v * 1000) / 1000)), trail, mark, vis, flares, liquid: liq, onCorpse, shelter, tunnels, corpses, tankFrame, planeFrame, convoyFrame, convoys, tanks, planes, setLlm(on) { llmOn = !!on; }, directiveLog, setScript(list) { script.length = 0; script.push(...list); }, get llmOn() { return llmOn; }, feature(id, on = true) { if (on) featured.add(id); else featured.delete(id); }, nodes, sites, structs, wires, aiLog, requests: reqs, carved,
    takeEvents() { return ev.splice(0); }, courage, wind: () => windAng, reset(u) { u.fear = 0; u.carry = null; u.job = null; u.manning = null; u.llm = null; u.heard = null; u.panicUntil = 0; u.ambushUntil = 0; } };
}
