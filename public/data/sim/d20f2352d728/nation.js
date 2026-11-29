// The nations behind the armies. Each side is a country with towns and cities full of civilians, a stockpile of goodwill
// called approval, and a President. Settlements start with no garrison and no fortifications: whatever protects them has
// to be decided, ordered and paid for. Presidents (language models, or the rule-based stand-in) set grand strategy and
// write to each other; their directives travel down a chain of command (ministry, general, squads) with delay and loss,
// and civilians, who are individuals with nerves of their own, obey only some of the time, and need trucks and fuel to
// leave in numbers. Nothing here uses wall-clock time or Math.random.
import { PRES_ACTS, createPresidentIdentity, createPresidentialLog, bondPresidents } from './president.js';
import { driveStep } from './vehicle.js';
import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)

const NAMES = [['Veridia', 'Corvane', 'Halden', 'Marrow', 'Ostrava', 'Lindqvist', 'Brannock'], ['Karsk', 'Dravina', 'Tolmen', 'Ashgrove', 'Velm', 'Nordheim', 'Ruskov']];
const KINDS = { capital: { R: 42, pop: 2600, agents: 34, h: 3 }, city: { R: 36, pop: 1500, agents: 26, h: 2 }, town: { R: 28, pop: 720, agents: 13, h: 1 }, village: { R: 15, pop: 260, agents: 7, h: 0 } };
const PLAN = [['capital', 0.125, 0.27], ['city', 0.22, 0.74], ['town', 0.19, 0.5], ['town', 0.27, 0.2], ['village', 0.1, 0.9], ['village', 0.26, 0.9]];
const HOSTILE = { capitulate: -1.5, threat: 1, ultimatum: 1.4, demand: 0.8, reject: 0.5, negotiate: -0.35, alliance: -0.5, peace: -1, ceasefire: -0.8, accept: -1, none: 0 };

export function installNation(c, D, dctx) {
  const { L, W, WATER, soldiers, teams, objectives, hqs, cover, lanes, hAt, near, around, dress, linkPiece, markSolid, solid, solidT, BUFFER, TRUCK_BUF, piecesIn, say, SN, KN, DT, route, bullets, blockedBy, laneOf } = c;
  const now = () => c.t(), tickNo = () => c.tick(), rng = c.makeRng(`${c.seed}:nation`), clamp = (v, a, b) => (v < a ? a : v > b ? b : v), dist = (ax, ay, bx, by) => DM.hypot(ax - bx, ay - by);
  for (const T of teams) T.ticketCap = Math.round(T.tickets * 1.08);
  const settlements = [], civs = [], buses = [], freight = [], letters = [], dirLog = [], ev = [], series = [], mail = [[], []];
  const dirOf = (side) => (side ? -1 : 1);
  let nextCiv = 0, nextBus = 0, nextFreight = 0, nextLetter = 0, truceUntil = 0, truceStart = 0, peace = false, courier = 12;
  // Physical goods: the towns make them, freight trucks haul them to the headquarters, and the army spends them on
  // weapons, ammunition and body armour. This is separate from strategic supply, which pays for artillery, tanks and buses.
  // Each army also starts with standing pre-war stocks at its headquarters; the factories are what keep them coming.
  const GOODS = ['guns', 'ammo', 'armor'];
  const matOf = (T) => T.materiel || (T.materiel = { guns: 140, ammo: 170, armor: 45 });
  for (const T of teams) matOf(T);

  // ---- The country: capital, cities, towns and villages on each side, mirrored so neither starts with an edge. They sit in the
  // home third of the map, well away from the objectives, the armouries and the front, joined to each other and to the capital
  // by roads, with streets through each place and the battlefield's clutter cleared out of them.
  // The theme's old buildings and the ruined walls at the objectives are gone: the only buildings are the settlements'.
  for (const o of cover.slice()) if (o[5] === 'building') c.unlink(o);
  for (const ob of objectives) if (ob.kind === 'point') for (const o of piecesIn(ob.x - 15, ob.y - 15, ob.x + 15, ob.y + 15)) if (o[5] === 'wall' && dist(o[0], o[1], ob.x, ob.y) < 15) c.unlink(o);
  markSolid(solid, BUFFER, 0, 0, L, W); markSolid(solidT, TRUCK_BUF, 0, 0, L, W);
  const slope = (x, y) => DM.hypot(hAt(x + 3, y) - hAt(x - 3, y), hAt(x, y + 3) - hAt(x, y - 3)) / 6;
  const HOME = L * 0.31, depotAt = (side) => [side ? L - 24 : 24, W / 2], CLUTTER = ['tree', 'hedge', 'sandbag', 'crate', 'container', 'wall', 'pillar', 'building', 'dug', 'barricade'];
  const specs = [];
  for (const [kind, fx, fy] of PLAN) {
    const R = KINDS[kind].R; let best = null;
    // If the ground is awkward, loosen the rules a little at a time rather than leave a country without a capital.
    for (const relax of [1, 0.75, 0.55, 0.35]) { if (best) break; let bs = -1e9, valid = 0;
    for (let i = 0; i < 700 && valid < 90; i++) {
      const x = clamp(L * (fx + (rng.next() - 0.5) * 0.07 * (2 - relax)), R + 10, HOME + (1 - relax) * L * 0.06 - R * 0.2), y = clamp(W * (fy + (rng.next() - 0.5) * 0.2), R + 10, W - R - 10), sl = slope(x, y);
      if (hAt(x, y) < WATER + 0.9 || sl > 0.16 + (1 - relax) * 0.14) continue;
      const od = objectives.reduce((a, o) => Math.min(a, dist(o.x, o.y, x, y)), 1e9); if (od < R + (kind === 'capital' && relax < 0.5 ? 25 : 34) || hqs.some((h) => dist(h.x, h.y, x, y) < (R + 14) * relax) || dist(depotAt(0)[0], depotAt(0)[1], x, y) < (R + 22) * relax) continue;
      if (specs.some((s) => dist(s.x, s.y, x, y) < (s.R + R + 14) * relax) || specs.some((s) => dist(L - s.x, W - s.y, x, y) < (s.R + R + 14) * relax)) continue;
      const near = piecesIn(x - R * 0.7, y - R * 0.7, x + R * 0.7, y + R * 0.7); if (near.some((o) => o[5] === 'water' || o[5] === 'cliff')) continue;
      valid++; const sc = od * 0.08 - sl * 60 - near.filter((o) => CLUTTER.includes(o[5])).length * 0.4 + rng.next() * 2; if (sc > bs) { bs = sc; best = { kind, x, y, R }; }
    } }
    if (best) specs.push(best);
  }
  // Roads: a path of 7 m steps that bends around water, steep ground and obstacles; every settlement is joined to the nearest one
  // already connected, the capital to the armoury depot, and a front road runs out to the edge of home territory and stops there.
  const roads = [], bridges = [], roadPts = [], RGS = 4, RGW = Math.ceil(L / RGS) + 1, RGH = Math.ceil(W / RGS) + 1, roadMask = new Uint8Array(RGW * RGH);
  const pathRoad = (a, b) => {
    const pts = [[a[0], a[1]]]; let x = a[0], y = a[1];
    for (let n = 0; n < 220; n++) {
      if (dist(x, y, b[0], b[1]) < 8) break; const base = DM.atan2(b[1] - y, b[0] - x); let best = null, bc = 1e9;
      for (const da of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) { const nx = x + DM.cos(base + da) * 7, ny = y + DM.sin(base + da) * 7; if (nx < 4 || ny < 4 || nx > L - 4 || ny > W - 4) continue; const h = hAt(nx, ny), cst = dist(nx, ny, b[0], b[1]) + Math.abs(h - hAt(x, y)) * 14 + (h < WATER + 0.25 ? 30 : 0) + Math.abs(da) * 3 + (piecesIn(nx - 1.5, ny - 1.5, nx + 1.5, ny + 1.5).some((o) => o[4] > 0 && !CLUTTER.includes(o[5])) ? 25 : 0); if (cst < bc) { bc = cst; best = [nx, ny]; } }
      if (!best) break; x = best[0]; y = best[1]; pts.push([x, y]);
    }
    pts.push([b[0], b[1]]); return pts;
  };
  const addRoad = (pts, kind, mirrorToo = true) => {
    for (const side of mirrorToo ? [0, 1] : [0]) {
      const P2 = pts.map(([x, y]) => (side ? [L - x, W - y] : [x, y])); roads.push({ kind, pts: P2.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]) });
      for (let i = 0; i + 1 < P2.length; i++) { const [ax, ay] = P2[i], [bx, by] = P2[i + 1], len = dist(ax, ay, bx, by), k = Math.max(1, Math.ceil(len / 2)), mid = [(ax + bx) / 2, (ay + by) / 2];
        for (let s = 0; s <= k; s++) { const x = ax + (bx - ax) * s / k, y = ay + (by - ay) * s / k; if (s % 2 === 0) roadPts.push([x, y]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const cx = Math.round(x / RGS) + dx, cy = Math.round(y / RGS) + dy; if (cx >= 0 && cy >= 0 && cx < RGW && cy < RGH && DM.hypot(cx * RGS - x, cy * RGS - y) < (kind === 'street' ? 3 : 4)) roadMask[cx + cy * RGW] = 1; } }
        if (hAt(mid[0], mid[1]) < WATER + 0.12) bridges.push({ x: Math.round(mid[0] * 10) / 10, y: Math.round(mid[1] * 10) / 10, yaw: DM.atan2(bx - ax, by - ay), len: len + 5 }); }
      // The verge is cleared: no trees or sandbags in the road.
      for (const [x, y] of P2) for (const o of piecesIn(x - 3, y - 3, x + 3, y + 3)) if (CLUTTER.includes(o[5]) && Math.abs(o[0] - x) < o[2] + 2.4 && Math.abs(o[1] - y) < o[3] + 2.4) c.unlink(o);
    }
  };
  if (specs.length) {
    const cap = specs[0], done = [cap];
    for (const sp of specs.slice(1)) { const from = done.reduce((a, q) => (dist(q.x, q.y, sp.x, sp.y) < dist(a.x, a.y, sp.x, sp.y) ? q : a), cap); addRoad(pathRoad([from.x, from.y], [sp.x, sp.y]), 'road'); done.push(sp); }
    const gate = depotAt(0); addRoad(pathRoad([cap.x, cap.y], [gate[0] + 6, gate[1] + 8]), 'road'); addRoad(pathRoad([cap.x, cap.y], [12, W * 0.2]), 'road');
    const fwd = specs.reduce((a, q) => (q.x > a.x ? q : a), cap); addRoad(pathRoad([fwd.x, fwd.y], [HOME + 10, clamp(fwd.y + (W / 2 - fwd.y) * 0.4, 20, W - 20)]), 'road');
    for (const sp of specs) { addRoad([[sp.x - sp.R * 0.95, sp.y], [sp.x + sp.R * 0.95, sp.y]], 'street'); addRoad([[sp.x, sp.y - sp.R * 0.95], [sp.x, sp.y + sp.R * 0.95]], 'street'); }
  }
  const nearRoad = (x, y, d) => { for (const [px, py] of roadPts) if (Math.abs(px - x) < d && Math.abs(py - y) < d) return true; return false; };
  const roadK = (x, y) => (roadMask[Math.max(0, Math.min(RGW - 1, Math.round(x / RGS))) + Math.max(0, Math.min(RGH - 1, Math.round(y / RGS))) * RGW] ? 1.28 : 1);
  // Clear the battlefield's clutter out of every place, then lay out houses in the blocks between the streets.
  for (const sp of specs) for (const side of [0, 1]) { const cx = side ? L - sp.x : sp.x, cy = side ? W - sp.y : sp.y, r = sp.R * 1.08; for (const o of piecesIn(cx - r, cy - r, cx + r, cy + r)) if (CLUTTER.includes(o[5]) && dist(o[0], o[1], cx, cy) < r + Math.max(o[2], o[3])) c.unlink(o); markSolid(solid, BUFFER, cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2); markSolid(solidT, TRUCK_BUF, cx - r - 4, cy - r - 4, cx + r + 4, cy + r + 4); }
  const layout = specs.map((sp) => { const out = [], step = sp.kind === 'village' ? 10 : 9.2; if (KINDS[sp.kind].h >= 2) out.push([sp.x + 9, sp.y + 8, 5, 3.8, 5.2, 'hall']);
    for (let gx = -sp.R; gx <= sp.R; gx += step) for (let gy = -sp.R; gy <= sp.R; gy += step) { const x = sp.x + gx + (rng.next() - 0.5) * 2.5, y = sp.y + gy + (rng.next() - 0.5) * 2.5; if (dist(x, y, sp.x, sp.y) > sp.R || rng.next() < 0.1) continue; const hx = 2.3 + rng.next() * 1.3, hy = 2.1 + rng.next() * 1.2; if (nearRoad(x, y, Math.max(hx, hy) + 2.5) || hAt(x, y) < WATER + 0.7 || slope(x, y) > 0.28) continue; if (piecesIn(x - hx - 1, y - hy - 1, x + hx + 1, y + hy + 1).some((o) => o[4] > 0 || o[5] === 'water')) continue; if (out.some((q) => Math.abs(q[0] - x) < q[2] + hx + 1.2 && Math.abs(q[1] - y) < q[3] + hy + 1.2)) continue; out.push([x, y, hx, hy, 3.1 + rng.next() * 1.4, 'house']); }
    // Factories: the places where citizens make guns, ammunition and armour. Capitals and cities have two, towns one.
    const facN = sp.kind === 'capital' ? 2 : sp.kind === 'city' ? 2 : sp.kind === 'town' ? 1 : 0;
    for (let f = 0; f < facN; f++) { const hx = 3.4, hy = 2.5; let placed = false;
      for (let tries = 0; tries < 90 && !placed; tries++) { const a = f * 2.4 + 0.8 + tries * 0.37, rr = sp.R * (0.3 + 0.28 * rng.next()), x = sp.x + DM.cos(a) * rr, y = sp.y + DM.sin(a) * rr;
        if (dist(x, y, sp.x, sp.y) > sp.R - Math.max(hx, hy) - 1) continue;
        if (nearRoad(x, y, Math.max(hx, hy) + 2.5) || hAt(x, y) < WATER + 0.7 || slope(x, y) > 0.28) continue;
        if (piecesIn(x - hx - 1, y - hy - 1, x + hx + 1, y + hy + 1).some((o) => o[4] > 0 || o[5] === 'water')) continue;
        // Crowded towns pack a works in where it fits rather than go without one.
        if (tries < 50 && out.some((q) => Math.abs(q[0] - x) < q[2] + hx + 1.2 && Math.abs(q[1] - y) < q[3] + hy + 1.2)) continue;
        out.push([x, y, hx, hy, 4.4, 'factory']); placed = true; } }
    return out; });
  specs.forEach((sp, k) => {
    for (const side of [0, 1]) {
      const mx = (x) => (side ? L - x : x), my = (y) => (side ? W - y : y), K = KINDS[sp.kind], sx = mx(sp.x), sy = my(sp.y), houses = [], factories = [], facs = [];
      for (const [x, y, hx, hy, h, kind] of layout[k]) { const o = dress([mx(x), my(y), hx, hy, h, kind]); o[6] = kind === 'hall' ? 300 : kind === 'factory' ? 260 : 180; o[9] = o[6]; linkPiece(o); const m = BUFFER + 0.2; markSolid(solid, BUFFER, o[0] - hx - m, o[1] - hy - m, o[0] + hx + m, o[1] + hy + m); markSolid(solidT, TRUCK_BUF, o[0] - hx - 3, o[1] - hy - 3, o[0] + hx + 3, o[1] + hy + 3); if (kind === 'factory') { factories.push([o[0], o[1], hx, hy]); facs.push(o); } else houses.push([o[0], o[1], hx, hy, kind]); }
      const name = sp.kind === 'capital' ? NAMES[side][0] : NAMES[side][1 + k % 6];
      // The stop is on the edge of town toward home; the refuge is wherever the capital is.
      settlements.push({ id: settlements.length, name, kind: sp.kind, side, home: side, x: sx, y: sy, R: K.R, pop: K.pop, popMax: K.pop, morale: 0.8, unrest: 0, order: null, houses, hall: houses.find((q) => q[4] === 'hall') || null, factories, facs, goods: { guns: 0, ammo: 0, armor: 0 }, cap: Math.round(K.pop * 0.18), safety: 0.8, output: 0, fear: 0, working: 0, stop: [clamp(sx - dirOf(side) * (K.R + 4), 4, L - 4), sy], occ: 0, deaths: 0, lastDeathSay: -99, agents: [], prod: 1, garrison: 0, threat: 0, forts: 0, evacuated: 0, lost: false });
    }
  });
  c.dirtyFields();
  for (const S of settlements) { const n = KINDS[S.kind].agents; S.weight = S.pop / n; for (let i = 0; i < n; i++) { const h = S.houses.length ? S.houses[Math.floor(rng.next() * S.houses.length)] : [S.x, S.y]; const a = { id: nextCiv++, st: S.id, x: h[0] + (rng.next() - 0.5) * 3, y: h[1] + 3 + rng.next(), vx: 0, vy: 0, home: [h[0], h[1] + (h[3] || 2) + 1.2], goal: null, way: null, state: 'home', fear: 0, obey: 0.25 + rng.next() * 0.7, hp: 30, inside: true, t: rng.next() * 6, decided: -1, seed: rng.next(), w: S.weight, dead: false, stuck: 0 }; civs.push(a); S.agents.push(a.id); } }
  const by = (side) => settlements.filter((s) => s.side === side);

  // ---- Presidents. Each is a distinct person, not a slot: a life before politics, a temperament, a way of speaking,
  // a home town, a war aim, a fear, a line they will not cross, and a private log they read before deciding.
  const takenSouls = [], takenNames = [];
  const P = [0, 1].map((side) => {
    const identity = createPresidentIdentity({ side, rng, taken: takenSouls, takenNames });
    takenSouls.push(identity.id); takenNames.push(identity.name);
    const homes = settlements.filter((s) => s.side === side && s.kind !== 'capital');
    const homeTown = homes[Math.floor(rng.next() * Math.max(1, homes.length))] || settlements.find((s) => s.side === side && s.kind === 'capital');
    identity.homeTown = homeTown ? { id: homeTown.id, name: homeTown.name, kind: homeTown.kind } : null;
    return { side, name: `President ${identity.name}`, nation: side ? 'Crimson Republic' : 'Azure Federation', persona: identity.persona, temper: identity.temper, identity, log: createPresidentialLog(), homeTown: homeTown?.id ?? null, approval: 0.62, stress: 0, hostility: 0, nextDir: 14 + side * 7, nextOffice: 35 + side * 20, nextMail: 20 + side * 12, lastLetter: 0, replyAt: 0, pending: [], lastDir: null, lastDecision: null, decisions: 0, plan: null, mobilize: 0, roe: 'normal', priority: 'balanced', ultimatum: null, lastIntent: 'none', civDead: 0, flow: { loss: 0, civ: 0, land: 0 }, prev: { tickets: 0, civ: 0, held: 0 }, inflight: false, officeN: 0, reports: [], liesCaught: 0 };
  });
  bondPresidents(P[0].identity, P[1].identity, rng);
  // ---- Recon teams: each President has one pair of scouts to send out to look at the ground with their own eyes.
  // What they report comes back fresh and true; everything else the President believes runs about forty seconds late.
  const scouts = [0, 1].map((side) => ({ side, state: 'idle', x: hqs[side].x + dirOf(side) * 6, y: hqs[side].y - 10, vx: 0, vy: 0, yaw: 0, way: null, target: null, label: '', observeUntil: 0, downUntil: 0, hp: 60, sorties: 0 }));
  const dispatchScout = (side, x, y, label) => { const tm = scouts[side]; if (tm.state === 'down' && now() < tm.downUntil) return false; tm.target = [x, y]; tm.label = label; if (tm.state === 'down') return false; tm.state = 'out'; tm.way = null; return true; };
  const scoutReport = (tm) => {
    const [tx, ty] = tm.target, R = 60, out = { at: now(), side: tm.side, label: tm.label, x: tx, y: ty, enemies: 0, own: 0, structs: {}, tanks: 0, points: [] };
    around(tx, ty, R + 6, (u) => { if (u.down || dist(u.x, u.y, tx, ty) > R) return; if (u.side === tm.side) out.own++; else out.enemies++; });
    const STYPES = { bunker: 'bunkers', mg_nest: 'machine guns', watchtower: 'towers', depot: 'depots', cache: 'caches', aid_post: 'aid posts' };
    for (const st of D.structs) if (st.alive && st.side !== tm.side && dist(st.x, st.y, tx, ty) < R) { const k = STYPES[st.type] || st.type; out.structs[k] = (out.structs[k] || 0) + 1; }
    for (const o of objectives) if (dist(o.x, o.y, tx, ty) < 130) out.points.push([o.id, o.owner]);
    const T = teams[1 - tm.side]; out.theirTickets = Math.max(0, Math.round(T.tickets * (0.97 + rng.next() * 0.06))); out.tanks = D.tanks.filter((q) => !q.dead && q.side !== tm.side && dist(q.x, q.y, tx, ty) < 100).length;
    return out;
  };
  const stepScouts = () => {
    const t = now(), tk = tickNo();
    for (const tm of scouts) {
      if (tm.state === 'down') { if (t >= tm.downUntil) { const H = hqs[tm.side]; Object.assign(tm, { state: 'idle', x: H.x + dirOf(tm.side) * 6, y: H.y - 10, hp: 60, target: null, vx: 0, vy: 0 }); say(`${SN[tm.side]} assembles a new recon team`, KN[tm.side], 'order'); } continue; }
      const H = hqs[tm.side], home = [H.x + dirOf(tm.side) * 6, H.y - 10], gx = tm.state === 'out' || tm.state === 'observe' ? tm.target[0] : home[0], gy = tm.state === 'out' || tm.state === 'observe' ? tm.target[1] : home[1];
      const d = dist(tm.x, tm.y, gx, gy);
      if (tm.state === 'observe') { if (t >= tm.observeUntil) { const rep = scoutReport(tm), R = P[tm.side].reports; R.push(rep); if (R.length > 4) R.shift(); record(tm.side, { kind: 'outcome', text: `My recon team reports from ${rep.label}: about ${rep.enemies} enemy troops, ${Object.entries(rep.structs).map(([k, v]) => `${v} ${k}`).join(', ') || 'no works'}, ${rep.tanks ? `${rep.tanks} tanks` : 'no tanks'}.` }); tm.state = 'home'; tm.way = null; continue; } }
      else if (d < 3.5) {
        if (tm.state === 'out') { tm.state = 'observe'; tm.observeUntil = t + 6; tm.vx = tm.vy = 0; continue; }
        if (tm.state === 'home') { tm.state = 'idle'; tm.vx = tm.vy = 0; continue; }
      }
      if (tm.state === 'idle') continue;
      if (!tm.way || tk % 20 === tm.side * 7 + 3) tm.way = route(tm, gx, gy, false, tm.way || (tm.way = [0, 0]));
      const dx = tm.way[0] - tm.x, dy = tm.way[1] - tm.y, m = DM.hypot(dx, dy) || 1, sp = 4.6 * roadK(tm.x, tm.y), want = Math.min(sp, d * 3);
      tm.vx += (dx / m * want - tm.vx) * 0.18; tm.vy += (dy / m * want - tm.vy) * 0.18; tm.x = clamp(tm.x + tm.vx * DT, 1, L - 1); tm.y = clamp(tm.y + tm.vy * DT, 1, W - 1);
      for (const o of near(tm.x, tm.y)) { const ox = tm.x - o[0], oy = tm.y - o[1]; if (o[4] > 0 && Math.abs(ox) < o[2] + 0.4 && Math.abs(oy) < o[3] + 0.4) { if (o[2] + 0.4 - Math.abs(ox) < o[3] + 0.4 - Math.abs(oy)) { tm.x = o[0] + Math.sign(ox || 1) * (o[2] + 0.4); tm.vx = 0; } else { tm.y = o[1] + Math.sign(oy || 1) * (o[3] + 0.4); tm.vy = 0; } tm.way = null; } }
    }
  };
  const scoutHit = (x, y, power, radius) => { for (const tm of scouts) { if (tm.state === 'idle' || tm.state === 'down' || dist(tm.x, tm.y, x, y) > radius + 2) continue; tm.hp -= power; if (tm.hp <= 0) { tm.state = 'down'; tm.downUntil = now() + 90; record(tm.side, { kind: 'outcome', text: `My recon team has not come back; I fear the worst.`, big: true }); say(`${SN[tm.side]} recon team is missing in action`, KN[tm.side], 'order', tm.x, tm.y); } } };
  // The diary is written after every big decision and every outcome that changes the President's mind. It is also an
  // event, so the viewer and the exports can show the person's own account alongside the letters.
  const record = (side, e) => { const entry = P[side].log.add({ t: now(), ...e }); if (entry) ev.push(['journal', now(), side, entry]); return entry; };
  const reqs = new Map(); let nextReq = 1, llmOn = false, lastBusy = -99;

  // ---- Civilians.
  const kill = (a, why) => { if (a.dead) return; a.dead = true; a.state = 'dead'; a.inside = false; const S = settlements[a.st], T = P[S.side]; S.pop = Math.max(0, S.pop - a.w); S.deaths += a.w; T.civDead += a.w; T.approval = clamp(T.approval - 0.0004 * a.w, 0, 1); S.morale = clamp(S.morale - 0.02, 0, 1); ev.push(['corpse', now(), 1000000 + a.id, Math.round(a.x * 10) / 10, Math.round(a.y * 10) / 10, 2, Math.round(rng.next() * 628) / 100]); if (now() - S.lastDeathSay > 20) { S.lastDeathSay = now(); say(`Civilians are killed in ${S.name}`, KN[S.side], 'civil', S.x, S.y); } void why; };
  const hurt = (a, n, why) => { if (a.dead || a.inside) return; a.hp -= n; a.fear = 1; if (a.hp <= 0) kill(a, why); };
  const settleOf = (a) => settlements[a.st];
  const home = (side) => by(side).find((s) => s.kind === 'capital');
  const refugeFor = (S) => { const own = by(S.side).filter((s) => s.id !== S.id && !s.lost && s.pop < s.popMax * 1.5); own.sort((a, b) => (S.side ? b.x - a.x : a.x - b.x) * -1 - (a.kind === 'capital' ? 400 : 0) + (b.kind === 'capital' ? 400 : 0)); const safe = own.filter((s) => dist(s.x, s.y, S.x, S.y) > 40); return (safe[0] || own[0] || S); };
  const spot = (S, a) => { for (let i = 0; i < 6; i++) { const ang = rng.next() * 6.283, r = S.R * (0.2 + 0.7 * rng.next()), x = S.x + DM.cos(ang) * r, y = S.y + DM.sin(ang) * r; if (hAt(x, y) > WATER + 0.4 && !near(x, y).some((o) => o[4] > 0 && Math.abs(o[0] - x) < o[2] + 0.8 && Math.abs(o[1] - y) < o[3] + 0.8)) return [x, y]; } return [a.home[0], a.home[1]]; };
  const danger = (a) => { const S = settleOf(a); let d = 0; for (const b of bullets) { if (Math.abs(b.x - a.x) < 14 && Math.abs(b.y - a.y) < 14) d += 0.15; } return d; };
  const thinkCiv = (a, t) => {
    const S = settleOf(a), T = P[S.side], clk = c.clock(); a.fear = Math.max(0, a.fear - 0.04);
    if (a.state === 'bus' || a.state === 'dead' || a.state === 'port' || a.state === 'gone') return;
    if (S.lost && a.state !== 'walk') { a.state = 'hide'; a.inside = true; return; }
    const dg = danger(a); if (dg > 0) a.fear = Math.min(1, a.fear + dg);
    if (a.fear > 0.5) {
      // Run for the nearest cellar: the hall if there is one, otherwise the nearest house. Someone who got stuck
      // against a wall on the way picks again rather than giving up in the open.
      if (!a.inside && a.state !== 'shelter' && (a.state !== 'flee' || !a.goal)) { let best = S.hall, bd = S.hall ? dist(a.x, a.y, S.hall[0], S.hall[1]) : 1e9; for (const h of S.houses) { const d = dist(a.x, a.y, h[0], h[1]); if (d < bd) { bd = d; best = h; } } a.goal = best ? [best[0], best[1] + (best[3] || 2) + 1] : [a.home[0], a.home[1]]; a.state = 'flee'; a.way = null; }
      if (a.state === 'flee' && a.goal && dist(a.x, a.y, a.goal[0], a.goal[1]) < 2.5) { a.state = 'shelter'; a.inside = true; a.goal = null; }
      return;
    }
    if (a.state === 'shelter' && a.fear < 0.15 && a.inside && !(S.order && S.order.kind === 'shelter')) { a.inside = false; a.state = 'work'; a.goal = null; }
    if (a.state === 'flee') { a.state = 'work'; }
    // Orders from the capital: only some people listen, and fewer if they are frightened, angry or distrust the President.
    const o = S.order; if (o && a.decided !== o.id) { a.decided = o.id; const p = a.obey * (0.45 + 0.55 * T.approval) * (1 - 0.35 * S.unrest) * (1 - 0.4 * a.fear); a.follows = rng.next() < p; a.since = t; }
    if (o && a.follows) {
      if (o.kind === 'evacuate') { if (a.state !== 'waiting' && a.state !== 'walk') { a.state = a.state === 'evac' ? 'evac' : 'evac'; a.inside = false; if (!a.goal || dist(a.goal[0], a.goal[1], S.stop[0], S.stop[1]) > 6) { a.goal = [S.stop[0] + (rng.next() - 0.5) * 6, S.stop[1] + (rng.next() - 0.5) * 8]; a.way = null; } if (dist(a.x, a.y, a.goal[0], a.goal[1]) < 3) { a.state = 'waiting'; a.goal = null; } } else if (a.state === 'waiting' && t - a.since > 50 && !o.noWalk) { a.state = 'walk'; const R = refugeFor(S); a.dest = R.id; a.goal = [R.x + (rng.next() - 0.5) * 8, R.y + (rng.next() - 0.5) * 8]; a.way = null; } return; }
      if (o.kind === 'shelter') { if (S.hall && a.state !== 'shelter') { a.goal = [S.hall[0], S.hall[1] + S.hall[3] + 1]; a.state = 'flee'; a.way = null; } return; }
      if (o.kind === 'labour') { const st = D.sites.find((q) => !q.finished && q.side === S.side && dist(q.x, q.y, S.x, S.y) < S.R + 40); if (st) { a.state = 'labour'; a.inside = false; a.goal = [st.x - dirOf(S.side) * 3, st.y + (a.id % 5 - 2) * 1.2]; if (dist(a.x, a.y, a.goal[0], a.goal[1]) < 3.5) { st.done += 0.25 * DT * 15; } return; } }
    }
    // Daily life: out and about by day, indoors at night.
    if (a.state === 'walk') { if (a.goal && dist(a.x, a.y, a.goal[0], a.goal[1]) < 4) { const R = settlements[a.dest]; if (R) { settleOf(a).pop = Math.max(0, settleOf(a).pop - a.w); R.pop += a.w; settleOf(a).evacuated += a.w; a.st = R.id; a.state = 'work'; a.goal = null; a.follows = false; a.decided = -1; a.home = R.houses.length ? [R.houses[0][0], R.houses[0][1] + 3] : [R.x, R.y]; } } return; }
    if (clk.daylight < 0.12 && !a.inside) { a.goal = a.home; a.state = 'home'; if (dist(a.x, a.y, a.home[0], a.home[1]) < 2.5) { a.inside = true; a.goal = null; } return; }
    if (clk.daylight >= 0.12 && a.inside && a.state !== 'shelter' && a.state !== 'hide') { a.inside = false; a.state = 'work'; }
    if (!a.inside && (!a.goal || dist(a.x, a.y, a.goal[0], a.goal[1]) < 1.6) && t > (a.wait || 0)) {
      // By day many people go to a factory to work; the rest go about their business. Fear — and rubble — close the
      // line: only intact factories draw a shift, and only a town that feels safe fills them.
      const open = S.factories.filter((f, fi) => !S.facs[fi] || S.facs[fi][6] > 0);
      const fac = open.length && clk.daylight > 0.35 && rng.next() < clamp(0.14 + 0.7 * S.safety - 0.4 * S.fear, 0.04, 0.85) ? open[Math.floor(rng.next() * open.length)] : null;
      a.goal = fac ? [fac[0] + (rng.next() - 0.5) * 4, fac[1] + (fac[3] || 2) + 1.4] : spot(S, a);
      a.way = null; a.wait = t + 3 + rng.next() * 9; a.state = 'work';
    }
  };
  const moveCiv = (a) => {
    if (a.dead || a.inside || a.state === 'bus' || !a.goal) { a.vx *= 0.7; a.vy *= 0.7; return; }
    const far = dist(a.x, a.y, a.goal[0], a.goal[1]); if (far < 0.9) { a.vx = a.vy = 0; if (a.state === 'flee' || a.state === 'work' || a.state === 'home') a.goal = a.state === 'work' ? null : a.goal; return; }
    // A frightened civ knows the alleys: fleeing follows the street grid around the houses, not the wall in front.
    const routed = a.state === 'flee' || far > 60;
    if (routed && (!a.way || tickNo() % 20 === a.id % 20)) a.way = route(a, a.goal[0], a.goal[1], false);
    const [tx, ty] = routed && a.way ? a.way : a.goal, dx = tx - a.x, dy = ty - a.y, m = DM.hypot(dx, dy) || 1, sp = roadK(a.x, a.y) * (a.state === 'flee' ? 3.2 : a.state === 'walk' ? 1.5 : 1.3) * (1 - 0.3 * Math.min(1, (1 - a.hp / 30)));
    a.vx += (dx / m * sp - a.vx) * 0.2; a.vy += (dy / m * sp - a.vy) * 0.2; a.x = clamp(a.x + a.vx * DT, 1, L - 1); a.y = clamp(a.y + a.vy * DT, 1, W - 1);
    for (const o of near(a.x, a.y)) { const ox = a.x - o[0], oy = a.y - o[1], lx = o[2] + 0.3, ly = o[3] + 0.3; if (Math.abs(ox) < lx && Math.abs(oy) < ly) { if (lx - Math.abs(ox) < ly - Math.abs(oy)) { a.x = o[0] + Math.sign(ox || 1) * lx; a.vx = 0; } else { a.y = o[1] + Math.sign(oy || 1) * ly; a.vy = 0; } a.way = null; } }
    if (tickNo() % 45 === a.id % 45) { if (dist(a.x, a.y, a.lx ?? -9, a.ly ?? -9) < 0.5) { a.stuck++; if (a.stuck > 2) { a.stuck = 0; a.way = null; if (a.state === 'flee') { const sp = settleOf(a).stop; a.goal = [sp[0] + (rng.next() - 0.5) * 4, sp[1] + (rng.next() - 0.5) * 6]; } else if (a.state !== 'walk') a.goal = null; a.x += (rng.next() - 0.5) * 3; a.y += (rng.next() - 0.5) * 3; } } else a.stuck = 0; a.lx = a.x; a.ly = a.y; }
  };

  // ---- Evacuation transport: a bus is a truck and fuel; without them people walk, slowly and in danger.
  const stepBuses = () => {
    const t = now(), tk = tickNo();
    if (tk % 30 === 3) for (const side of [0, 1]) {
      const T = teams[side], waiting = by(side).filter((s) => s.order?.kind === 'evacuate' && !s.lost && civs.some((a) => a.st === s.id && a.state === 'waiting'));
      const mine = buses.filter((b) => b.side === side && b.state !== 'gone').length;
      for (const S of waiting) { if (buses.some((b) => b.side === side && b.target === S.id && b.state !== 'gone') || mine >= 3 || T.supply < 12) continue; const cap = home(side) || S; if (dist(cap.x, cap.y, S.x, S.y) < 1) continue; T.supply -= 6; buses.push({ id: nextBus++, side, x: cap.x + dirOf(side) * 4, y: cap.y + 6, vx: 0, vy: 0, yaw: 0, state: 'to', target: S.id, cargo: [], hp: 140, t0: t, way: null, load: 0 }); ev.push(['bus', t, side]); break; }
    }
    for (const b of buses) {
      if (b.state === 'gone') continue; const S = settlements[b.target], R = refugeFor(S);
      const sea = !!S.order?.sea; let gx, gy; if (b.state === 'to') { gx = S.stop[0]; gy = S.stop[1]; } else if (b.state === 'out') { if (sea) { gx = ports[b.side][0] + dirOf(b.side) * 9; gy = ports[b.side][1]; } else { gx = R.x - dirOf(b.side) * 6; gy = R.y + 6; } } else { gx = S.x; gy = S.y; }
      if (b.state === 'load') { b.wait = (b.wait || 0) + DT; if (b.wait > 4) { const here = civs.filter((a) => a.st === S.id && a.state === 'waiting' && dist(a.x, a.y, b.x, b.y) < 14).slice(0, 18 - b.cargo.length); for (const a of here) { a.state = 'bus'; a.inside = true; b.cargo.push(a); } b.load = b.cargo.length; b.state = b.cargo.length ? 'out' : 'gone'; b.wait = 0; b.way = null; } continue; }
      if (b.state === 'unload') { b.wait = (b.wait || 0) + DT; if (b.wait > 3) { if (sea) { for (const a of b.cargo) { a.state = 'port'; a.inside = true; portWait[b.side].push(a); } b.cargo = []; b.load = 0; } for (const a of b.cargo) { const Sx = settleOf(a); Sx.pop = Math.max(0, Sx.pop - a.w); R.pop += a.w; Sx.evacuated += a.w; a.st = R.id; a.state = 'work'; a.inside = false; a.x = b.x + (rng.next() - 0.5) * 6; a.y = b.y + (rng.next() - 0.5) * 6; a.follows = false; a.decided = -1; a.goal = null; a.home = R.houses.length ? [R.houses[0][0], R.houses[0][1] + 3] : [R.x, R.y]; } b.cargo = []; b.load = 0; b.wait = 0; const more = civs.some((a) => a.st === S.id && a.state === 'waiting') && P[b.side].approval >= 0 && teams[b.side].supply >= 6; if (more) { teams[b.side].supply -= 6; b.state = 'to'; } else b.state = 'gone'; b.way = null; } continue; }
      const res = driveStep(b, { gx, gy, route, near, clamp, DT, L, W, tick: tk, t, speed: 10, speedK: (v) => roadK(v.x, v.y), blend: 0.07, margin: 1.6, arriveD: 7 });
      if (res === 'arrived') { b.state = b.state === 'to' ? 'load' : b.state === 'out' ? 'unload' : 'gone'; b.wait = 0; continue; }
      // A stranded bus does its best: close enough, it serves from where it stands; the clock catches the rest.
      if (res === 'hopeless') { if (dist(b.x, b.y, gx, gy) < 14) { b.state = b.state === 'to' ? 'load' : b.state === 'out' ? 'unload' : 'gone'; b.wait = 0; } continue; }
      if (t - b.t0 > 240) { for (const a of b.cargo) { a.state = 'work'; a.inside = false; } b.cargo = []; b.state = 'gone'; }
    }
    for (let i = buses.length - 1; i >= 0; i--) if (buses[i].state === 'gone' && now() - buses[i].t0 > 30) buses.splice(i, 1);
  };

  // ---- Freight: trucks carry guns, ammunition and armour from the towns that make them to the headquarters, where the
  // army's materiel is held. From there the depots and front-line caches are stocked. A truck can be shot up like any other.
  const stepFreight = () => {
    const t = now(), tk = tickNo();
    if (tk % 30 === 5) for (const side of [0, 1]) {
      const T = teams[side], mat = matOf(T), active = freight.filter((q) => q.side === side && q.state !== 'gone').length;
      if (active >= 3) continue;
      let best = null, bs = 7;
      for (const S of by(side)) { if (S.lost) continue; const g = S.goods.guns + S.goods.ammo + S.goods.armor; if (g > bs) { bs = g; best = S; } }
      if (!best) continue;
      const total = mat.guns + mat.ammo + mat.armor; if (total > 420 && tk % 60 !== 5) continue;
      freight.push({ id: nextFreight++, side, x: best.x + dirOf(side) * 4, y: best.y + 6, vx: 0, vy: 0, yaw: 0, state: 'load', target: best.id, cargo: { guns: 0, ammo: 0, armor: 0 }, hp: 160, t0: t, way: null, wait: 0 });
    }
    for (let i = freight.length - 1; i >= 0; i--) {
      const q = freight[i]; if (q.state === 'gone') { if (now() - q.t0 > 20) freight.splice(i, 1); continue; }
      const S = settlements[q.target], T = teams[q.side], mat = matOf(T), hq = hqs[q.side];
      if (!S) { freight.splice(i, 1); continue; }
      if (q.state === 'load') {
        q.wait += DT;
        if (q.wait > 4) { for (const k of GOODS) { const take = Math.min(S.goods[k], 40); S.goods[k] -= take; q.cargo[k] += take; } q.state = q.cargo.guns + q.cargo.ammo + q.cargo.armor > 0 ? 'to_hq' : 'gone'; q.wait = 0; q.way = null; }
        continue;
      }
      const gx = q.state === 'to_hq' ? hq.x + dirOf(q.side) * 6 : S.x, gy = q.state === 'to_hq' ? hq.y + 6 : S.y;
      const res = driveStep(q, { gx, gy, route, near, clamp, DT, L, W, tick: tk, t, speed: 9, speedK: (v) => roadK(v.x, v.y), blend: 0.07, margin: 1.6, arriveD: 7 });
      if (res === 'arrived') {
        if (q.state === 'to_hq') { for (const k of GOODS) { mat[k] += q.cargo[k]; q.cargo[k] = 0; } q.state = 'back'; q.way = null; }
        else q.state = 'gone';
        continue;
      }
      // The road is lost: close to its goal it unloads from where it stands; out in nowhere it turns for home.
      if (res === 'hopeless') { if (dist(q.x, q.y, gx, gy) < 14) { if (q.state === 'to_hq') { for (const k of GOODS) { mat[k] += q.cargo[k]; q.cargo[k] = 0; } q.state = 'back'; q.way = null; } else q.state = 'gone'; } else if (q.state === 'to_hq') { q.state = 'back'; q.way = null; } continue; }
      if (t - q.t0 > 300) { for (const k of GOODS) { mat[k] += q.cargo[k]; q.cargo[k] = 0; } freight.splice(i, 1); }
    }
  };
  const freightFrame = () => freight.filter((q) => q.state !== 'gone').flatMap((q) => [Math.round(q.x * 10), Math.round(q.y * 10), Math.round(q.yaw * 100), q.state === 'to_hq' ? 1 : q.state === 'back' ? 2 : 0, q.side, Math.round(q.cargo.guns + q.cargo.ammo + q.cargo.armor)]);

  // ---- Settlements: production, occupation, morale, and what protects them.
  const stepSettlements = () => {
    const t = now(); if (tickNo() % 30 !== 9) return;
    for (const S of settlements) {
      let own = 0, foe = 0; around(S.x, S.y, S.R + 16, (u) => { if (u.down || !u.armed) return; if (dist(u.x, u.y, S.x, S.y) > S.R + 12) return; if (u.side === S.side) own++; else foe++; });
      if (truceOn() && foe > 0 && !S.lost) { S.incur = (S.incur || 0) + 1; if (S.incur > (accord.rules.includes('observers') ? 12 : 6)) { S.incur = 0; breakTruce(1 - S.side, `enemy troops entered ${S.name} during the truce`); } } else S.incur = 0;
      S.garrison = own; S.threat = foe; S.forts = D.structs.filter((q) => q.alive && q.side === S.side && dist(q.x, q.y, S.x, S.y) < S.R + 18).length;
      // Occupation: enemy soldiers alone in a settlement for long enough take it.
      if (foe > 0 && own === 0) S.occ += 1; else S.occ = Math.max(0, S.occ - 2);
      if (S.occ >= 15 && !S.lost) { S.lost = true; const old = S.side, nw = 1 - old; S.side = nw; S.occ = 0; S.order = null; for (const id of S.agents) { const a = civs[id]; if (a.dead) continue; a.state = 'hide'; a.inside = true; } ev.push(['settle', t, S.id, nw]); say(`${SN[nw]} forces take ${S.name}`, KN[nw], 'highlight', S.x, S.y); P[old].approval = clamp(P[old].approval - (S.kind === 'capital' ? 0.5 : 0.08), 0, 1); P[nw].approval = clamp(P[nw].approval + 0.05, 0, 1); record(old, { kind: 'outcome', text: `${S.name} has fallen to ${SN[nw]}.`, big: true }); record(nw, { kind: 'outcome', text: `We have taken ${S.name}.`, big: true }); if (P[old].homeTown === S.id) { P[old].stress = clamp(P[old].stress + 0.2, 0, 1); record(old, { kind: 'outcome', text: `My home town, ${S.name}, is lost.`, big: true }); P[old].log.learn('A President who loses his own town cannot ask others to be calm.'); } }
      else if (S.lost && foe === 0 && own > 0) { S.occ += 0; S.lost = false; S.side = S.home === S.side ? S.side : S.home; if (S.side === S.home) { say(`${SN[S.side]} liberates ${S.name}`, KN[S.side], 'highlight', S.x, S.y); ev.push(['settle', t, S.id, S.side]); record(S.side, { kind: 'outcome', text: `We have liberated ${S.name}.` }); for (const id of S.agents) { const a = civs[id]; if (!a.dead && a.state === 'hide') { a.state = 'work'; a.inside = false; } } } }
      S.threatened = foe > 0 ? t : S.threatened || 0; S.unrest = clamp(S.unrest + (foe > 0 ? 0.03 : -0.01) + (S.pop > S.popMax * 1.3 ? 0.02 : 0) - (S.forts > 0 ? 0.005 : 0), 0, 1); S.morale = clamp(S.morale + (foe > 0 ? -0.02 : 0.004) + (own > 0 ? 0.004 : 0), 0, 1);
      // How safe people feel: what they see of the enemy, what stands between them, and how frightened they are.
      // Safety is what makes a town productive; fear closes the factories.
      let fear = 0, seen = 0, working = 0;
      // At the machines means at work — someone crouched by a wall in terror is not on the production line.
      for (const id of S.agents) { const a = civs[id]; if (a.dead) continue; seen++; fear += a.fear; if (!a.inside && a.state === 'work' && a.fear < 0.5 && S.factories.some((f) => dist(a.x, a.y, f[0], f[1]) < 9)) working++; }
      S.fear = seen ? fear / seen : 0; S.working = working;
      S.safety = clamp(0.18 + 0.4 * S.morale + 0.05 * own + 0.025 * S.forts - 0.22 * foe - 0.3 * S.fear - (S.lost ? 0.5 : 0), 0.02, 1);
    }
    // The capital falling ends the war.
    for (const side of [0, 1]) { const cap = home(side) ; if (cap && cap.lost && c.endWar) { cap.fallT = (cap.fallT || 0) + 1; if (cap.fallT > 60) c.endWar(1 - side, `${SN[side]} capital ${cap.name} has fallen`); } }
    for (const side of [0, 1]) {
      const T = teams[side], Pn = P[side], mine = by(side).filter((s) => !s.lost);
      // Income: working civilians feed the war; conscription turns people into tickets.
      let inc = 0; for (const S of mine) inc += S.pop * 0.00055 * S.morale * (S.order?.kind === 'evacuate' ? 0.3 : 1) * S.prod; T.supply += inc; T.nationIncome = inc;
      // Factories: by day the towns turn safety and morale into guns, ammunition and armour. Fear slows the line — and
      // so does an empty one: output follows the citizens actually standing at the machines, and the machines standing.
      const day = clamp((c.clock().daylight - 0.1) / 0.9, 0, 1), prio = ({ supply: 1.35, armor: 1.12, defense: 0.92, air: 0.85, balanced: 1 })[Pn.priority] || 1;
      for (const S of mine) {
        const hasFacs = !!(S.facs && S.facs.length), aliveA = S.agents.filter((id) => !civs[id].dead).length;
        const facK = hasFacs ? S.facs.filter((o) => o[6] > 0).length / S.facs.length : 1; // a bombed-out works falls silent
        const hands = hasFacs ? clamp(S.working / Math.max(2, aliveA * 0.45), 0, 1) : 1; // villages still run cottage workshops
        const rate = S.pop * 0.0022 * S.safety * (0.55 + 0.45 * S.morale) * (0.15 + 0.85 * day) * prio * (S.order?.kind === 'evacuate' ? 0.25 : 1) * (0.3 + 0.7 * hands) * (0.25 + 0.75 * facK) * (hasFacs ? 1 : 0.4);
        S.output = rate;
        const room = Math.max(0, S.cap - (S.goods.guns + S.goods.ammo + S.goods.armor)), made = Math.min(rate, room);
        let g = made * 0.3, a2 = made * 0.5, ar = made * 0.2;
        if (Pn.priority === 'armor') { ar = made * 0.4; a2 = made * 0.4; g = made * 0.2; }
        else if (Pn.priority === 'defense') { g = made * 0.4; a2 = made * 0.45; ar = made * 0.15; }
        S.goods.guns += g; S.goods.ammo += a2; S.goods.armor += ar;
      }
      if (Pn.mobilize > 0 && tickNo() % 300 === 9) { let drafted = 0; for (const S of mine) { const take = S.pop * 0.01 * Pn.mobilize; S.pop = Math.max(0, S.pop - take); drafted += take; S.morale = clamp(S.morale - 0.01 * Pn.mobilize, 0, 1); } if (!(truceOn() && accord.rules.includes('no_reinforcement'))) T.tickets = Math.min(T.ticketCap, T.tickets + Math.round(drafted / 4)); Pn.approval = clamp(Pn.approval - 0.004 * Pn.mobilize, 0, 1); }
      const pop = mine.reduce((a, s) => a + s.pop, 0), morale = mine.length ? mine.reduce((a, s) => a + s.morale * s.pop, 0) / Math.max(1, pop) : 0;
      Pn.approval = clamp(Pn.approval + (morale - 0.55) * 0.003 + (T.tickets > teams[1 - side].tickets ? 0.001 : -0.001), 0, 1);
    }
  };

  // ---- Truces and treaties, from the letters.
  let truceLine = null;
  const truceOn = () => now() < truceUntil;
  let coolUntil = 0, armistice = false;
  // A ceasefire is an accord: it exists only because the Presidents have written to each other and agreed on its articles.
  const ARTICLES = ['withdraw_to_firing_line', 'demilitarised_zone', 'civilians_protected', 'no_reinforcement', 'prisoner_exchange', 'open_relief_roads', 'observers'];
  let accord = { rules: ['withdraw_to_firing_line'], t: 0 }, note = '', noteAt = 0;
  const rulesOf = (x) => (Array.isArray(x?.rules) ? [...new Set(x.rules.filter((r) => ARTICLES.includes(r)))].slice(0, 6) : []);
  const rounds = () => Math.min(letters.filter((l) => l.kind === 'letter' && l.side === 0 && l.deliveredAt).length, letters.filter((l) => l.kind === 'letter' && l.side === 1 && l.deliveredAt).length);
  const startTruce = (secs, why, arm = false, rules = ['withdraw_to_firing_line']) => { if (now() < coolUntil) return; truceBuf = rules.includes('demilitarised_zone') ? 55 : 30; accord = { rules, t: now() }; if (rules.includes('prisoner_exchange')) for (const T of teams) { T.tickets += 8; for (const S of T.squads) S.morale = Math.min(100, S.morale + 4); } if (rules.includes('open_relief_roads')) for (const T of teams) T.supply += 12; armistice = arm; coolUntil = now() + secs + 120; truceStart = now(); truceUntil = now() + secs; truceLine = lanes.map((l) => l.x); truceStart = now(); ev.push(['truce', now(), truceUntil]); say(`Ceasefire: ${why}`, 'end', 'highlight'); for (const T of teams) T.llmGen = { posture: 'hold', until: truceUntil, why: 'ceasefire' }; record(0, { kind: 'outcome', text: `A ceasefire begins: ${why}.`, big: true }); record(1, { kind: 'outcome', text: `A ceasefire begins: ${why}.`, big: true }); };
  const breakTruce = (who, why) => { if (!truceOn()) return; truceUntil = 0; armistice = false; coolUntil = now() + 45; ev.push(['truce', now(), 0]); P[who].hostility = clamp(P[who].hostility + 0.4, -1, 2); say(`The ceasefire collapses: ${why}`, 'end', 'highlight'); record(who, { kind: 'outcome', text: `I have broken the ceasefire: ${why}.`, big: true }); record(1 - who, { kind: 'outcome', text: `The ceasefire has collapsed: ${why}.`, big: true }); const broken = P[who].log.breakPromise(/ceasefire|peace|agreement/i); if (broken) record(who, { kind: 'outcome', text: `I have broken my own word: ${broken.text}`, big: true }); };
  // Terms: a way to end a quarrel without fighting. A letter may carry an offer (or a demand) to hand over a town, pull out of a strategic
  // point, send supplies or set up a demilitarised zone. Nothing happens until the other President answers "accept".
  const TERMS = ['none', 'cede_town', 'pull_back_from_point', 'send_supplies', 'demilitarised_zone'], DEMANDS = ['demand', 'ultimatum', 'threat'];
  let truceBuf = 30; const yields = [];
  const normTerms = (L2) => { const kind = TERMS.includes(L2.terms) ? L2.terms : 'none'; if (kind === 'none') return null; const target = Number.isFinite(+L2.terms_target) ? Math.round(+L2.terms_target) : -1, amount = clamp(Math.round(+L2.terms_amount || 60), 10, 150); if (kind === 'cede_town' && !settlements[target]) return null; if (kind === 'pull_back_from_point' && !objectives.find((o) => o.id === target)) return null; return { kind, target, amount }; };
  const termsText = (Tm) => (!Tm ? '' : Tm.kind === 'cede_town' ? `hand over ${settlements[Tm.target]?.name}` : Tm.kind === 'pull_back_from_point' ? `pull back from point ${objectives.find((o) => o.id === Tm.target)?.name}` : Tm.kind === 'send_supplies' ? `send ${Tm.amount} supplies` : 'a demilitarised zone along the line');
  let lastTerms = -999;
  const enact = (prop, giver) => {
    if (now() - lastTerms < 150) return false; const t = now(), Tm = prop.terms, taker = 1 - giver, G = teams[giver], K = teams[taker]; let text = '';
    if (Tm.kind === 'cede_town') { const S = settlements[Tm.target]; if (!S || S.side !== giver || S.lost) return false; S.side = taker; S.lost = S.home !== taker; S.occ = 0; S.order = null; yields.push({ x: S.x, y: S.y, r: S.R + 12, side: giver, until: t + 360 }); ev.push(['settle', t, S.id, S.side]); text = `${SN[giver]} hands ${S.name} to ${SN[taker]}`; }
    else if (Tm.kind === 'pull_back_from_point') { const o = objectives.find((q) => q.id === Tm.target); if (!o) return false; yields.push({ x: o.x, y: o.y, r: o.r + 20, side: giver, until: t + 600 }); if (o.owner === giver) o.owner = -1; text = `${SN[giver]} withdraws from point ${o.name}`; }
    else if (Tm.kind === 'send_supplies') { const a = Math.min(Tm.amount, Math.floor(G.supply * 0.5)); if (a < 5) return false; G.supply -= a; K.supply += a * 0.9; text = `${SN[giver]} sends ${a} supplies to ${SN[taker]}`; Tm.amount = a; }
    else { startTruce(240, 'a demilitarised zone is agreed'); truceBuf = 55; text = 'both armies agree a demilitarised zone'; }
    lastTerms = t; prop.enacted = { t, giver, text }; ev.push(['terms', t, giver, Tm.kind, text]); say(`Terms agreed: ${text}`, 'end', 'highlight');
    P[giver].hostility = clamp(P[giver].hostility - 0.3, -1, 2); P[taker].hostility = clamp(P[taker].hostility - 0.3, -1, 2); P[giver].approval = clamp(P[giver].approval - (Tm.kind === 'send_supplies' ? 0.02 : 0.06), 0, 1); P[taker].approval = clamp(P[taker].approval + 0.03, 0, 1); record(giver, { kind: 'outcome', text: `I have agreed to terms: ${text}.`, big: true }); record(taker, { kind: 'outcome', text: `Terms agreed: ${text}.`, big: true }); return true;
  };
  // Soldiers of the side that agreed to yield a place leave it.
  const yieldHold = (u) => {
    if (!yields.length) return false; const t = now(); for (let i = yields.length - 1; i >= 0; i--) { const y = yields[i]; if (t > y.until) { yields.splice(i, 1); continue; } if (u.side !== y.side || u.down) continue; const d = dist(u.x, u.y, y.x, y.y); if (d < y.r) { const hq = hqs[u.side], a = DM.atan2(hq.y - y.y, hq.x - y.x), gx = y.x + DM.cos(a) * (y.r + 12 + (u.id % 7)), gy = y.y + DM.sin(a) * (y.r + 12 + (u.id % 7)); u.goal = [clamp(gx, 2, L - 2), clamp(gy, 2, W - 2)]; u.task = c.A.Withdrawing; u.mode = 'safe'; u.holding = false; u.pace = 1; return true; } }
    return false;
  };
  const deliver = (L2) => {
    const to = L2.to, from = L2.from, Pt = P[to], Pf = P[from], t = now(), hk = HOSTILE[L2.intent] ?? 0;
    Pt.hostility = clamp(Pt.hostility * 0.8 + hk * 0.4, -1, 2); Pf.hostility = clamp(Pf.hostility * 0.9 + hk * 0.1, -1, 2);
    // What did they claim, and does it survive our reports? What the receiver believes depends on how fresh their picture is.
    if (L2.claims?.strength) {
      const S = teams[from], K = teams[to], rep = Pt.reports.at(-1), fresh = rep && t - rep.at < 60;
      const est = fresh && rep.theirTickets != null ? rep.theirTickets : S.tickets * (0.95 + rng.next() * 0.1), ratio = est / Math.max(1, K.tickets), slack = fresh ? 0.08 : 0.18;
      let contradict = false;
      if (L2.claims.strength === 'stronger') contradict = ratio < 1 - slack; else if (L2.claims.strength === 'weaker') contradict = ratio > 1 + slack; else contradict = Math.abs(ratio - 1) > 0.25 + slack;
      L2.verified = contradict ? 'contradicted' : 'consistent';
      if (contradict) { Pt.hostility = clamp(Pt.hostility + 0.07, -1, 2); Pf.liesCaught++; record(from, { kind: 'outcome', text: `My claims about our strength in the letter to ${Pt.name} did not survive their staff's scrutiny.` }); record(to, { kind: 'outcome', text: `${Pf.name}'s boasts do not match what our ${fresh ? 'scouts' : 'staff'} report.` }); }
    } else L2.verified = null;
    mail[to].push(L2); if (mail[to].length > 6) mail[to].shift(); L2.deliveredAt = t;
    if (L2.terms?.kind === 'pull_back_from_point') { const o = objectives.find((q) => q.id === L2.terms.target), giver = DEMANDS.includes(L2.intent) ? to : from; if (!o || o.owner !== giver) { L2.voidTerms = `${SN[giver]} does not hold point ${o?.name ?? '?'} (it is ${o && o.owner >= 0 ? `held by ${SN[o.owner]}` : 'neutral'}), so these terms are void`; L2.terms = null; } }
    if (L2.terms?.kind === 'cede_town') { const S = settlements[L2.terms.target], giver = DEMANDS.includes(L2.intent) ? to : from; if (!S || S.side !== giver) { L2.voidTerms = `${S?.name ?? 'that town'} is not held by ${SN[giver]}, so these terms are void`; L2.terms = null; } }
    if (L2.intent === 'ultimatum') Pt.ultimatum = { from, deadline: t + 120, text: L2.subject };
    const recent = mail[from].concat(mail[to]);
    // Two sides asking for the same ceasefire, or one asking and the other accepting, stops the fighting for a while.
    const prop = (id) => letters.findLast((x) => x.from === id && (x.intent === 'ceasefire' || x.intent === 'peace') && t - x.t < 300 && x.deliveredAt);
    const mine = prop(to);
    if (truceOn() && (L2.intent === 'accept' || L2.intent === 'ceasefire' || L2.intent === 'peace')) truceUntil = Math.min(truceStart + (armistice ? 1200 : 300), truceUntil + 45);
    if (truceOn() && (L2.intent === 'threat' || L2.intent === 'ultimatum' || L2.intent === 'demand') && P[to].hostility > 0.9) breakTruce(from, 'the talks have broken down');
    else if ((L2.intent === 'accept' || L2.intent === 'ceasefire' || L2.intent === 'peace') && mine) {
      // Agreement has to be reached in the letters: at least two rounds of correspondence, and written articles the other side did not strike out.
      const both = L2.intent === 'accept' ? (rulesOf(L2).length ? rulesOf(L2).filter((r) => rulesOf(mine).includes(r) || !rulesOf(mine).length) : rulesOf(mine)) : [...new Set([...rulesOf(L2), ...rulesOf(mine)])];
      const asked = L2.intent === 'accept' ? mine.intent : (L2.intent === 'peace' && mine.intent === 'peace' ? 'peace' : 'ceasefire');
      if (rounds() < 2) { say('No ceasefire yet: the Presidents have barely written to one another', 'end', 'highlight'); ev.push(['noaccord', t, from, 'too early']); note = 'your ceasefire did not start: the Presidents have not yet exchanged two rounds of letters'; noteAt = t; }
      else if (!both.length) { say(`No ceasefire yet: ${P[from].name} and ${P[to].name} have not agreed on its rules`, 'end', 'highlight'); ev.push(['noaccord', t, from, 'no agreed rules']); note = 'a ceasefire was proposed and accepted but no written rules were listed, so it did not start: list the articles (rules) in your next letter and have the other side confirm them'; noteAt = t; }
      else startTruce(asked === 'peace' ? 900 : 120, asked === 'peace' ? 'the Presidents sign an armistice' : 'the Presidents agree to stop the fighting', asked === 'peace', both);
    }
    if (L2.intent === 'accept') { const prop = letters.filter((x) => x.kind === 'letter' && x.from === to && x.terms && !x.enacted && x.deliveredAt && t - x.deliveredAt < 400).at(-1); if (prop) enact(prop, DEMANDS.includes(prop.intent) ? from : to); }
    c.end?.()?.onLetter(L2); // a capitulation ends the war
    if (armistice && truceOn() && !peace && c.end?.()) { const refused = c.end().onArmistice(accord.rules, L2.tid); if (refused) { armistice = false; note = `the peace you signed was not ratified (${refused}); it stands only as a ceasefire`; noteAt = t; } else peace = true; } // a signed peace is a treaty: the war ends here, with what was agreed
    void recent;
  };

  // ---- The chain of command: a directive leaves the Presidential office, reaches the Defence Ministry, then the general,
  // who turns it into orders for sectors and squads. Delay and noise depend on the state of that chain.
  // A President can name a squad directly ("3 Sqn" or just 3) and a place (a town, a point letter, a sector number).
  const resolveSquad = (side, s) => { const list = teams[side]?.squads || [], txt = String(s ?? '').trim().toLowerCase(); const n0 = parseInt(txt, 10); if (Number.isFinite(n0) && n0 >= 1 && n0 <= list.length) return list[n0 - 1]; return list.find((q) => q.name.toLowerCase() === txt || q.name.toLowerCase().includes(txt) || txt.includes(q.name.toLowerCase())) || null; };
  const resolveTarget = (s) => {
    const txt = String(s ?? '').trim().toLowerCase(); if (!txt) return null;
    const t2 = settlements.find((q) => q.name.toLowerCase() === txt || q.name.toLowerCase().includes(txt) || txt.includes(q.name.toLowerCase())); if (t2) return [t2.x, t2.y, t2.R * 0.55, t2.id];
    const bare = txt.replace(/^(point|objective)\s+/, ''), pt = objectives.find((o) => o.name.toLowerCase() === bare || o.name.toLowerCase() === txt); if (pt) return [pt.x, pt.y, Math.max(9, pt.r)];
    const sec = txt.match(/sector\s*(\d+)/); if (sec) { const l = lanes[clamp(Math.round(+sec[1]) - 1, 0, lanes.length - 1)]; return [l.x, l.y, 10]; }
    return null;
  };
  const generalOf = (side) => teams[side].general;
  const disseminate = (side, d) => {
    const T = teams[side], Pn = P[side], g = generalOf(side), mine = by(side), t = now(), gname = g ? `${c.RANK_SHORT[g.rank]} ${g.name}` : 'The Defence Ministry';
    const notes = [];
    if (d.posture && ['advance', 'hold', 'assault', 'counterattack'].includes(d.posture)) { if (truceOn() && (d.posture === 'assault' || d.posture === 'counterattack' || d.posture === 'advance')) breakTruce(side, `${Pn.name} orders an attack`); }
    // The general chooses the sector from the settlements the President named, or the most threatened one.
    const named = [...(d.fortify || []), ...(d.evacuate || [])].map((i) => settlements[i]).filter((s) => s && s.side === side);
    const worst = named.sort((a, b) => b.threat - a.threat)[0] || mine.filter((s) => !s.lost).sort((a, b) => b.threat - a.threat)[0];
    const gen = { why: d.why || 'presidential directive', until: t + 90, pres: true }; if (d.posture && (d.posture === 'hold' || !truceOn())) gen.posture = d.posture; if (worst) gen.focus = laneOf(worst.y);
    gen.build = d.priority === 'defense' ? 'bunker' : d.priority === 'supply' ? 'depot' : undefined; T.llmGen = gen;
    for (const i of d.evacuate || []) { const S = settlements[i]; if (S && S.side === side && !S.lost) { S.order = { kind: 'evacuate', id: nextCiv + nextLetter + (t | 0) + i, since: t, noWalk: false, sea: !!d.sea }; notes.push(`evacuate ${S.name}`); } }
    for (const i of d.shelter || []) { const S = settlements[i]; if (S && S.side === side && !S.lost) { S.order = { kind: 'shelter', id: (t | 0) + i + 7000, since: t }; notes.push(`shelter ${S.name}`); } }
    for (const i of d.fortify || []) { const S = settlements[i]; if (S && S.side === side && !S.lost) { S.order = { kind: 'labour', id: (t | 0) + i + 9000, since: t }; S.fortify = t + 180; notes.push(`fortify ${S.name}`); } }
    for (const i of d.resume || []) { const S = settlements[i]; if (S && S.side === side) { S.order = null; notes.push(`resume normal life in ${S.name}`); } }
    if (Number.isFinite(d.mobilize)) { Pn.mobilize = clamp(Math.round(d.mobilize), 0, 3); if (Pn.mobilize) notes.push(`mobilisation level ${Pn.mobilize}`); }
    if (d.roe) { Pn.roe = d.roe; notes.push(`rules of engagement: ${d.roe}`); }
    if (d.priority) { Pn.priority = d.priority; T.priority = d.priority; notes.push(`production priority: ${d.priority}`); }
    // Direct orders to named squads, at the priority the President attaches. Under a ceasefire only orders that keep
    // the peace travel: hold, garrison, fortify, withdraw — and reconnaissance. An order to advance ends it.
    const prio = clamp(Math.round(d.urgency ?? 0), 0, 2);
    for (const o of d.orders || []) {
      const sq = resolveSquad(side, o.squad), spot2 = resolveTarget(o.target);
      if (!sq || !spot2) continue;
      if (truceOn() && o.action === 'advance') { breakTruce(side, `${Pn.name} orders ${sq.name} to advance under the ceasefire`); }
      const dir = dirOf(side), r0 = spot2[2] ?? 9;
      const [ord, role] = o.action === 'advance' ? [{ x: spot2[0], y: spot2[1], r: Math.max(10, r0) }, 'line']
        : o.action === 'withdraw' ? [{ x: clamp(spot2[0] - dir * 30, 4, L - 4), y: spot2[1], r: 8, hold: true }, 'reserve']
        : o.action === 'scout' ? [{ x: clamp(spot2[0] - dir * 24, 4, L - 4), y: spot2[1], r: 8, hold: true }, 'line']
        : [{ x: spot2[0], y: spot2[1], r: r0, hold: true }, 'line'];
      if (c.orderSquad?.(side, sq.id, ord, role, prio)) notes.push(`${sq.name} to ${o.action} ${o.target}${prio === 2 ? ' (override)' : prio === 1 ? ' (priority)' : ''}`);
      if (o.action === 'fortify' && spot2[3] !== undefined) { const S = settlements[spot2[3]]; if (S && S.side === side && !S.lost) { S.order = { kind: 'labour', id: (t | 0) + spot2[3] + 9000, since: t }; S.fortify = t + 180; notes.push(`fortify ${S.name}`); } }
    }
    // And the recon team goes where the President sends it.
    if (Number.isInteger(d.scoutPoint)) { const o = objectives.find((q) => q.id === d.scoutPoint); if (o && dispatchScout(side, o.x, o.y, `point ${o.name}`)) notes.push(`recon team sent to point ${o.name}`); }
    if (Number.isInteger(d.scoutSettle)) { const S = settlements[d.scoutSettle]; if (S && dispatchScout(side, S.x, S.y, S.name)) notes.push(`recon team sent to ${S.name}`); }
    if (d.posture) notes.unshift(`posture ${d.posture}`);
    const text = `${gname} issues operational orders under the President's directive: ${notes.join(', ') || 'no change'}`;
    say(text, KN[side], 'order', worst?.x ?? null, worst?.y ?? null); ev.push(['order', t, side, text, prio]);
  };
  const wishHook = (T) => { const out = [], dir = dirOf(T.side); for (const S of by(T.side)) { if (S.lost || !(S.fortify > now())) continue; const ex = S.x + dir * (S.R * 0.7); for (const [score, type, dx, dy] of [[7.5, 'bunker', 0, 0], [7, 'mg_nest', 0, 14], [6.8, 'trench', -3, -12], [6.5, 'sandbags', 3, 20], [6, 'aid_post', -dir * 8, 0], [5.8, 'watchtower', 0, -18], [5.5, 'wire', dir * 12, 0]]) out.push([score, type, ex + dx * (type === 'aid_post' ? 0 : 1), S.y + dy, 8, `defending ${S.name}`]); } return out; };
  dctx.wishHook = wishHook;
  // Rules of engagement: no deliberate bombardment of a place full of civilians, unless the President has said anything goes.
  const roeBlocks = (side, x, y) => P[side].roe !== 'free' && settlements.some((S) => S.side !== side && !S.lost && dist(S.x, S.y, x, y) < S.R + (P[side].roe === 'strict' ? 24 : 4) && S.pop > 40);
  dctx.roeBlocks = roeBlocks;
  dctx.hooks = {
    blast: (x, y, power, radius, side) => { for (const S of settlements) { if (dist(S.x, S.y, x, y) > S.R + radius + 6) continue; for (const id of S.agents) { const a = civs[id]; if (a.dead) continue; const d = dist(a.x, a.y, x, y); if (d < radius * 3 + 10) { a.fear = 1; if (a.inside && d < radius * 0.6 && power > 70) { /* the house comes down */ hurt({ ...a, inside: false, dead: false }, 0, ''); } if (!a.inside && d < radius) hurt(a, power * (1 - d / (radius + 0.5)), 'blast'); else if (a.inside && d < radius * 0.8 && power > 60 && rng.next() < 0.25) { a.inside = false; hurt(a, power * 0.5, 'blast'); } } } } },
    shot: (x, y) => { for (const S of settlements) if (dist(S.x, S.y, x, y) < S.R + 30) for (const id of S.agents) { const a = civs[id]; if (!a.dead && !a.inside && dist(a.x, a.y, x, y) < 28) a.fear = Math.min(1, a.fear + 0.08); } },
  };

  const words = (t) => new Set(String(t).toLowerCase().match(/[a-z']{4,}/g) || []), jaccard = (a, b) => { let i = 0; for (const x of a) if (b.has(x)) i++; return i / Math.max(1, a.size + b.size - i); };
  // ---- Requests to the Presidents, and what comes back.
  // What the President's adviser knows: the true, current figures for both sides. Unlike the President's own facts, nothing here is late or estimated.
  const briefing = () => {
    const t = now(), side = (s) => { const T = teams[s], mine = by(s), alive = soldiers.filter((u) => u.side === s && !u.down && !u.inTruck).length; return { side: SN[s], tickets: T.tickets, kills: T.kills, deaths: T.deaths, supply: Math.round(T.supply), morale: Math.round(T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length), soldiersInTheField: alive, posture: T.posture, pointsHeld: objectives.filter((o) => o.kind === 'point' && o.owner === s).map((o) => o.name), towns: mine.map((q) => ({ id: q.id, name: q.name, kind: q.kind, holder: SN[q.side], originalOwner: SN[q.home], population: Math.round(q.pop), defenders: q.garrison, enemiesNear: q.threat, occupied: !!q.lost })), civiliansKilled: Math.round(P[s].civDead), approval: Math.round(P[s].approval * 100), roe: P[s].roe }; };
    return { time: Math.round(t), ceasefire: truceOn() ? { secondsLeft: Math.round(truceUntil - t), rules: accord.rules } : null, roundsOfLetters: rounds(), points: objectives.filter((o) => o.kind === 'point').map((o) => ({ id: o.id, name: o.name, holder: o.owner < 0 ? 'nobody' : SN[o.owner] })), azure: side(0), crimson: side(1), termsAgreed: letters.filter((l) => l.enacted).map((l) => l.enacted.text) };
  };
  const facts = (side) => {
    const T = teams[side], E = teams[1 - side], Pn = P[side], mine = by(side), t = now(), foeP = P[1 - side];
    const front = side ? 1 - lanes.reduce((a, l) => a + l.x, 0) / lanes.length / L : lanes.reduce((a, l) => a + l.x, 0) / lanes.length / L, held = objectives.filter((o) => o.kind === 'point' && o.owner === side).length, all = objectives.filter((o) => o.kind === 'point').length;
    const mailIn = mail[side].slice(-2).map((m) => ({ from: m.fromName, intent: m.intent, subject: m.subject, body: m.body.slice(0, 260), t: Math.round(m.t), terms: termsText(m.terms), termsKind: m.terms?.kind || 'none', rules: (m.rules || []).join(', '), termsTarget: m.terms?.target ?? -1, enacted: !!m.enacted, claims: m.claims || null, verified: m.verified || null })), sent = letters.filter((l) => l.side === side && l.kind === 'letter').slice(-2).map((m) => ({ intent: m.intent, subject: m.subject, body: m.body.slice(0, 160) }));
    const events = c.recent ? c.recent(side, 6) : [], pops = (arr) => Math.round(arr.reduce((a, s) => a + s.pop, 0));
    // What the staff would put on the President's desk: each option with what it costs and what it might gain.
    const options = [], trips = (s) => Math.ceil(s.agents.filter((id) => !civs[id].dead).length / 18), obeyAvg = (s) => { const a = s.agents.map((id) => civs[id]).filter((q) => !q.dead); return (a.reduce((x, q) => x + q.obey, 0) / Math.max(1, a.length)) * (0.45 + 0.55 * Pn.approval); };
    for (const s of mine.filter((q) => !q.lost).sort((a, b) => b.threat - a.threat).slice(0, 2)) { const tr = trips(s); options.push(`Evacuate ${s.name} (pop ${Math.round(s.pop)}, ${s.threat} enemy troops near): about ${tr} bus trips costing ${tr * 6} supply (you hold ${Math.round(T.supply)}); roughly ${Math.round(obeyAvg(s) * 100)}% of people would comply`); }
    const weak = mine.filter((q) => !q.lost && q.garrison < 2).sort((a, b) => b.pop - a.pop)[0]; if (weak) options.push(`Fortify ${weak.name} (pop ${Math.round(weak.pop)}, ${weak.garrison} defenders, ${weak.forts} defences): about 20 wood and 25 scrap (you have ${Math.round(T.wood || 0)} and ${Math.round(T.scrap || 0)}), built by pioneers and civilian labour over a few minutes`);
    options.push(`Mobilise one more level: about ${Math.round(pops(mine) * 0.01 / 4)} tickets every 10 s, approval falls about 0.4%`);
    options.push(truceOn() ? 'Break the ceasefire and attack: gains the initiative, loses the goodwill and risks the towns' : `Propose a ceasefire or peace: hostility is ${Math.round(Pn.hostility * 100)}%, and the enemy ${E.tickets > T.tickets ? 'leads' : 'trails'} on tickets by ${Math.abs(E.tickets - T.tickets)}`);
    options.push(`Rules of engagement: "strict" spares enemy towns and costs you artillery, bombers and tank fire there; "free" does not`);
    const toll = c.toll?.()?.factsFor(side) || null;
    const war = c.end?.()?.factsFor(side) || null, seasonLeft = Math.round((c.maxT ?? 1e9) - t);
    return { war, seasonLeft, toll, side, name: Pn.name, nation: Pn.nation, enemyNation: foeP.nation, persona: Pn.persona, temper: Pn.temper, t: Math.round(t), clock: c.clock().label, weather: c.weatherKind?.() || 'clear', approval: Math.round(Pn.approval * 100), stress: Math.round(Pn.stress * 100), hostility: Math.round(Pn.hostility * 100), pop: Math.round(mine.reduce((a, s) => a + s.pop, 0)), civDead: Math.round(Pn.civDead), refugees: Math.round(mine.reduce((a, s) => a + s.evacuated, 0)), tickets: T.tickets, negotiation: { rounds: rounds(), accordInForce: truceOn() ? accord.rules : [], articles: ARTICLES, note: noteAt > now() - 150 ? note : '' }, enemyTickets: c.command?.() ? c.command().intel(side).enemyTickets : E.tickets, orders: c.command?.()?.report(side) || null, points: objectives.filter((o) => o.kind === 'point').map((o) => ({ id: o.id, name: o.name, who: o.owner === side ? 'yours' : o.owner < 0 ? 'neutral' : 'enemy', dist: Math.round(dist(o.x, o.y, hqs[side].x, hqs[side].y)) })), yieldTowns: mine.filter((q) => !q.lost && (q.threat >= 3 || q.garrison < 2)).sort((a, b) => b.threat - a.threat).slice(0, 2).map((q) => ({ id: q.id, name: q.name, pop: Math.round(q.pop), enemies: q.threat })), supply: Math.round(T.supply), income: Math.round((T.nationIncome || 0) * 10) / 10, wood: Math.round(T.wood || 0), scrap: Math.round(T.scrap || 0), morale: Math.round(T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length), front: Math.round(front * 100), held, objectives: all, enemyLosses: E.deaths, enemyCivDead: Math.round(foeP.civDead), ownPop: pops(mine), enemyPop: pops(by(1 - side)), options, armistice, tanks: D.tanks.filter((q) => q.side === side && !q.dead).length, enemyTanks: D.tanks.filter((q) => q.side !== side && !q.dead).length, kills: T.kills, losses: T.deaths, general: T.general ? `${c.RANK_SHORT[T.general.rank]} ${T.general.name}` : 'vacant', mobilize: Pn.mobilize, roe: Pn.roe, priority: Pn.priority, truce: truceOn() ? Math.round(truceUntil - t) : 0, ultimatum: Pn.ultimatum && Pn.ultimatum.deadline > t ? { text: Pn.ultimatum.text, secs: Math.round(Pn.ultimatum.deadline - t) } : null, mail: mailIn, sent, sentIntents: letters.filter((l) => l.side === side && l.kind === 'letter').slice(-4).map((l) => l.intent), nSent: letters.filter((l) => l.side === side && l.kind === 'letter').length, events,
      identity: Pn.identity, journal: Pn.log.recent(8), lessons: Pn.log.lessons.slice(-6), promises: Pn.log.promises(), mood: Pn.stress * 100 > 65 ? 'exhausted and short-tempered' : Pn.stress * 100 > 40 ? 'tired and worried' : Pn.approval < 0.35 ? 'politically besieged' : Pn.approval > 0.65 ? 'confident' : 'steady',
      // What the President believes, and how stale it is: the staff picture runs late; a recon team's word is exact but ages.
      intel: (() => { const tm = scouts[side], rep = Pn.reports.at(-1); return { team: tm.state === 'down' ? `lost, a new team in ${Math.max(0, Math.round(tm.downUntil - t))}s` : tm.state === 'idle' ? 'ready' : `${tm.state} ${tm.label}`.trim(), reportAge: rep ? Math.round(t - rep.at) : null, report: rep ? { label: rep.label, enemies: rep.enemies, own: rep.own, structs: rep.structs, tanks: rep.tanks, theirTickets: rep.theirTickets } : null }; })(),
      squads: T.squads.filter((S) => S.members.some((u) => !u.down)).map((S) => { const m = S.members.filter((u) => !u.down), cx = m.reduce((a, u) => a + u.x, 0) / m.length, cy = m.reduce((a, u) => a + u.y, 0) / m.length, o = objectives.filter((q) => q.kind === 'point').reduce((b, q) => (!b || dist(q.x, q.y, cx, cy) < dist(b.x, b.y, cx, cy) ? q : b), null); return { name: S.name, kind: S.kind, alive: m.length, morale: Math.round(S.morale), job: S.role, near: o ? o.name : '', yourOrder: (S.presUntil || 0) > t }; }),
      infoAge: { staff: 40, recon: Pn.reports.at(-1) ? Math.round(t - Pn.reports.at(-1).at) : null },
      settlements: mine.map((s) => ({ id: s.id, name: s.name, kind: s.kind, pop: Math.round(s.pop), morale: Math.round(s.morale * 100), defenders: s.garrison, enemies: s.threat, defences: s.forts, order: s.order?.kind || (s.lost ? 'OCCUPIED' : 'none'), dist: Math.round(Math.min(...[0, 1].map(() => 1e9), ...objectives.filter((o) => o.owner !== side && o.kind === 'point').map((o) => dist(o.x, o.y, s.x, s.y)))) })) };
  };
  const push = (kind, side, prio, f) => { const key = `${kind}${side}`; if (reqs.has(key)) return; reqs.set(key, { id: nextReq++, kind, side, key, prio, t: now(), facts: f, allowed: { settlements: by(side).map((s) => s.id), acts: PRES_ACTS } }); };
  const wants = () => {
    if (!llmOn || tickNo() % 30 !== 13) return; const t = now(); for (const [k, r] of reqs) if (t - r.t > (r.sent ? 240 : 150)) reqs.delete(k); // a question a model is still answering is kept: slow models used to lose their answers
    for (const side of [0, 1]) { const Pn = P[side]; if (t >= Pn.nextDir) { Pn.nextDir = t + 38; push('pres_directive', side, 3, facts(side)); } if (t >= Pn.replyAt && Pn.replyAt > 0) { Pn.replyAt = 0; push('pres_letter', side, 6, facts(side)); } else if (t >= Pn.nextMail || t - Pn.lastLetter > 85) { Pn.nextMail = t + 48; push('pres_letter', side, 2, facts(side)); } if (t >= Pn.nextOffice) { Pn.nextOffice = t + 150; push('pres_office', side, 1, facts(side)); } }
  };
  const poll = (n = 1, side = null) => { const t0 = now(), pr = (r) => r.prio + (t0 - r.t) / 30; const list = [...reqs.values()].filter((r) => !r.sent && (side === null || r.side === side)).sort((a, b) => pr(b) - pr(a) || a.id - b.id).slice(0, n); /* waiting raises a question's priority, so the President's address is not starved by letters and directives */ for (const r of list) { r.sent = true; r.facts = { ...facts(r.side), avoid: r.facts?.avoid }; } /* the staff's picture is refreshed at the moment the model is asked, not when the request was queued */ return list; };
  const fail = (key) => { reqs.delete(key); };
  const asIds = (a, side) => (Array.isArray(a) ? a.map(Number).filter((i) => Number.isInteger(i) && settlements[i]?.side === side) : []);
  const apply = (res) => {
    const side = res.side, Pn = P[side], t = now(); reqs.delete(res.key); if (!Pn || !res) return false;
    const stamp = { model: res.model || '', ms: res.ms || 0, mock: !!res.mock }; if (res.model && !res.mock) Pn.lastModel = res.model;
    if (res.kind === 'pres_directive') {
      const d = res.directive || {}, why = String(d.why || res.why || '').slice(0, 160), expect = String(d.expect || res.expect || '').slice(0, 180), priv = String(d.private || res.private || '').slice(0, 220), dd = { sea: !!d.sea, posture: ['advance', 'hold', 'assault', 'counterattack'].includes(d.posture) ? d.posture : null, priority: ['supply', 'defense', 'armor', 'air', 'balanced'].includes(d.priority) ? d.priority : null, evacuate: asIds(d.evacuate, side), shelter: asIds(d.shelter, side), fortify: asIds(d.fortify, side), resume: asIds(d.resume, side), mobilize: Number.isFinite(+d.mobilize) ? +d.mobilize : null, roe: ['strict', 'normal', 'free'].includes(d.roe) ? d.roe : null, why,
        urgency: Number.isFinite(+d.urgency) ? clamp(Math.round(+d.urgency), 0, 2) : 0,
        orders: Array.isArray(d.orders) ? d.orders.slice(0, 3).map((o) => ({ squad: String(o?.squad ?? '').slice(0, 12), action: ['hold', 'advance', 'withdraw', 'garrison', 'fortify', 'scout'].includes(o?.action) ? o.action : null, target: String(o?.target ?? '').slice(0, 40) })).filter((o) => o.squad && o.action && o.target) : [],
        scoutPoint: Number.isFinite(+d.scout_point) && objectives.find((o) => o.id === Math.round(+d.scout_point)) ? Math.round(+d.scout_point) : null,
        scoutSettle: Number.isFinite(+d.scout_settle) && settlements[Math.round(+d.scout_settle)] ? Math.round(+d.scout_settle) : null };
      if (!dd.posture && !dd.priority && !dd.evacuate.length && !dd.shelter.length && !dd.fortify.length && !dd.resume.length && dd.mobilize === null && !dd.roe && !dd.orders.length && dd.scoutPoint === null && dd.scoutSettle === null) return false;
      // The directive takes time to travel: a vacant general or a headquarters under fire slows it down; a marked-urgent dispatch rides first.
      const delay = Math.max(2, 6 + (generalOf(side) ? 0 : 16) + (hqs[side].hp < hqs[side].max * 0.5 ? 8 : 0) - dd.urgency * 3);
      Pn.pending.push({ at: t + delay, d: dd }); const entry = { t: Math.round(t * 10) / 10, side, who: Pn.name, kind: 'directive', text: summarize(dd), why, expect, private: priv, ...stamp }; dirLog.push(entry); if (dirLog.length > 200) dirLog.shift(); ev.push(['directive', t, entry]); say(`${Pn.name}: ${entry.text}`, KN[side], 'president');
      Pn.decisions++; Pn.lastDecision = { t, text: entry.text, why, expect, private: priv };
      record(side, { kind: 'decision', text: `Directive: ${entry.text}`, why, expect, note: priv, big: true });
      return true;
    }
    if (res.kind === 'pres_letter') {
      const L2 = res.letter || {}, intent = Object.keys(HOSTILE).includes(L2.intent) ? L2.intent : 'none', body = String(L2.body || '').replace(/\s+/g, ' ').trim().slice(0, 900), subject = String(L2.subject || 'Correspondence').slice(0, 90), expect = String(L2.expect || res.expect || '').slice(0, 180), priv = String(L2.private || res.private || '').slice(0, 220);
      if (!body) return false;
      if (L2.name && !Pn.named && !res.mock) { const nm = String(L2.name).replace(/^(president|madam president|mr\.?|ms\.?)\s+/i, '').replace(/[^\p{L}\p{M}'. -]/gu, '').trim().slice(0, 32); if (nm.length >= 4 && nm.includes(' ') && !P[1 - side].name.endsWith(nm)) { const oldName = Pn.name; Pn.name = `President ${nm}`; Pn.identity.name = nm; Pn.named = true; const other = P[1 - side].identity; if (other.bond) other.bond = other.bond.split(oldName).join(Pn.name); ev.push(['named', now(), side, Pn.name]); record(side, { kind: 'identity', text: `I have taken the name ${Pn.name}.` }); } }
      if (!res.mock) { const w = words(body), recent = letters.filter((l) => l.kind === 'letter').slice(-4); if (recent.some((l) => jaccard(w, words(l.body)) > 0.55)) { res.dup = true; return false; } }
      const entry = { id: nextLetter++, tid: c.cause ? c.cause() : 0, t, side, from: side, to: 1 - side, fromName: Pn.name, nation: Pn.nation, kind: 'letter', intent, subject, body, draft: String(L2.draft || '').slice(0, 900), revised: !!L2.revised, advice: L2.advice || null, terms: normTerms(L2), rules: rulesOf(L2), expect, private: priv, claims: (L2.claims && typeof L2.claims === 'object') ? (() => { const cl2 = { strength: ['weaker', 'even', 'stronger'].includes(L2.claims.strength) ? L2.claims.strength : null, posture: ['defending', 'holding', 'advancing'].includes(L2.claims.posture) ? L2.claims.posture : null }; return cl2.strength || cl2.posture ? cl2 : null; })() : null, ...stamp }; letters.push(entry); ev.push(['letter', t, entry]); Pn.lastIntent = intent; Pn.lastLetter = t; Pn.pending.push({ at: t + courier, letter: entry }); say(`${Pn.name} writes to ${P[1 - side].name}: ${subject}`, KN[side], 'president');
      Pn.decisions++; Pn.lastDecision = { t, text: `Letter to ${P[1 - side].name}: ${subject}`, why: '', expect, private: priv };
      record(side, { kind: 'letter', text: `To ${P[1 - side].name}: "${subject}" (${intent}) — ${body.slice(0, 180)}`, expect, note: priv, big: true });
      if (['ceasefire', 'peace', 'accept', 'alliance'].includes(intent)) record(side, { kind: 'promise', text: `I have told ${P[1 - side].name} that I seek ${intent === 'accept' ? 'an agreement' : intent}.`, expect });
      return true;
    }
    if (res.kind === 'pres_office') {
      const o = res.office || {}, F = ['state', 'situation', 'assessment', 'goals', 'plans', 'concerns', 'outlook'], sec = {}; for (const k of F) sec[k] = String(o[k] || '').replace(/\s+/g, ' ').trim().slice(0, 520); if (!sec.state && !sec.situation) return false;
      const lesson = String(o.lesson || res.lesson || '').slice(0, 200), priv = String(o.private || res.private || '').slice(0, 220);
      const entry = { id: nextLetter++, t, side, from: side, to: -1, fromName: Pn.name, nation: Pn.nation, kind: 'office', n: ++Pn.officeN, subject: `Letter from the Office of the President, no. ${Pn.officeN}`, sections: sec, lesson, private: priv, ...stamp }; letters.push(entry); ev.push(['letter', t, entry]); say(`${Pn.name} publishes a letter from office`, KN[side], 'president');
      if (lesson) Pn.log.learn(lesson);
      record(side, { kind: 'reflection', text: `Letter from Office no. ${Pn.officeN}: ${sec.assessment || sec.state}`.slice(0, 240), note: priv, big: true });
      return true;
    }
    return false;
  };
  const summarize = (d) => [d.posture && `posture ${d.posture}`, d.priority && `priority ${d.priority}`, d.evacuate.length && `evacuate ${d.evacuate.map((i) => settlements[i].name).join(', ')}`, d.shelter.length && `shelter ${d.shelter.map((i) => settlements[i].name).join(', ')}`, d.fortify.length && `fortify ${d.fortify.map((i) => settlements[i].name).join(', ')}`, d.resume.length && `resume ${d.resume.map((i) => settlements[i].name).join(', ')}`, d.mobilize !== null && `mobilise ${d.mobilize}`, d.roe && `ROE ${d.roe}`, ...(d.orders || []).map((o) => `${o.squad} to ${o.action} ${o.target}`), Number.isInteger(d.scoutPoint) && `recon to point ${objectives.find((o) => o.id === d.scoutPoint)?.name}`, Number.isInteger(d.scoutSettle) && `recon to ${settlements[d.scoutSettle]?.name}`, d.urgency === 2 ? 'OVERRIDE' : d.urgency === 1 ? 'priority' : ''].filter(Boolean).join('; ');

  // ---- Each second: stress and approval, the numbers the charts are made of.
  const analytics = () => {
    if (tickNo() % 30 !== 21) return; const t = now();
    for (const side of [0, 1]) { const Pn = P[side], T = teams[side], held = objectives.filter((o) => o.kind === 'point' && o.owner === side).length, lost = Math.max(0, Pn.prev.held - held), lossRate = Math.max(0, Pn.prev.tickets - T.tickets), civNew = Math.max(0, Pn.civDead - Pn.prev.civ);
      const shortage = clamp(1 - T.supply / 120, 0, 1), occupied = by(side).filter((s) => s.lost).length;
      Pn.flow.loss = Pn.flow.loss * 0.9 + lossRate * 0.1; Pn.flow.civ = Pn.flow.civ * 0.9 + civNew * 0.1; Pn.flow.land = Pn.flow.land * 0.9 + lost * 0.3;
      Pn.stress = clamp(Pn.stress * 0.95 + 0.05 * clamp(Pn.flow.loss * 0.5 + Pn.flow.civ * 0.15 + shortage * 0.5 + Pn.flow.land + occupied * 0.3 + (1 - Pn.approval) * 0.3, 0, 1) * 1, 0, 1);
      Pn.prev = { tickets: T.tickets, civ: Pn.civDead, held };
      if (Pn.ultimatum && t > Pn.ultimatum.deadline) { const from = Pn.ultimatum.from; Pn.hostility = clamp(Pn.hostility + 0.3, -1, 2); record(side, { kind: 'outcome', text: `The ultimatum from ${P[from]?.name || 'the other President'} expired without an answer; I will not forget it.`, big: true }); Pn.ultimatum = null; }
    }
  };
  const pendingTick = () => { const t = now(); for (const Pn of P) for (let i = Pn.pending.length - 1; i >= 0; i--) { const q = Pn.pending[i]; if (t < q.at) continue; Pn.pending.splice(i, 1); if (q.d) { disseminate(Pn.side, q.d); Pn.lastDir = q.d; } if (q.letter) { deliver(q.letter); P[q.letter.to].replyAt = t + 5 + 3 * P[q.letter.to].side; } } };
  const step = () => {
    const tk = tickNo(); stepSettlements(); analytics(); pendingTick(); wants(); stepBuses(); stepFreight(); stepBoats(); stepScouts();
    // Civilians think a few at a time and move every tick.
    for (let i = tk % 6; i < civs.length; i += 6) thinkCiv(civs[i], now());
    for (const a of civs) { if (a.dead) continue; moveCiv(a); }
    // Stray rounds: a bullet that passes through a settlement can hit someone out in the open.
    if (tk % 3 === 0) for (const b of bullets) for (const S of settlements) { if (Math.abs(b.x - S.x) > S.R + 4 || Math.abs(b.y - S.y) > S.R + 4) continue; for (const id of S.agents) { const a = civs[id]; if (!a.dead && !a.inside && Math.abs(a.x - b.x) < 0.8 && Math.abs(a.y - b.y) < 0.8 && b.z < 2) { hurt(a, b.dmg * 0.8, 'shot'); break; } } }
    for (const bs of buses) if (bs.state !== 'gone') { /* hits on buses come from blasts */ }
    if (truceUntil > 0 && now() > truceUntil && !peace) { if (armistice && !c.end?.()) { peace = true; ev.push(['truce', now(), 0]); c.endWar?.(-1, 'the armistice holds and the war is over'); } else { ev.push(['truce', now(), 0]); say('The ceasefire has run out and the war resumes', 'end', 'highlight'); } truceUntil = 0; }
  };
  // Blasts and fire reaching a bus.
  const busHit = (x, y, power, radius) => { for (const b of buses) if (b.state !== 'gone' && dist(b.x, b.y, x, y) < radius + 2.5) { b.hp -= power; if (b.hp <= 0) { b.state = 'gone'; for (const a of b.cargo) { a.state = 'work'; a.inside = false; a.x = b.x; a.y = b.y; kill(a, 'bus'); } b.cargo = []; say(`A civilian bus is destroyed`, KN[b.side], 'civil', b.x, b.y); } } };
  const freightHit = (x, y, power, radius) => { for (let i = freight.length - 1; i >= 0; i--) { const q = freight[i]; if (q.state === 'gone' || dist(q.x, q.y, x, y) > radius + 2.5) continue; q.hp -= power; if (q.hp <= 0) { const load = Math.round(q.cargo.guns + q.cargo.ammo + q.cargo.armor); freight.splice(i, 1); say(`${SN[q.side]} freight truck destroyed${load ? ` with ${load} loads aboard` : ''}`, KN[q.side], 'highlight', q.x, q.y); } } };
  const prevBlast = dctx.hooks.blast; dctx.hooks.blast = (x, y, p, r, s) => { prevBlast(x, y, p, r, s); busHit(x, y, p, r); freightHit(x, y, p, r); scoutHit(x, y, p, r); };

  // Soldiers fire on the other side's civilians when they have no soldier to fire at, unless their President has forbidden it.
  const shootCiv = (u) => {
    if (truceOn() || P[u.side].roe === 'strict' || u.cool > 0 || u.reload > 0 || u.ammo <= 0 || u.w.mortar || u.suppressed > 1.2 || u.pose === c.POSE.RUN) return false;
    const reach = u.w.range - 1.6; let best = null, bd = reach;
    for (const S of settlements) { if (S.side === u.side || dist(S.x, S.y, u.x, u.y) > S.R + reach) continue; for (const id of S.agents) { const a = civs[id]; if (a.dead || a.inside || a.state === 'waiting' || a.state === 'evac' || a.state === 'walk') continue; const d = dist(a.x, a.y, u.x, u.y); if (d < bd && c.lineClear(u.x, u.y, 1.45, a.x, a.y, 1.0)) { bd = d; best = a; } } }
    if (!best) return false; c.fire(u, { x: best.x, y: best.y, vx: best.vx, vy: best.vy }, 1.0); best.fear = 1; return true;
  };
  // What a squad is sent to do about towns: defend or retake its own, garrison the ones it has taken, attack the enemy's.
  const prize = (me, S, cx, cy, counts) => {
    if (truceOn() || S.id % 3 !== 0) return null; const T = teams[me], dir = dirOf(me), posture = T.posture, list = [];
    for (const s of settlements) { const d = dist(s.x, s.y, cx, cy); if (d > 300) continue; const key = `s${s.id}`; if ((counts[key] || 0) >= 2) continue;
      if (s.side === me && (s.threat > 0 || s.lost) && s.garrison < 3) list.push([d - 80, s, true]); else if (s.side === me && s.home !== me && s.garrison < 2) list.push([d - 40, s, true]); else if (s.side !== me && (posture === 'advance' || posture === 'assault' || posture === 'counterattack')) list.push([d, s, false]); }
    list.sort((a, b) => a[0] - b[0]); const pick = list[0]; if (!pick) return null; const s = pick[1]; counts[`s${s.id}`] = (counts[`s${s.id}`] || 0) + 1;
    return pick[2] ? { x: s.x, y: s.y, r: s.R * 0.5, hold: true } : { x: s.x - dir * 4, y: s.y, r: s.R * 0.55 };
  };
  // ---- The sea. Each country has a harbour on its own coast; ships come in from over the horizon for one of two jobs: unarmed
  // transports that take evacuees off the map, or supply ships that unload stores. They cannot be shot at from the land.
  const ports = [[3.5, W * 0.2], [L - 3.5, W * 0.8]], boatList = [], portWait = [[], []]; let nextBoat = 0;
  const spawnBoat = (side, purpose) => { const p = ports[side], dir = dirOf(side); boatList.push({ id: nextBoat++, side, purpose, x: p[0] - dir * 190, y: p[1] - 50, vx: 0, vy: 0, yaw: 0, state: 'in', wait: 0, load: 0, t0: now() }); };
  const stepBoats = () => {
    const t = now(), tk = tickNo();
    if (tk % 30 === 17) for (const side of [0, 1]) {
      const T = teams[side], p = ports[side], q = portWait[side].filter((a) => !a.dead && a.state === 'port'); portWait[side] = q; const active = (purpose) => boatList.some((b) => b.side === side && b.purpose === purpose && b.state !== 'gone');
      let threat = 0; around(p[0], p[1], 70, (u) => { if (u.side !== side && !u.down && u.armed) threat++; });
      if (threat) continue;
      if (q.length >= 3 && !active(0) && T.supply >= 6) { T.supply -= 6; spawnBoat(side, 0); }
      else if (!active(1) && t >= (T.nextSupplyBoat || 70) && T.supply < 300) { T.nextSupplyBoat = t + 110; spawnBoat(side, 1); }
    }
    for (const b of boatList) {
      if (b.state === 'gone') continue; const p = ports[b.side], dir = dirOf(b.side), T = teams[b.side];
      if (b.state === 'dock') {
        b.wait += DT;
        if (b.wait > 6) { if (b.purpose === 0) { const here = portWait[b.side].filter((a) => !a.dead && a.state === 'port').slice(0, 40); for (const a of here) { const S = settlements[a.st]; S.pop = Math.max(0, S.pop - a.w); S.evacuated += a.w; a.state = 'gone'; a.inside = true; b.load++; } portWait[b.side] = portWait[b.side].filter((a) => a.state === 'port'); if (b.load) say(`${SN[b.side]} transport leaves with ${b.load} evacuee${b.load === 1 ? '' : 's'} (each stands for many)`, KN[b.side], 'civil', p[0], p[1]); } else { T.supply += 45; b.load = 45; say(`${SN[b.side]} supply ship unloads at the harbour`, KN[b.side], 'civil', p[0], p[1]); } b.state = 'out'; b.wait = 0; }
        continue;
      }
      const gx = b.state === 'in' ? p[0] - dir * 7 : p[0] - dir * 210, gy = b.state === 'in' ? p[1] : p[1] + 60, dx = gx - b.x, dy = gy - b.y, d = DM.hypot(dx, dy) || 1;
      if (b.state === 'in' && d < 3) { b.state = 'dock'; b.vx = b.vy = 0; continue; } if (b.state === 'out' && d < 6) { b.state = 'gone'; continue; }
      b.vx += (dx / d * 6 - b.vx) * 0.04; b.vy += (dy / d * 6 - b.vy) * 0.04; b.x += b.vx * DT; b.y += b.vy * DT; b.yaw = DM.atan2(b.vx, b.vy);
    }
    for (let i = boatList.length - 1; i >= 0; i--) if (boatList[i].state === 'gone') boatList.splice(i, 1);
  };
  const boatFrame = () => boatList.flatMap((b) => [Math.round(b.x * 10), Math.round(b.y * 10), Math.round(b.yaw * 100), b.purpose, b.side, b.load]);
  // A ceasefire pulls the armies apart: each side withdraws to its own firing line, a buffer short of the line of contact, and holds
  // there. Nobody stays mixed in with the enemy.
  const truceHold = (u) => {
    if (yieldHold(u)) return true;
    if (!truceOn() || !truceLine) return false; const li = laneOf(u.y), near = [truceLine[li - 1], truceLine[li] ?? truceLine[0], truceLine[li + 1]].filter((v) => v !== undefined), line = u.side ? Math.max(...near) : Math.min(...near) /* the most cautious of this lane and its neighbours, so nobody stands across a lane boundary from the enemy */, lim = u.side ? line + truceBuf : line - truceBuf, bad = u.side ? u.x < lim + 2 : u.x > lim - 2;
    if (!accord.rules.includes('withdraw_to_firing_line') && !accord.rules.includes('demilitarised_zone')) { u.goal = null; u.task = c.A.Holding; u.mode = 'fight'; u.holding = true; return true; }
    if (bad) { const gx = u.side ? lim + 4 + (u.id % 9) : lim - 4 - (u.id % 9); if (!u.goal || Math.abs(u.goal[0] - gx) > 12) u.goal = [gx, clamp(u.y + ((u.id % 5) - 2) * 1.6, 2, W - 2)]; u.task = c.A.Withdrawing; u.mode = 'safe'; u.holding = false; u.pace = 1; return true; }
    u.goal = null; u.mode = 'fight'; u.task = c.A.Holding; u.holding = true; return true;
  };
  const civFrame = () => { const out = new Int16Array(civs.length * 4); civs.forEach((a, i) => { const hid = a.inside || a.state === 'bus'; out[i * 4] = hid ? -1 : Math.round(a.x * 20); out[i * 4 + 1] = hid ? -1 : Math.round(a.y * 20); out[i * 4 + 2] = a.dead ? 4 : a.state === 'flee' ? 2 : a.state === 'evac' || a.state === 'waiting' || a.state === 'walk' ? 1 : a.state === 'labour' ? 3 : 0; out[i * 4 + 3] = (a.id * 7 + a.st) % 11 | (settlements[a.st].side << 5); }); return out; };
  const busFrame = () => buses.filter((b) => b.state !== 'gone').flatMap((b) => [Math.round(b.x * 10), Math.round(b.y * 10), Math.round(b.yaw * 100), b.state === 'load' || b.state === 'unload' ? 1 : 0, b.side, b.load]);
  const snap = () => ({
    scouts: scouts.map((tm) => ({ state: tm.state, label: tm.label, x: Math.round(tm.x), y: Math.round(tm.y), sorties: tm.sorties })), intelAge: P.map((Pn) => (Pn.reports.at(-1) ? Math.round(now() - Pn.reports.at(-1).at) : null)), liesCaught: P.map((Pn) => Pn.liesCaught),
    accord: truceOn() ? { rules: accord.rules, since: Math.round(accord.t) } : null, rounds: rounds(),
    command: c.command?.() ? { stats: c.command().stats, recent: c.command().log.slice(-8) } : null, toll: c.toll?.()?.snap() || null, terms: letters.filter((l) => l.terms && l.enacted).map((l) => ({ t: Math.round(l.enacted.t), text: l.enacted.text, kind: l.terms.kind })),
    sides: P.map((Pn, side) => ({ name: Pn.name, nation: Pn.nation, persona: Pn.persona, approval: Math.round(Pn.approval * 100), stress: Math.round(Pn.stress * 100), hostility: Math.round(Pn.hostility * 100), civDead: Math.round(Pn.civDead), pop: Math.round(by(side).reduce((a, s) => a + s.pop, 0)), refugees: Math.round(by(side).reduce((a, s) => a + s.evacuated, 0)), mobilize: Pn.mobilize, roe: Pn.roe, priority: Pn.priority, intent: Pn.lastIntent, income: Math.round((teams[side].nationIncome || 0) * 10) / 10, lessons: Pn.log.lessons.slice(-4), ultimatum: Pn.ultimatum ? Math.round(Pn.ultimatum.deadline - now()) : 0 })),
    settlements: settlements.map((s) => [s.id, s.side, Math.round(s.pop), Math.round(s.morale * 100), s.garrison, s.threat, s.forts, s.order?.kind || '', s.lost ? 1 : 0, Math.round(s.deaths)]),
    goods: settlements.map((s) => [Math.round(s.goods.guns), Math.round(s.goods.ammo), Math.round(s.goods.armor), Math.round(s.safety * 100), Math.round(s.output * 100) / 100, s.working, Math.round(s.fear * 100)]),
    materiel: [0, 1].map((side) => { const m = matOf(teams[side]); return { guns: Math.round(m.guns), ammo: Math.round(m.ammo), armor: Math.round(m.armor) }; }),
    phase: c.phase ? c.phase() : null, freight: freight.filter((q) => q.state !== 'gone').length,
    models: [0, 1].map((side) => { const l = letters.filter((q) => q.side === side && !q.mock && q.model).at(-1); return l ? l.model : P[side].lastModel || ''; }), buses: buses.filter((b) => b.state !== 'gone').length, civAlive: civs.filter((a) => !a.dead).length, truce: truceOn() ? Math.round(truceUntil - now()) : 0, peace,
  });
  const scoutFrame = () => scouts.flatMap((tm) => [Math.round(tm.x * 10), Math.round(tm.y * 10), ['idle', 'out', 'observe', 'home', 'down'].indexOf(tm.state), tm.side]);
  // A government falls: a new President takes office, with a life, convictions and a log of their own.
  const replacePresident = (side, why) => {
    const old = P[side], identity = createPresidentIdentity({ side, rng, taken: takenSouls, takenNames }); takenSouls.push(identity.id); takenNames.push(identity.name);
    identity.homeTown = old.identity.homeTown; identity.bond = `You took office when ${old.name} fell (${why}). ${P[1 - side].name} is the one you must now face.`;
    Object.assign(old, { name: `President ${identity.name}`, persona: identity.persona, temper: identity.temper, identity, log: createPresidentialLog(), approval: 0.5, stress: 0, named: false, decisions: 0, lastDecision: null, plan: null, officeN: 0, nextDir: now() + 5, nextMail: now() + 10, nextOffice: now() + 40 });
    old.log.add({ t: now(), kind: 'identity', text: `I took office after ${old.name === `President ${identity.name}` ? 'my predecessor' : 'the government'} fell: ${why}. The nation I inherit is exhausted.` }); ev.push(['government', now(), side, old.name, why]);
  };
  return { replacePresident, get armistice() { return armistice; }, scoutFrame, scouts, dispatchScout, briefing, accordRules: () => accord.rules, truceHold, ports, boatFrame, boats: boatList, shootCiv, prize, roads, bridges, roadK, settlements, civs, buses, freight, letters, dirLog, P, step, snap, civFrame, busFrame, freightFrame, poll, apply, fail, roeBlocks, takeEvents: () => ev.splice(0), setLlm(on) { llmOn = !!on; }, get llmOn() { return llmOn; }, requests: reqs, truceOn, startTruce, breakTruce, deliver, disseminate, facts, by, kill, lastBusy, series, get peace() { return peace; } };
}
