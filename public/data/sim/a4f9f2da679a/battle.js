// Large-scale battle on a fixed 30 Hz step, ported from Fantasy Athlete PvP's arena combat. Bullets are physical:
// fixed muzzle velocity, gravity, stopped by cover, limited range, no hit rolls. Soldiers read positions and fight in
// cycles; squads move as units; each side's general assigns squads to objectives. Same seed, same battle.
import { spotScore, stanceScore, actionScores, sectorScore, doctrineScores, sitScores, logiScores } from './brain.js';
import { driveStep } from './vehicle.js';
import { installDepth } from './depth.js';
import { installNation } from './nation.js';
import { installToll } from './toll.js';
import { createMinds } from './mind.js';
import { installEnd } from './end.js';
import { installCommand } from './command.js';
import { DAY, clockAt, weatherAt } from './clock.js';
import { makeOverlay, overlayAt, trench } from './terrain.js';
import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
export const DT = 1 / 30, G = 9.81;
// Every weapon is physics: speed and range limit it, spread is its accuracy. Rifles keep the original 30-foot reach.
export const WEAPONS = {
  pistol: { id: 0, speed: 13, range: 6, damage: 14, spread: 0.14, cool: 0.45, mag: 8, reload: 1.4, mags: 99, recoil: 0.3, falloff: 0.4 },
  rifle: { id: 1, speed: 17, range: 9.144, damage: 30, spread: 0.11, cool: 0.32, mag: 12, reload: 2, mags: 6, cost: 0, recoil: 0.25, falloff: 0.25, jam: 0.004, pen: 0.3 },
  smg: { id: 2, speed: 14, range: 7, damage: 16, spread: 0.17, cool: 0.09, mag: 30, reload: 1.8, mags: 5, cost: 0, recoil: 0.14, falloff: 0.5, burst: 4, burstGap: 0.45 },
  shotgun: { id: 3, speed: 15, range: 6, damage: 13, pellets: 6, spread: 0.3, cool: 0.85, mag: 6, reload: 2.6, mags: 5, cost: 1, recoil: 0.2, falloff: 0.7, breach: 3 },
  lmg: { id: 4, speed: 19, range: 14, damage: 22, spread: 0.22, cool: 0.13, mag: 60, reload: 4.2, mags: 3, cost: 3, planted: true, suppress: 0.5, recoil: 0.06, falloff: 0.2, heat: 0.035, pen: 0.45 },
  marksman: { id: 5, speed: 34, range: 22, damage: 45, spread: 0.05, cool: 1.1, mag: 5, reload: 2.8, mags: 5, cost: 2, recoil: 0.5, falloff: 0.05, pen: 0.7, bolt: true },
  rocket: { id: 6, speed: 16, range: 26, damage: 0, blast: 90, radius: 3.6, spread: 0.05, cool: 1, mag: 1, reload: 3.4, mags: 4, cost: 5, planted: true, breach: 6 },
  flamer: { id: 7, speed: 11, range: 7.5, damage: 9, spread: 0.1, cool: 0.08, mag: 50, reload: 3.6, mags: 3, cost: 3, burn: true, heat: 0.02 },
};
export const WEAPON_LIST = Object.values(WEAPONS).sort((a, b) => a.id - b.id);
export const WEAPON_NAMES = ['Pistol', 'Rifle', 'SMG', 'Shotgun', 'LMG', 'Marksman rifle', 'Rocket launcher', 'Flamethrower', 'Mortar', 'Grenade launcher', 'Sniper rifle', 'Carbine'];
WEAPON_LIST.push({ id: 8, speed: 0, range: 46, damage: 0, spread: 0, cool: 3.4, mag: 12, reload: 3, mags: 2, cost: 3, mortar: true });
WEAPONS.mortar = WEAPON_LIST[8];
// Later arrivals: a grenade launcher, a long rifle for snipers and a light carbine for scouts and pioneers.
WEAPONS.gl = { id: 9, speed: 22, range: 20, damage: 0, blast: 55, radius: 2.6, spread: 0.08, cool: 1.5, mag: 6, reload: 3.2, mags: 4, cost: 3, recoil: 0.3, breach: 3 };
WEAPONS.sniper = { id: 10, speed: 48, range: 36, damage: 85, spread: 0.025, cool: 1.9, mag: 4, reload: 3.4, mags: 4, cost: 3, recoil: 0.6, falloff: 0.02, pen: 0.9, bolt: true };
WEAPONS.carbine = { id: 11, speed: 18, range: 10.5, damage: 20, spread: 0.12, cool: 0.2, mag: 20, reload: 1.7, mags: 5, cost: 0, recoil: 0.15, falloff: 0.35, jam: 0.003 };
WEAPON_LIST.push(WEAPONS.gl, WEAPONS.sniper, WEAPONS.carbine);
export const RANKS = ['Enlisted', 'Second Lieutenant', 'First Lieutenant', 'Captain', 'Major', 'Lieutenant Colonel', 'Colonel', 'Brigadier General', 'Major General', 'Lieutenant General', 'General'];
export const RANK_SHORT = ['Pte', '2Lt', '1Lt', 'Capt', 'Maj', 'Lt Col', 'Col', 'Brig Gen', 'Maj Gen', 'Lt Gen', 'Gen'];
const MERIT_FOR = [0, 6, 10, 15, 22, 30, 40];
// Four kinds of squad. The first is the original mix; the others trade some of it for builders, scouts and snipers.
const SQUAD_KITS = [
  ['rifle', 'rifle', 'smg', 'engineer', 'marksman', 'lmg', 'rocket', 'medic', 'flamer', 'mortar'],
  ['rifle', 'pioneer', 'smg', 'pioneer', 'marksman', 'lmg', 'pioneer', 'medic', 'engineer', 'grenadier'],
  ['scout', 'rifle', 'smg', 'scout', 'sniper', 'lmg', 'scout', 'medic', 'sniper', 'rocket'],
  ['rifle', 'grenadier', 'smg', 'engineer', 'sniper', 'lmg', 'rocket', 'medic', 'grenadier', 'mortar'],
];
export const SQUAD_KINDS = ['Assault', 'Pioneer', 'Recon', 'Fire support'];
export const POSE = { RUN: 0, COVER: 1, AIM: 2, RELOAD: 3, ROLL: 4, WALK: 5, WOUNDED: 6, DEAD: 7, PRONE: 8 };
export const ACTIONS = ['Sprinting', 'Advancing', 'Overwatch', 'Fighting', 'In cover', 'Reloading', 'Rolling', 'Prone', 'Medic', 'Equipping', 'To truck', 'Flanking', 'Suppressing', 'Holding', 'Digging in', 'Rallying', 'Retreating', 'Commanding', 'Vaulting', 'Regrouping', 'Clearing jam', 'Overheated', 'Chopping', 'Building', 'Hauling', 'Salvaging', 'Repairing', 'Aiding', 'Looting', 'Panicking', 'Dodging', 'Manning gun', 'Scouting', 'Sniping', 'Ambushing', 'Digging trench', 'Burying', 'Tunnelling', 'Resting', 'Withdrawing'];
const A = Object.fromEntries(ACTIONS.map((n, i) => [n, i]));
const FIRST = ['Alex', 'Sam', 'Noor', 'Ivan', 'Mei', 'Omar', 'Lena', 'Kofi', 'Ravi', 'Tomas', 'Ana', 'Jonas', 'Yuki', 'Dara', 'Pavel', 'Sofia', 'Emeka', 'Lucas', 'Nia', 'Hana', 'Marek', 'Zara', 'Felix', 'Inés'];
const LAST = ['Reyes', 'Novak', 'Okoye', 'Larsen', 'Haddad', 'Tanaka', 'Moreau', 'Silva', 'Petrov', 'Khan', 'Boateng', 'Weiss', 'Costa', 'Nguyen', 'Dubois', 'Mbeki', 'Kovac', 'Ortiz', 'Sato', 'Bauer', 'Rossi', 'Amari', 'Lund', 'Vega'];
const STAND_H = 1.85, CROUCH_H = 1.05, RADIUS = 0.3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), dist = (ax, ay, bx, by) => DM.hypot(ax - bx, ay - by);
// A general's temperament. Two soldiers with the same rank still command differently: it comes from what they
// are good at, what they have done, and a stable quirk of their name. It is deliberately small and readable,
// and it is saved in the roster, so the same general keeps the same style from war to war.
const nameQuirk = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10007) / 10007; };
const temperamentOf = (u) => {
  const q = nameQuirk(u.name), q2 = nameQuirk(`${u.name}:second`), career = (u.careerKills || 0) + u.kills * 2, deeds = u.merit + u.revives * 3, exp = Math.min(1, (career + deeds) / 55);
  const aggression = clamp((u.aim - 55) / 50 + (u.merit - 8) / 45 + exp * 0.35 - (u.composure - 55) / 110 + (q - 0.5) * 0.7, -1, 1);
  const flank = clamp((u.agility - 55) / 60 + (u.anticipation - 55) / 70 - 0.1 + (q2 - 0.5) * 0.8, -1, 1);
  const artillery = clamp((u.decision - 55) / 55 + (u.composure - 55) / 80 + (q - 0.5) * 0.4, -1, 1);
  const reserve = clamp((u.composure - 55) / 65 - (u.aim - 55) / 75 + (q2 - 0.5) * 0.5, -1, 1);
  const tempo = clamp(0.5 + (u.decision - 55) / 70 + (q - 0.5) * 0.3, 0.15, 1);
  const focus = clamp(0.5 + (u.rank - 4) / 12 + (u.merit - 10) / 60 + (q2 - 0.5) * 0.3, 0.1, 1);
  const bias = clamp((flank * 0.8 + (q - 0.5) * 0.8), -1, 1);
  const title = aggression > 0.32 && flank > 0.12 ? 'Bold flanker' : aggression > 0.32 ? 'Aggressive' : artillery > 0.28 ? 'Firepower' : reserve > 0.28 ? 'Cautious' : flank > 0.2 ? 'Manoeuvre' : 'Balanced';
  return { aggression, flank, artillery, reserve, tempo, focus, bias, title };
};
export const THEMES = ['valley', 'city', 'forest', 'steppe', 'trenches', 'islands', 'mountains', 'bocage'];
export const makeRng = (seed) => { let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); let a = h >>> 0; const next = () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; return { next, range: (lo, hi) => lo + next() * (hi - lo) }; };

export function createBattle({ seed = 'frontline', squads = 20, squadSize = 10, L: LP = null, W: WP = null, tickets = 1600, days = 1, brains = [null, null], drift = false, mapSeed = null, theme: forceTheme = null, mods = {}, campaign = null } = {}) {
  const MOD = { artillery: true, flame: true, mortar: true, mines: true, depth: true, ...mods };
  let D = null, N = null, K = null, Z = null, EN = null, chopper = null; const notable = [];
  // Causal tracing, for the auditor (mods.trace): every shot, wound, death, blast, order and log line is reported with the id of
  // the event that caused it, so a death can be followed back through the wound, the shot, the squad's order and the President's
  // directive that set it. `cause` is the event being handled right now. Without mods.trace none of this runs.
  const TR = typeof mods.trace === 'function' ? mods.trace : null; let cause = 0;
  const tr = (kind, data, parent = cause) => (TR ? TR(kind, data, parent, t, tick) : 0);
  // A war can run for days: the clock, the weather and the time limit all follow from the number of days asked for.
  const maxT = MOD.maxSeconds ?? (days > 1 ? days * DAY : 1500); let clk = clockAt(0, seed, MOD.cycle !== false);
  const rng = makeRng(seed), mapRng = makeRng(`map:${mapSeed ?? seed}`);
  // Every battle gets a different kind of ground, and its own size.
  const theme = forceTheme || THEMES[Math.floor(mapRng.next() * THEMES.length)];
  const L = LP ?? Math.round(mapRng.range(460, 680) * (MOD.nation ? 1.25 : 1)), W = WP ?? Math.round(mapRng.range(270, 420) * (MOD.nation ? 1.2 : 1));
  // ---- Terrain: mirrored, so neither side starts with an edge. [x, y, halfX, halfY, height, kind]
  const cover = [];
  const clearOf = (x, y, hx, hy, gap) => cover.every((o) => Math.abs(o[0] - x) > o[2] + hx + gap || Math.abs(o[1] - y) > o[3] + hy + gap);
  const place = (x, y, hx, hy, h, k) => { cover.push([x, y, hx, hy, h, k], [L - x, W - y, hx, hy, h, k]); };
  const big = L > 300;
  const pts = [[L / 2, W / 2]], wanted = big ? 3 : 2;
  for (let tries = 0; pts.length < wanted * 2 + 1 && tries < 400; tries++) { const x = mapRng.range(L * 0.16, L * 0.46), y = mapRng.range(W * 0.1, W * 0.9); if (pts.every(([a, b]) => dist(a, b, x, y) > Math.min(L, W) * 0.3)) pts.push([x, y], [L - x, W - y]); }
  const objectives = pts.map(([x, y], id) => ({ id, name: 'ABCDEFGHIJ'[id], x, y, r: 12, control: 0, owner: -1, cas: [0, 0], flips: 0, count: [0, 0] }));
  for (const o of objectives) { o.kind = 'point'; }
  const hqsPre = [{ x: 9, y: W / 2 }, { x: L - 9, y: W / 2 }, { x: 40, y: W / 2 + 18 }, { x: L - 40, y: W / 2 - 18 }, { x: 24, y: W / 2 }, { x: L - 24, y: W / 2 }];
  const hqs = [0, 1].map((side) => ({ side, x: side ? L - 9 : 9, y: W / 2, hp: 1500, max: 1500 }));
  place(9, W / 2, 5, 9, 7, 'hq');
  // Armoury towers: soldiers leave HQ with a sidearm and draw their real weapon here. They can be captured.
  const towers = [[34, W * 0.2], [34, W * 0.8], [Math.min(62, L * 0.2), W * 0.5], [40, W / 2 + 18]].flatMap(([x, y], i) => [0, 1].map((side) => ({ id: objectives.length + i * 2 + side, kind: 'tower', name: `T${i + 1}`, x: side ? L - x : x, y: side ? W - y : y, r: 8, control: side ? -1 : 1, owner: side, home: side, cas: [0, 0], flips: 0, count: [0, 0] })));
  for (const T of towers.filter((q) => q.home === 0)) place(T.x, T.y, 2, 2, 9, 'tower');
  objectives.push(...towers);
  // Strategic points: each side starts holding the ones on its own half; the middle one is the quarrel. Every point has
  // a trade worth fighting over: a munitions works turns out the heavy shells no town factory makes, an army depot drips
  // military stores, a railhead feeds the strategic supply. The works at the centre is the prize that starts the war.
  const PTYPES = ['depot', 'railhead', 'munitions']; for (let i = PTYPES.length - 1; i > 0; i--) { const j = Math.floor(mapRng.next() * (i + 1)); [PTYPES[i], PTYPES[j]] = [PTYPES[j], PTYPES[i]]; }
  objectives.forEach((o, i) => {
    if (o.kind !== 'point') return;
    o.ptype = i === 0 ? 'munitions' : PTYPES[Math.floor((i - 1) / 2) % PTYPES.length];
    if (o.x < L / 2 - 1) { o.owner = 0; o.control = 1; } else if (o.x > L / 2 + 1) { o.owner = 1; o.control = -1; }
  });
  // A ruined building at each objective: walls with gaps to fight through.
  for (const o of objectives.filter((q, i) => i % 2 === 1)) {
    const a = 7, b = 5;
    place(o.x - a, o.y - b * 0.5, 0.3, b * 0.5 + 0.3, 3, 'wall'); place(o.x + a, o.y + b * 0.5, 0.3, b * 0.5 + 0.3, 3, 'wall');
    place(o.x - a * 0.5, o.y + b, a * 0.5, 0.3, 3, 'wall'); place(o.x + a * 0.5, o.y - b, a * 0.5, 0.3, 3, 'wall');
  }
  // ---- The land. Real noise: gradient noise in octaves, warped so nothing lines up, with ridged noise for mountains.
  // Every height is the sum of a point and its mirror, so the ground itself is fair.
  const perm = new Uint8Array(512); { const q = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = Math.floor(mapRng.next() * (i + 1)); [q[i], q[j]] = [q[j], q[i]]; } for (let i = 0; i < 512; i++) perm[i] = q[i & 255]; }
  const grad = (h0, x, y) => { const k = h0 & 7, u = k < 4 ? x : y, v = k < 4 ? y : x; return ((k & 1) ? -u : u) + ((k & 2) ? -2 * v : 2 * v); };
  const noise = (x, y) => { const X = Math.floor(x), Y = Math.floor(y), fx = x - X, fy = y - Y, ix = X & 255, iy = Y & 255, u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10), aa = perm[perm[ix] + iy], ab = perm[perm[ix] + iy + 1], ba = perm[perm[ix + 1] + iy], bb = perm[perm[ix + 1] + iy + 1], x1 = grad(aa, fx, fy) + (grad(ba, fx - 1, fy) - grad(aa, fx, fy)) * u, x2 = grad(ab, fx, fy - 1) + (grad(bb, fx - 1, fy - 1) - grad(ab, fx, fy - 1)) * u; return (x1 + (x2 - x1) * v) * 0.45; };
  const fbm = (x, y, oct) => { let a = 1, f = 1, s0 = 0, n = 0; for (let i = 0; i < oct; i++) { s0 += a * noise(x * f, y * f); n += a; a *= 0.5; f *= 2.03; } return s0 / n; };
  const ridged = (x, y, oct) => { let a = 1, f = 1, s0 = 0, n = 0; for (let i = 0; i < oct; i++) { const r0 = 1 - Math.abs(noise(x * f + 31, y * f - 17)) * 2; s0 += a * r0 * r0; n += a; a *= 0.5; f *= 2.1; } return s0 / n - 0.5; };
  const LAND = { valley: [9, 0.0075, 0.1, 0.5, -0.5], city: [2.2, 0.009, 0, 0.1, 0.4], forest: [6, 0.011, 0.25, 0.75, 0], steppe: [3.5, 0.0045, 0, 0.25, 0.3], trenches: [2.2, 0.012, 0, 0.3, 0.3], islands: [5.5, 0.011, 0.1, 0.6, -0.75], mountains: [20, 0.0075, 0.85, 0.45, 1], bocage: [4.5, 0.012, 0.05, 0.65, 0] }[theme], [AMP, FREQ, RIDGE, MOIST, BASE] = LAND, sc0 = big ? 1 : 0.55;
  const offX = mapRng.range(0, 90), offY = mapRng.range(0, 90), rawH = (x, y) => { const f = FREQ * (big ? 1 : 1.5), wx = fbm(x * f * 0.6 + offX, y * f * 0.6 + offY, 2) * 40, wy = fbm(x * f * 0.6 + offX + 9, y * f * 0.6 + offY + 5, 2) * 40, px = (x + wx) * f + offX, py = (y + wy) * f + offY; return AMP * sc0 * ((1 - RIDGE) * fbm(px, py, 5) * 1.5 + RIDGE * ridged(px * 0.8, py * 0.8, 4) * 1.4) + BASE; };
  const HS = 4, HW = Math.ceil(L / HS) + 2, HH = Math.ceil(W / HS) + 2, heights = new Float32Array(HW * HH), WATER = -0.8;
  const MW = Math.ceil(L / 8) + 1, MH = Math.ceil(W / 8) + 1, moist = new Float32Array(MW * MH);
  // Rivers: a meander from the centre to the map's edge, mirrored, with tributaries. They flow from north to south.
  const rivers = [], wantMain = { valley: 1, city: 1, forest: 1, steppe: mapRng.next() < 0.4, trenches: 0, islands: 1, mountains: 1, bocage: 1 }[theme], riverW = theme === 'valley' ? 13 : theme === 'islands' ? 15 : theme === 'mountains' || theme === 'bocage' ? 7 : 10;
  if (wantMain) {
    let x = L / 2, y = W / 2, ang = -Math.PI / 2 + mapRng.range(-0.5, 0.5); const half = [[x, y]], turn = mapRng.range(0, 9);
    for (let i = 0; i < 200 && y > -10; i++) { const n = fbm(i * 0.11 + turn, turn, 3) * 3.2; ang = -Math.PI / 2 + clamp(n, -1.05, 1.05); x += DM.cos(ang) * 9; y += DM.sin(ang) * 9; x = clamp(x, L * 0.28, L * 0.72); half.push([x, y]); }
    rivers.push([...half.map(([a, c]) => [a, c]).reverse(), ...half.slice(1).map(([a, c]) => [L - a, W - c])]);
    // Tributaries feed in from the sides, on both halves.
    for (let t2 = 0; t2 < (big ? 2 : 1); t2++) { const j = 6 + Math.floor(mapRng.next() * Math.max(1, half.length - 10)), st = half[Math.min(j, half.length - 1)], side = t2 % 2 ? 1 : -1, trib = [[st[0], st[1]]]; let tx = st[0], ty = st[1]; const seedT = mapRng.range(0, 50); for (let i = 0; i < 24; i++) { const a2 = (side < 0 ? Math.PI : 0) + fbm(i * 0.14 + seedT, seedT, 2) * 2 - 0.5 * side; tx += DM.cos(a2) * 8; ty += DM.sin(a2) * 8; if (tx < 70 || tx > L - 70 || ty < 4 || ty > W - 4) break; trib.push([tx, ty]); } if (trib.length > 3) { const t3 = trib.reverse(); rivers.push(t3, t3.map(([a, c]) => [L - a, W - c])); } }
  }
  const crossings = []; if (rivers[0]) { const R0 = rivers[0], every = Math.round((big ? 64 : 40) / 9); for (let i = 3; i < R0.length - 3; i += every + Math.floor(mapRng.next() * 3)) if (i <= R0.length / 2) { const [a, c] = R0[i]; crossings.push([a, c], [L - a, W - c]); } }
  const landAt = objectives.concat(hqsPre);
  const distToRivers = (x, y) => { let bd = 1e9, main = false; for (let ri = 0; ri < rivers.length; ri++) { const R0 = rivers[ri]; for (let k = 0; k + 1 < R0.length; k++) { const [ax, ay] = R0[k], [bx, by] = R0[k + 1], dx = bx - ax, dy = by - ay; if (Math.abs(x - ax) > 40 && Math.abs(x - bx) > 40) continue; const q = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = dist(x, y, ax + dx * q, ay + dy * q) * (ri === 0 ? 1 : 1.7); if (d < bd) { bd = d; main = ri === 0; } } } void main; return bd; };
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    const px = x * HS, py = y * HS; let h = rawH(px, py) + rawH(L - px, W - py); h *= 0.72;
    // Low ground stays dry valley floor; only the rivers hold water, except on islands, where the sea comes in.
    if (theme !== 'islands') { const floor = WATER + 1.2, q = h - floor; h = floor + (q > 6 ? q : DM.log1p(DM.exp(q)) ); }
    const edge = clamp(Math.min(px, L - px) / 58 - 0.25, 0, 1); h = h * edge + Math.min(1.2, BASE < 0 ? 1 : 0.3) * (1 - edge); // bases sit on level ground
    if (rivers.length) { const d = distToRivers(px, py), ford = crossings.reduce((a, c) => Math.min(a, dist(c[0], c[1], px, py)), 1e9), land = landAt.reduce((a, o) => Math.min(a, dist(o.x, o.y, px, py)), 1e9), keep = Math.max(clamp((22 - ford) / 8, 0, 1), clamp((28 - land) / 8, 0, 1)), bank = clamp(1 - d / (riverW * 2.6), 0, 1), t0 = bank * bank * (3 - 2 * bank); const bed = WATER - 2.6; h = h + (bed - h) * t0 * (1 - keep); if (keep > 0.5 && d < riverW) h = Math.max(h, WATER + 0.25); }
    for (const o of landAt) { const d = dist(o.x, o.y, px, py); if (d < 30) h += (Math.max(h, WATER + 0.7) - h) * clamp((30 - d) / 10, 0, 1); }
    heights[x + y * HW] = h;
  }
  // Hydraulic erosion: droplets run downhill, cut channels and drop their silt in the lowlands, so valleys look carved by
  // water instead of by noise. Bases, fords and existing water are left alone, and the result is made point-symmetric.
  { const er = makeRng(`erode:${mapSeed ?? seed}`), before = Float32Array.from(heights), hh = (x, y) => heights[x + y * HW], drops = Math.round(HW * HH * 0.3);
    for (let i = 0; i < drops; i++) {
      let x = 2 + er.next() * (HW - 4), y = 2 + er.next() * (HH - 4), sed = 0, vx = 0, vy = 0;
      for (let s = 0; s < 28; s++) {
        const ix = x | 0, iy = y | 0; if (ix < 1 || iy < 1 || ix >= HW - 2 || iy >= HH - 2) break;
        const gx = (hh(ix + 1, iy) - hh(ix - 1, iy)) / 2, gy = (hh(ix, iy + 1) - hh(ix, iy - 1)) / 2; vx = vx * 0.55 - gx * 0.9; vy = vy * 0.55 - gy * 0.9; const sp = DM.hypot(vx, vy); if (sp < 0.002) break;
        x += vx / sp; y += vy / sp; const nx = x | 0, ny = y | 0; if (nx < 1 || ny < 1 || nx >= HW - 2 || ny >= HH - 2) break;
        const dh = hh(nx, ny) - hh(ix, iy), cap = Math.max(0.03, -dh) * Math.min(1.5, sp) * 3;
        if (sed > cap || dh > 0) { const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3; heights[ix + iy * HW] += dep; sed -= dep; } else { const cut = Math.min((cap - sed) * 0.25, -dh + 0.05) * 0.5; heights[ix + iy * HW] -= cut; sed += cut; }
      }
    }
    const copy = Float32Array.from(heights), sample = (px, py) => { const fx = clamp(px / HS, 0, HW - 1.001), fy = clamp(py / HS, 0, HH - 1.001), ix = Math.floor(fx), iy = Math.floor(fy), kx = fx - ix, ky = fy - iy; return (copy[ix + iy * HW] * (1 - kx) + copy[ix + 1 + iy * HW] * kx) * (1 - ky) + (copy[ix + (iy + 1) * HW] * (1 - kx) + copy[ix + 1 + (iy + 1) * HW] * kx) * ky; };
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) { const px = x * HS, py = y * HS, i = x + y * HW; const h = (copy[i] + sample(L - px, W - py)) / 2; const land = landAt.reduce((a, o) => Math.min(a, dist(o.x, o.y, px, py)), 1e9), keep = Math.max(clamp((34 - land) / 10, 0, 1), before[i] < WATER + 0.7 ? 1 : 0, clamp((26 - crossings.reduce((a, q) => Math.min(a, dist(q[0], q[1], px, py)), 1e9)) / 8, 0, 1)); heights[i] = h + (before[i] - h) * keep; }
  }
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { const px = x * 8, py = y * 8, n = fbm(px * 0.012 + 40 + offX, py * 0.012 + offY, 4) + fbm((L - px) * 0.012 + 40 + offX, (W - py) * 0.012 + offY, 4); moist[x + y * MW] = clamp(MOIST + n * 0.95, 0, 1); }
  const overlay = makeOverlay(L, W);
  const hBase = (x, y) => { const fx = clamp(x / HS, 0, HW - 1.001), fy = clamp(y / HS, 0, HH - 1.001), ix = Math.floor(fx), iy = Math.floor(fy), kx = fx - ix, ky = fy - iy, a = heights[ix + iy * HW], b = heights[ix + 1 + iy * HW], c = heights[ix + (iy + 1) * HW], d = heights[ix + 1 + (iy + 1) * HW]; return (a + (b - a) * kx) * (1 - ky) + (c + (d - c) * kx) * ky; };
  const hAt = (x, y) => (overlay.count ? hBase(x, y) + overlayAt(overlay, x, y) : hBase(x, y));
  const moistAt = (x, y) => moist[clamp(Math.round(x / 8), 0, MW - 1) + clamp(Math.round(y / 8), 0, MH - 1) * MW];
  const slopeAt = (x, y) => DM.hypot(hAt(x + 3, y) - hAt(x - 3, y), hAt(x, y + 3) - hAt(x, y - 3)) / 6;
  // Biomes, picked by temperature and moisture noise the way a voxel world does it, then bent by height and slope.
  const BIOME_NAMES = ['grassland', 'forest', 'desert', 'swamp', 'snow', 'rock', 'beach'], tempBase = { valley: 0.1, city: 0.12, forest: -0.05, steppe: 0.36, trenches: 0.02, islands: 0.26, mountains: -0.3, bocage: 0.0 }[theme] ?? 0;
  const biome = new Uint8Array(MW * MH);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const px = x * 8, py = y * 8, h = hAt(px, py), m = moist[x + y * MW], tn = (fbm(px * 0.007 + 300 + offX, py * 0.007 + offY, 3) + fbm((L - px) * 0.007 + 300 + offX, (W - py) * 0.007 + offY, 3)) * 0.9, temp = tempBase + tn - Math.max(0, h) * 0.022, sl = slopeAt(px, py);
    biome[x + y * MW] = h < WATER + 1.0 && h > WATER - 1.2 ? (temp > -0.25 ? 6 : 3) : sl > 0.5 || h > 11 ? (temp < -0.2 ? 4 : 5) : temp < -0.25 ? 4 : temp > 0.3 && m < 0.4 ? 2 : m > 0.72 && h < WATER + 2.4 ? 3 : m > 0.5 ? 1 : 0;
  }
  const biomeAt = (x, y) => biome[clamp(Math.round(x / 8), 0, MW - 1) + clamp(Math.round(y / 8), 0, MH - 1) * MW];
  const BIOME_SPEED = [1, 0.96, 0.9, 0.7, 0.84, 0.94, 0.93], biomeSpeed = (x, y) => BIOME_SPEED[biomeAt(x, y)];
  // Flow field of surface water: which way a drop would run from here, used to draw streams and ponds moving.
  const flowField = new Float32Array(HW * HH * 2); for (let y = 1; y < HH - 1; y++) for (let x = 1; x < HW - 1; x++) { const gx = heights[x + 1 + y * HW] - heights[x - 1 + y * HW], gy = heights[x + (y + 1) * HW] - heights[x + (y - 1) * HW]; flowField[(x + y * HW) * 2] = -gx / 8; flowField[(x + y * HW) * 2 + 1] = -gy / 8; }
  // Terrain, by theme. Everything is mirrored through the centre, so neither side starts with an edge.
  const buildings = [], biomes = [], keepClear = (x, y, m) => objectives.some((o) => dist(o.x, o.y, x, y) < m);
  // Groves are thick enough to stop a soldier or a truck, so they have to be cut or crushed to use the ground. They never block
  // the straight lines from a base to an objective, or the map could not be played.
  const segD = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, q = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1); return dist(px, py, ax + dx * q, ay + dy * q); };
  const corridors = []; for (const hq of hqsPre.slice(0, 2)) for (const o of objectives) corridors.push([hq.x, hq.y, o.x, o.y]);
  const onCorridor = (x, y) => corridors.some(([ax, ay, bx, by]) => segD(x, y, ax, ay, bx, by) < 7 || segD(L - x, W - y, ax, ay, bx, by) < 7);
  const tryPlace = (x, y, hx, hy, h, k, gap = 1.6) => { if (k === 'tree' && onCorridor(x, y)) return false; if (x < 62 || x > L / 2 + 8 || y - hy < 2 || y + hy > W - 2 || keepClear(x, y, 3) || hAt(x, y) < WATER + 0.5 || (k !== 'tree' && slopeAt(x, y) > 0.3) || slopeAt(x, y) > 0.7 || !clearOf(x, y, hx, hy, gap) || !clearOf(L - x, W - y, hx, hy, gap)) return false; place(x, y, hx, hy, h, k); return true; };
  // A long barrier in pieces, with gaps to cross at. Objectives always keep a way through.
  const barrier = (x0, y0, x1, y1, thick, h, k, gapEvery, gapSize) => {
    const horiz = Math.abs(x1 - x0) > Math.abs(y1 - y0), len = horiz ? Math.abs(x1 - x0) : Math.abs(y1 - y0); let at = 0;
    while (at < len) { const piece = gapEvery * mapRng.range(0.6, 1.3), hl = Math.min(piece, len - at) / 2, mid = at + hl, x = horiz ? Math.min(x0, x1) + mid : x0, y = horiz ? y0 : Math.min(y0, y1) + mid; if (hl > 2 && !keepClear(x, y, hl + 16)) tryPlace(x, y, horiz ? hl : thick, horiz ? thick : hl, h, k, 0.5); at += hl * 2 + gapSize * mapRng.range(0.8, 1.4); }
  };
  const blob = (kind, cx, cy, rad) => {
    biomes.push([kind, cx, cy, rad, rad * 0.8], [kind, L - cx, W - cy, rad, rad * 0.8]);
    if (kind === 'city') { for (let x = cx - rad; x < cx + rad; x += 19) for (let y = cy - rad * 0.8; y < cy + rad * 0.8; y += 16) { if (mapRng.next() < 0.3) continue; const a = 5 + mapRng.next() * 2, b = 4 + mapRng.next() * 2, gx = x + mapRng.range(-1, 1), gy = y + mapRng.range(-1, 1); if (hAt(gx, gy) < WATER + 0.8 || slopeAt(gx, gy) > 0.22 || !clearOf(gx, gy, a + 1, b + 1, 2) || !clearOf(L - gx, W - gy, a + 1, b + 1, 2) || gx < 62 || gx > L / 2 - 4 || gy < 4 || gy > W - 4 || keepClear(gx, gy, 14)) continue; const h = mapRng.range(3, 6), door = 1.7, ns = mapRng.next() < 0.5; /* a door in each of two opposite walls: an entrance and an exit */ place(gx - a, gy, 0.3, b, h, 'building'); place(gx + a, gy, 0.3, b, h, 'building'); for (const sy of [-1, 1]) { const off = mapRng.range(-a * 0.25, a * 0.25) * (ns ? 1 : -1), lw = (a + off - door) / 2, rw = (a - off - door) / 2; if (lw > 0.3) place(gx - a + lw, gy + sy * b, lw, 0.3, h, 'building'); if (rw > 0.3) place(gx + a - rw, gy + sy * b, rw, 0.3, h, 'building'); buildings.push({ x: gx + off, y: gy + sy * b, cx: gx, cy: gy }); } } }
    else if (kind === 'forest') { for (let i = 0; i < rad * 1.2; i++) { const ang = mapRng.next() * 6.283, q = rad * Math.sqrt(mapRng.next()); tryPlace(cx + DM.cos(ang) * q, cy + DM.sin(ang) * q * 0.8, 0.8, 0.8, 7, 'tree', 2.6); } }
    else if (kind === 'farm') { for (let y = cy - rad * 0.7; y < cy + rad * 0.7; y += 13) tryPlace(cx + mapRng.range(-8, 8), y, rad * 0.55, 0.5, 1.2, 'hedge', 3); if (mapRng.next() < 0.7) tryPlace(cx, cy, 5, 4, 4, 'container'); }
    else { const P = [[0.5, 2.2, 1.15, 'sandbag'], [1.5, 1.5, 1.35, 'crate'], [1.2, 3, 2.6, 'container'], [0.25, 4, 2.4, 'wall']]; for (let i = 0; i < rad * 0.6; i++) { const [px, py, h, k] = P[Math.floor(mapRng.next() * P.length)], flip = mapRng.next() < 0.5; tryPlace(cx + mapRng.range(-rad, rad), cy + mapRng.range(-rad, rad) * 0.8, flip ? py : px, flip ? px : py, h, k, 2.4); } }
  };
  const scale = big ? 1 : 0.4, scatter = (n) => { const PIECES = [[0.5, 2.2, 1.15, 'sandbag'], [0.5, 2.2, 1.15, 'sandbag'], [1.5, 1.5, 1.35, 'crate'], [1.2, 3, 2.6, 'container'], [0.25, 4, 2.4, 'wall'], [0.6, 0.6, 3.5, 'pillar']]; for (let i = 0; i < n * scale; i++) { const [px, py, h, k] = PIECES[Math.floor(mapRng.next() * PIECES.length)], flip = mapRng.next() < 0.45; tryPlace(mapRng.range(14, L / 2 - 1), mapRng.range(4, W - 4), flip ? py : px, flip ? px : py, h, k, 2.6); } };
  const rx = () => mapRng.range(66, L / 2), ry = () => mapRng.range(6, W - 6), rr = (a, b) => mapRng.range(a, b) * (big ? 1 : 0.5), many = (kinds, n, a, b) => { for (let i = 0; i < n * (big ? 1 : 0.45); i++) blob(kinds[Math.floor(mapRng.next() * kinds.length)], rx(), ry(), rr(a, b)); };
  // Forests grow where the noise says it's moist, not in circles.
  const growTrees = (n, thresh) => { for (let i = 0; i < n * scale * 2.6; i++) { const x = mapRng.range(62, L / 2 + 6), y = mapRng.range(3, W - 3); if (moistAt(x, y) > thresh + mapRng.next() * 0.12 && (biomeAt(x, y) === 2 ? mapRng.next() < 0.1 : biomeAt(x, y) === 6 ? mapRng.next() < 0.15 : biomeAt(x, y) === 5 ? mapRng.next() < 0.3 : true)) tryPlace(x, y, 0.8, 0.8, 7, 'tree', 1.9 + mapRng.next() * 1.4); } };
  if (theme === 'valley') { growTrees(240, 0.5); many(['farm', 'field', 'city'], 6, 26, 52); scatter(260); }
  else if (theme === 'city') { many(['city', 'city', 'city', 'field'], 14, 40, 70); growTrees(30, 0.5); scatter(170); }
  else if (theme === 'forest') { growTrees(420, 0.42); many(['field', 'farm'], 3, 24, 40); scatter(130); }
  else if (theme === 'steppe') { growTrees(14, 0.5); many(['field', 'field', 'farm'], 6, 26, 44); scatter(190); }
  else if (theme === 'trenches') { const n = big ? 5 : 2; for (let i = 0; i < n; i++) barrier(L * (0.2 + i * 0.28 / n), 3, L * (0.2 + i * 0.28 / n), W - 3, 0.7, 1.2, 'sandbag', 34, 8); growTrees(16, 0.45); many(['field'], 5, 24, 40); scatter(150); }
  else if (theme === 'islands') { growTrees(200, 0.42); many(['field', 'farm'], 5, 24, 46); scatter(200); }
  else if (theme === 'mountains') { growTrees(230, 0.4); many(['field'], 5, 26, 48); scatter(200); }
  else { for (let x = 74; x < L / 2; x += big ? 42 : 28) barrier(x, 4, x, W - 4, 0.6, 1.3, 'hedge', 30, 7); for (let y = 30; y < W; y += big ? 52 : 34) barrier(66, y, L / 2, y, 0.6, 1.3, 'hedge', 34, 7); growTrees(110, 0.5); many(['farm', 'field'], 5, 24, 40); scatter(120); }
  // Deep water and cliffs can't be walked. Raster them into pieces, half the map and its mirror.
  { const C2 = 6; for (let x = 0; x * C2 < L / 2; x += 1) { let start = -1, kind0 = null; for (let y = 0; y * C2 <= W + C2; y++) { const px = x * C2 + C2 / 2, py = y * C2 + C2 / 2, h0 = hAt(px, py), kind = py > W ? null : h0 < WATER - 0.45 ? 'water' : slopeAt(px, py) > 1.25 ? 'cliff' : null; if (kind !== kind0) { if (kind0) place(px, (start + y) * C2 / 2, C2 / 2, (y - start) * C2 / 2, 0, kind0); start = y; kind0 = kind; } } } }
  // Every objective and the enemy base must be reachable on foot; if not, open a gap.
  { const G4 = 4, gw = Math.ceil(L / G4) + 1, gh = Math.ceil(W / G4) + 1; for (let round = 0; round < 40; round++) { const blocked = new Uint8Array(gw * gh); for (const o of cover) if (o[5] === 'water' || o[5] === 'cliff' || o[2] > 6 || o[3] > 6) for (let y = Math.max(0, Math.floor((o[1] - o[3]) / G4)); y <= Math.min(gh - 1, Math.ceil((o[1] + o[3]) / G4)); y++) for (let x = Math.max(0, Math.floor((o[0] - o[2]) / G4)); x <= Math.min(gw - 1, Math.ceil((o[0] + o[2]) / G4)); x++) blocked[x + y * gw] = 1; const seen = new Uint8Array(gw * gh), q = [Math.floor(26 / G4) + Math.floor(W / 2 / G4) * gw]; seen[q[0]] = 1; for (let h = 0; h < q.length; h++) { const c = q[h], x = c % gw; for (const n of [x > 0 ? c - 1 : -1, x < gw - 1 ? c + 1 : -1, c - gw, c + gw]) if (n >= 0 && n < seen.length && !seen[n] && !blocked[n]) { seen[n] = 1; q.push(n); } } const unreached = objectives.filter((o) => { const px = Math.round(o.x / G4), py = Math.round(o.y / G4); return !(seen[px + py * gw] || seen[px + 1 + py * gw] || seen[px + (py + 1) * gw] || seen[Math.max(0, px - 1) + py * gw]); }); if (!unreached.length) break; const list = cover.map((o, i) => [o, i]).filter(([o]) => o[5] === 'water' || o[5] === 'cliff' || o[2] > 6 || o[3] > 6); if (!list.length) break; const target = unreached[0]; list.sort((a, c) => dist(a[0][0], a[0][1], target.x, target.y) - dist(c[0][0], c[0][1], target.x, target.y)); for (const [, i0] of list.slice(0, 2).sort((a, c) => c[1] - a[1])) { const twin = i0 % 2 ? i0 - 1 : i0; cover.splice(twin, 2); if (list.length < 3) break; break; } } }
  const HP = { building: 320, wall: 260, crate: 130, sandbag: 220, tree: 110, hedge: 70, container: 520, pillar: 300, dug: 120, house: 180, hall: 300, wreck: 260, barricade: 190, rampart: 480, bunker: 560, watchtower: 320, depot: 380, cache: 320, factory: 260, aidpost: 280 };
  let nextCover = 0; const dress = (o) => { o[6] = HP[o[5]] ?? -1; o[7] = nextCover++; o[8] = hAt(o[0], o[1]); return o; };
  for (const o of cover) dress(o);
  // Buckets keep sight and bullet checks local, which is what makes hundreds of soldiers affordable.
  const CS = 8, CW = Math.ceil(L / CS) + 1, CH = Math.ceil(W / CS) + 1, buckets = Array.from({ length: CW * CH }, () => []);
  for (const o of cover) for (let cy = Math.max(0, Math.floor((o[1] - o[3]) / CS)); cy <= Math.min(CH - 1, Math.floor((o[1] + o[3]) / CS)); cy++) for (let cx = Math.max(0, Math.floor((o[0] - o[2]) / CS)); cx <= Math.min(CW - 1, Math.floor((o[0] + o[2]) / CS)); cx++) buckets[cx + cy * CW].push(o);
  const near = (x, y) => buckets[clamp(Math.floor(x / CS), 0, CW - 1) + clamp(Math.floor(y / CS), 0, CH - 1) * CW];
  const smokes = [], works = [], finishedSmokes = [], finishedWorks = [], deaths = [];
  const lineClear = (ax, ay, az0, bx, by, bz0) => {
    const az = az0 + hAt(ax, ay), bz = bz0 + hAt(bx, by), len = dist(ax, ay, bx, by);
    for (let q = 6; q < len; q += 6) { const f = q / len; if (hAt(ax + (bx - ax) * f, ay + (by - ay) * f) > az + (bz - az) * f - 0.1) return false; } // over the crest or not
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
    for (let cy = Math.max(0, Math.floor(y0 / CS)); cy <= Math.min(CH - 1, Math.floor(y1 / CS)); cy++) for (let cx = Math.max(0, Math.floor(x0 / CS)); cx <= Math.min(CW - 1, Math.floor(x1 / CS)); cx++) for (const o of buckets[cx + cy * CW]) {
      if (o[0] + o[2] < x0 || o[0] - o[2] > x1 || o[1] + o[3] < y0 || o[1] - o[3] > y1) continue;
      let t0 = 0, t1 = 1, miss = false;
      const dx = bx - ax, dy = by - ay;
      if (Math.abs(dx) < 1e-6) { if (Math.abs(ax - o[0]) > o[2]) miss = true; } else { let a = (o[0] - o[2] - ax) / dx, b = (o[0] + o[2] - ax) / dx; if (a > b) { const c = a; a = b; b = c; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (Math.abs(dy) < 1e-6) { if (Math.abs(ay - o[1]) > o[3]) miss = true; } else { let a = (o[1] - o[3] - ay) / dy, b = (o[1] + o[3] - ay) / dy; if (a > b) { const c = a; a = b; b = c; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (miss || t0 > t1) continue;
      if (o[4] > 0 && Math.min(az + (bz - az) * t0, az + (bz - az) * t1) < o[4] + o[8]) return false;
    }
    // Smoke hides what's behind it, though a round fired blind still flies through.
    for (const c of smokes) { const dx = bx - ax, dy = by - ay, q = clamp(((c.x - ax) * dx + (c.y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1); if (dist(c.x, c.y, ax + dx * q, ay + dy * q) < c.r) return false; }
    return true;
  };
  const inCover = (x, y, m = 0.95) => near(x, y).some((o) => o[4] > 0 && Math.abs(o[0] - x) < o[2] + m && Math.abs(o[1] - y) < o[3] + m) || (D !== null && D.inCrater(x, y));
  // ---- Pathfinding: a 2 m flow field per destination, cached.
  const BUFFER = 0.9, GS = 2, GW = Math.ceil(L / GS) + 1, GH = Math.ceil(W / GS) + 1, solid = new Uint8Array(GW * GH), fields = new Map();
  for (const o of cover) for (let y = Math.max(0, Math.floor((o[1] - o[3] - BUFFER) / GS)); y <= Math.min(GH - 1, Math.ceil((o[1] + o[3] + BUFFER) / GS)); y++) for (let x = Math.max(0, Math.floor((o[0] - o[2] - BUFFER) / GS)); x <= Math.min(GW - 1, Math.ceil((o[0] + o[2] + BUFFER) / GS)); x++) if (Math.abs(x * GS - o[0]) < o[2] + BUFFER && Math.abs(y * GS - o[1]) < o[3] + BUFFER) solid[x + y * GW] = 1;
  const TRUCK_BUF = 2.2, solidT = new Uint8Array(GW * GH), fieldsT = new Map();
  const markSolid = (arr, m, x0, y0, x1, y1) => { for (let y = Math.max(0, Math.floor(y0 / GS)); y <= Math.min(GH - 1, Math.ceil(y1 / GS)); y++) for (let x = Math.max(0, Math.floor(x0 / GS)); x <= Math.min(GW - 1, Math.ceil(x1 / GS)); x++) { let hit = 0; for (const o of near(x * GS, y * GS).concat(near(x * GS + 4, y * GS), near(x * GS - 4, y * GS), near(x * GS, y * GS + 4), near(x * GS, y * GS - 4))) if (Math.abs(x * GS - o[0]) < o[2] + m && Math.abs(y * GS - o[1]) < o[3] + m) { hit = 1; break; } arr[x + y * GW] = hit; } };
  for (const o of cover) for (let y = Math.max(0, Math.floor((o[1] - o[3] - TRUCK_BUF) / GS)); y <= Math.min(GH - 1, Math.ceil((o[1] + o[3] + TRUCK_BUF) / GS)); y++) for (let x = Math.max(0, Math.floor((o[0] - o[2] - TRUCK_BUF) / GS)); x <= Math.min(GW - 1, Math.ceil((o[0] + o[2] + TRUCK_BUF) / GS)); x++) if (Math.abs(x * GS - o[0]) < o[2] + TRUCK_BUF && Math.abs(y * GS - o[1]) < o[3] + TRUCK_BUF) solidT[x + y * GW] = 1;
  const fieldQ = new Int32Array(GW * GH), fieldPool = [], fieldStats = { builds: 0 }; let fieldBudget = 2;
  const fieldTo = (gx, gy, truck = false) => {
    const solid2 = truck ? solidT : solid, fields2 = truck ? fieldsT : fields;
    // Destinations quantize to a 16 m grid: long routes share one field each, and walking the last metres is the
    // local steering code's job, not the flow field's. This is what keeps the router out of the profile.
    const key = clamp(Math.round(gx / GS / 8) * 8, 0, GW - 1) + clamp(Math.round(gy / GS / 8) * 8, 0, GH - 1) * GW; let E = fields2.get(key); if (E && E[1] === fieldEpoch) { if (fields2.size > 64) { fields2.delete(key); fields2.set(key, E); } return E[0]; } // least recently used goes first, not oldest
    // A stale field is still a good field: refresh at most two a tick, so a change of epoch is spread out instead of landing as one stutter.
    if (fieldBudget <= 0) return E ? E[0] : null; fieldBudget--; fieldStats.builds++; // new fields wait their turn too: the caller heads straight for the goal for a tick or two
    // A destination rounded onto something solid still needs a route: start from the nearest open ground.
    let start = key; if (solid2[key]) { const kx = key % GW, ky = Math.floor(key / GW); search: for (let r = 1; r < 24; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const nx = kx + dx, ny = ky + dy; if (nx >= 0 && ny >= 0 && nx < GW && ny < GH && !solid2[nx + ny * GW]) { start = nx + ny * GW; break search; } } }
    // A stale field is refilled in place, and evicted fields are recycled: a rebuild allocates nothing.
    const f = (E && E[0]) || fieldPool.pop() || new Uint16Array(GW * GH); f.fill(65535); f[start] = 0; const q = fieldQ; let qn = 1; q[0] = start;
    for (let h = 0; h < qn; h++) {
      const cidx = q[h], x = cidx % GW, d = f[cidx] + 1; let n = cidx - 1;
      if (x > 0 && !solid2[n] && f[n] === 65535) { f[n] = d; q[qn++] = n; }
      n = cidx + 1; if (x < GW - 1 && !solid2[n] && f[n] === 65535) { f[n] = d; q[qn++] = n; }
      n = cidx - GW; if (n >= 0 && !solid2[n] && f[n] === 65535) { f[n] = d; q[qn++] = n; }
      n = cidx + GW; if (n < f.length && !solid2[n] && f[n] === 65535) { f[n] = d; q[qn++] = n; }
    }
    // Bounded, and stale entries are only recomputed when someone asks for them: no thundering herd after a breach.
    if (!E && fields2.size > 128) { const k0 = fields2.keys().next().value, old = fields2.get(k0); fields2.delete(k0); if (fieldPool.length < 8) fieldPool.push(old[0]); }
    fields2.set(key, [f, fieldEpoch]); return f;
  };
  // What's in the way of walking straight there, allowing a body's width and a margin?
  const blockedBy = (ax, ay, bx, by, m = 0.55) => {
    const x0 = Math.min(ax, bx) - m, x1 = Math.max(ax, bx) + m, y0 = Math.min(ay, by) - m, y1 = Math.max(ay, by) + m; let first = null, ft = 2;
    const dx = bx - ax, dy = by - ay;
    for (let cy = Math.max(0, Math.floor(y0 / CS)); cy <= Math.min(CH - 1, Math.floor(y1 / CS)); cy++) for (let cx = Math.max(0, Math.floor(x0 / CS)); cx <= Math.min(CW - 1, Math.floor(x1 / CS)); cx++) for (const o of buckets[cx + cy * CW]) {
      const hx = o[2] + m, hy = o[3] + m; if (o[0] + hx < x0 + m || o[0] - hx > x1 - m || o[1] + hy < y0 + m || o[1] - hy > y1 - m) continue;
      if (Math.abs(ax - o[0]) < hx && Math.abs(ay - o[1]) < hy) { if (Math.abs(ax - o[0]) < o[2] + 0.31 && Math.abs(ay - o[1]) < o[3] + 0.31) continue; }
      let t0 = 0, t1 = 1, miss = false;
      if (Math.abs(dx) < 1e-6) { if (Math.abs(ax - o[0]) > hx) miss = true; } else { let a = (o[0] - hx - ax) / dx, b = (o[0] + hx - ax) / dx; if (a > b) { const c = a; a = b; b = c; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (Math.abs(dy) < 1e-6) { if (Math.abs(ay - o[1]) > hy) miss = true; } else { let a = (o[1] - hy - ay) / dy, b = (o[1] + hy - ay) / dy; if (a > b) { const c = a; a = b; b = c; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (!miss && t0 <= t1 && t0 < ft) { ft = t0; first = o; }
    }
    return first;
  };
  // Walk straight if the way is clear; if something's in the way, go round its nearest edge, never through it.
  const route = (p, gx, gy, truck = false, out = null) => {
    const put = (x, y) => { if (out) { out[0] = x; out[1] = y; return out; } return [x, y]; }; // reuse a caller's waypoint slot instead of allocating every few ticks
    const d = dist(p.x, p.y, gx, gy), M = truck ? 1.9 : 0.55, grid = truck ? solidT : solid;
    if (d < (truck ? 40 : 20)) {
      const blk = blockedBy(p.x, p.y, gx, gy, M); if (!blk) return put(gx, gy);
      const pad = truck ? TRUCK_BUF : BUFFER, ex = blk[2] + pad, ey = blk[3] + pad; let best = null, bs = 1e9;
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const x = blk[0] + a * ex, y = blk[1] + b * ey; if (x < 1 || y < 1 || x > L - 1 || y > W - 1 || dist(x, y, p.x, p.y) < 0.4 || blockedBy(p.x, p.y, x, y, M - 0.15)) continue; const sc = dist(x, y, p.x, p.y) + dist(x, y, gx, gy); if (sc < bs) { bs = sc; best = [x, y]; } }
      if (best) return put(best[0], best[1]);
    }
    const f = fieldTo(gx, gy, truck); if (!f) return put(gx, gy); let x = clamp(Math.round(p.x / GS), 0, GW - 1), y = clamp(Math.round(p.y / GS), 0, GH - 1), way = [x * GS, y * GS];
    if (f[x + y * GW] === 65535) { let bv = 65535, bx = x, by = y; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < GW && ny < GH && !grid[nx + ny * GW] && f[nx + ny * GW] < bv) { bv = f[nx + ny * GW]; bx = nx; by = ny; } } if (bv === 65535) return put(gx, gy); return put(bx * GS, by * GS); } // boxed in by the buffer: step out to the nearest open cell
    for (let s = 0; s < 4; s++) { let bx = x, by = y, bv = f[x + y * GW]; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH || grid[nx + ny * GW] || (dx && dy && (grid[nx + y * GW] || grid[x + ny * GW]))) continue; if (f[nx + ny * GW] < bv) { bv = f[nx + ny * GW]; bx = nx; by = ny; } } x = bx; y = by; if (s === 0 || !blockedBy(p.x, p.y, x * GS, y * GS, M - 0.1)) way = [x * GS, y * GS]; }
    return put(way[0], way[1]);
  };
  // ---- Destruction. Pieces take damage; long walls breach where they're hit, others come down whole.
  const breaks = [];
  let fieldsDirty = false, fieldEpoch = 0;
  const unlink = (o) => { for (const bk of buckets) { const i = bk.indexOf(o); if (i >= 0) bk.splice(i, 1); } const i = cover.indexOf(o); if (i >= 0) cover.splice(i, 1); };
  const linkPiece = (o) => { cover.push(o); for (let cy = Math.max(0, Math.floor((o[1] - o[3]) / CS)); cy <= Math.min(CH - 1, Math.floor((o[1] + o[3]) / CS)); cy++) for (let cx = Math.max(0, Math.floor((o[0] - o[2]) / CS)); cx <= Math.min(CW - 1, Math.floor((o[0] + o[2]) / CS)); cx++) buckets[cx + cy * CW].push(o); };
  const hitPiece = (o, n, x, y) => {
    if (o[6] < 0 || o[6] === undefined) return; o[6] -= n; if (o[5] === 'tree' && o[6] > 0) o.hitFrom = DM.atan2(o[1] - y, o[0] - x); if (o[6] > 0) return;
    if (TR) tr('wrecked', [o[7] ?? -1, o[5], Math.round(o[0] * 10) / 10, Math.round(o[1] * 10) / 10]); unlink(o); const pieces = [], long = Math.max(o[2], o[3]);
    if (long > 3.2 && o[4] > 1) { const horiz = o[2] > o[3], c = horiz ? o[0] : o[1], hl = long, hit = clamp(horiz ? x : y, c - hl + 1.6, c + hl - 1.6), gap = 1.8; for (const [lo, hi] of [[c - hl, hit - gap], [hit + gap, c + hl]]) { if (hi - lo < 1.2) continue; const mid = (lo + hi) / 2, half = (hi - lo) / 2, np = dress(horiz ? [mid, o[1], half, o[3], o[4], o[5]] : [o[0], mid, o[2], half, o[4], o[5]]); np[6] = Math.max(60, (HP[o[5]] || 200) * 0.5); linkPiece(np); pieces.push([np[7], np[0], np[1], np[2], np[3], np[4], np[5], np[8]]); } }
    breaks.push([t, o[7], pieces, x, y, o[5]]);
    const m = BUFFER + 0.2; markSolid(solid, BUFFER, o[0] - o[2] - m, o[1] - o[3] - m, o[0] + o[2] + m, o[1] + o[3] + m); markSolid(solidT, TRUCK_BUF, o[0] - o[2] - 3, o[1] - o[3] - 3, o[0] + o[2] + 3, o[1] + o[3] + 3); fieldsDirty = true;
    around(o[0], o[1], Math.max(o[2], o[3]) + 3, (u) => { if (!u.down) { u.suppressed = Math.max(u.suppressed, 1.2); u.way = null; u.commit = 0; if (u.holding && !inCover(u.x, u.y)) u.holding = false; } });
    if (D) D.pieceDown(o, x, y, chopper);
  };
  // ---- Armies.
  const stat = () => clamp(38 + (rng.next() + rng.next() + rng.next()) * 22, 20, 99);
  const M = createMinds({ makeRng, seed, t: () => t, say: (...a) => say(...a), KN: ['blue', 'red'], SN: ['Azure', 'Crimson'] }); // each soldier's temperament, habits and memories
  const soldiers = [], teams = [0, 1].map((side) => ({ side, tickets: tickets * Math.max(1, days), squads: [], base: [side ? L - 9 : 9, W / 2], kills: 0, deaths: 0, supply: 220, ordnance: 30, nextShell: 60 + side * 7, posture: 'advance', general: null, genMethod: '', genSince: 0, vacantSince: 0, generals: 0, orders: 0, doctrine: { aggression: 0, flank: 0.15, artillery: 0, reserve: 0.1 }, sector: [], dug: 0, nn: { spot: 0, spotChanged: 0, stance: 0, stanceChanged: 0, act: [0, 0, 0, 0], sector: 0, sectorChanged: 0, sit: 0, sitSum: [0, 0, 0, 0], truck: 0, truckChanged: 0, truckPush: 0, truckWait: 0 } }));
  const spawnAt = (u) => { const T = teams[u.side]; u.trauma = 0; u.fear = 0; u.x = clamp(T.base[0] + (u.side ? -1 : 1) * rng.range(12, 18), 1, L - 1); u.y = clamp(W / 2 + rng.range(-14, 14), 1, W - 1); /* always from HQ */ u.w = WEAPONS.pistol; u.armed = false; u.armor = 0; u.ammoMags = 99; u.wounded = false; u.reviving = 0; while (near(u.x, u.y).some((o) => Math.abs(o[0] - u.x) < o[2] + 0.5 && Math.abs(o[1] - u.y) < o[3] + 0.5)) u.y = clamp(u.y + 1.5, 1, W - 1); u.vx = u.vy = 0; u.hp = 100; u.down = false; u.pose = POSE.RUN; u.goal = null; u.mode = 'fight'; u.holding = false; u.inTruck = null; u.burst = 0; u.commit = 0; u.hideUntil = 0; u.ammo = 8; u.reload = 0; u.cool = 0; u.aimAt = null; u.aimT = 0; u.nades = 0; u.way = null; u.smokes = 0; u.task = A.Sprinting; u.action = A.Sprinting; u.pace = 1; u.proneUntil = 0; u.digUntil = 0; u.holdSince = 0; u.urge = null; u.suppressed = 0; u.roll = 0; u.rollCool = 0; u.dodge = 0; u.dodgeCool = 0; u.think = rng.next() * 0.3; u.stamina = 100; u.noShot = 0; u.contact = null; u.tired = 0; u.rollHeat = 0; u.dizzy = 0; u.restUntil = 0; u.fear = 0; u.carry = null; u.job = null; u.manning = null; u.llm = null; u.heard = null; u.panicUntil = 0; u.ambushUntil = 0; u.aidT = 0; };
  for (const T of teams) for (let i = 0; i < squads; i++) {
    const S = { id: i, side: T.side, order: null, spawnY: (i + 0.5) / squads * W, contact: null, alive: 0, morale: 80, brokenUntil: 0, name: `${i + 1} Sqn`, rallyAt: 0, role: 'line', cas: 0, members: [], kind: SQUAD_KINDS[i % 4] };
    T.squads.push(S);
    for (let k = 0; k < squadSize; k++) {
      const role = SQUAD_KITS[i % 4][k % 10], u = { id: soldiers.length, side: T.side, squad: S, slot: k, role, officer: k === 0, aim: stat(), speed: stat(), agility: stat(), composure: stat(), decision: stat(), anticipation: stat(), kills: 0, rank: 0, billet: null, mines: 0, merit: 0, revives: 0, deathsN: 0, name: `${FIRST[Math.floor(rng.next() * FIRST.length)]} ${LAST[Math.floor(rng.next() * LAST.length)]}` };
      // Veterans come back from the last war with their name, rank and what they learned.
      const vet = campaign?.roster?.[T.side]?.[S.id * squadSize + k];
      if (vet) { u.name = vet.name; u.rank = Math.min(vet.rank, 6); u.lastMerit = vet.merit; u.wars = vet.wars; u.careerKills = vet.kills; u.savedStyle = vet.style || null; for (const key of ['aim', 'composure', 'decision', 'anticipation']) u[key] = Math.min(99, u[key] + vet.xp); }
      M.born(u, vet?.mind || null);
      if (role === 'scout') u.speed = Math.min(99, u.speed + 16); if (role === 'sniper') { u.aim = Math.min(99, u.aim + 14); u.composure = Math.min(99, u.composure + 10); } if (role === 'pioneer') u.decision = Math.min(99, u.decision + 6);
      u.top = 4.6 + u.speed * 0.038; u.acc = 7 + u.agility * 0.06;
      // Every field the per-tick code touches exists from birth, so all soldiers share one object shape and the hot loop stays monomorphic.
      Object.assign(u, { trauma: 0, recoil: 0, heat: 0, vault: 0, rollHeat: 0, stuck: 0, lastX: 0, lastY: 0, jamUntil: 0, overheatUntil: 0, digUntil: 0, ambushUntil: 0, lagUntil: 0, sideStep: 0, cv: false, cvT: -99, cvX: 0, cvY: 0, walkLos: false, lowWall: false, ins: undefined, insT: undefined, beh: undefined, sense: undefined, apart: undefined, mateX: undefined, mateY: undefined, sit: undefined, respawnAt: undefined, openUntil: undefined, dodgeK: undefined, dodgeX: undefined, dodgeY: undefined, rolls: undefined, shotAt: undefined, lastNoise: undefined, shotsRun: undefined, bleedAt: undefined, corpse: undefined, vaultOver: undefined, mineAt: undefined, faceT: undefined, faceX: undefined, faceY: undefined, workT: undefined, panicCool: undefined, wood: undefined, snipe: undefined, teamKills: undefined, postT: undefined }); // the later ones are filled in by depth and nation as the war goes on
      S.members.push(u); soldiers.push(u); spawnAt(u);
    }
    // Veteran and raw squads make battles uneven in interesting places.
    const q = rng.range(-8, 8); for (const u of soldiers.slice(-squadSize)) { u.aim += q; u.composure += q; u.decision += q; }
  }
  // ---- The front: one contact line per sector, moved by where the armies actually are.
  const LANES = big ? 7 : 3, laneW = W / LANES, lanes = Array.from({ length: LANES }, (_, i) => ({ id: i, y: (i + 0.5) * laneW, x: L / 2, str: [0, 0] }));
  const laneOf = (y) => clamp(Math.floor(y / laneW), 0, LANES - 1);
  // ---- Trucks: they load at the depot, drive to the rear of a sector, unload and come back.
  const TRUCK_SEATS = 12, TRUCK_SPEED = 11, trucks = [], depot = (side) => [side ? L - 24 : 24, W / 2];
  for (const side of [0, 1]) for (let i = 0; i < 5; i++) { const [x, y] = depot(side); trucks.push({ id: trucks.length, side, x, y: y + (i - 2) * 7, vx: 0, vy: 0, yaw: 0, hp: 240, state: 'load', cargo: [], since: 0, dest: null, deadUntil: 0 }); }
  // ---- Soldier grid, rebuilt each tick. `occ` lists the cells that hold anyone, so the rest of the map is never walked.
  const US = 12, UW = Math.ceil(L / US) + 1, UH = Math.ceil(W / US) + 1, ugrid = Array.from({ length: UW * UH }, () => []), occ = [];
  const rebuild = () => { for (const c of occ) c.length = 0; occ.length = 0; /* only the cells used last tick can hold anyone */ for (const u of soldiers) { if (u.down) continue; const cell = ugrid[Math.floor(u.x / US) + Math.floor(u.y / US) * UW]; if (!cell.length) occ.push(cell); cell.push(u); } };
  const around = (x, y, r, fn) => { const cx0 = Math.max(0, Math.floor((x - r) / US)), cx1 = Math.min(UW - 1, Math.floor((x + r) / US)), cy0 = Math.max(0, Math.floor((y - r) / US)), cy1 = Math.min(UH - 1, Math.floor((y + r) / US)); for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) for (const u of ugrid[cx + cy * UW]) fn(u); };
  const friendsNear = (x, y, side, r) => { let n = 0; around(x, y, r, (q) => { if (q.side === side && !q.down && dist(q.x, q.y, x, y) < r) n++; }); return n; };
  const aimers = new Int16Array(soldiers.length);
  const heightOf = (u) => (u.pose === POSE.PRONE ? 0.42 : u.pose === POSE.ROLL ? 0.7 : u.pose === POSE.COVER || u.pose === POSE.RELOAD ? CROUCH_H : STAND_H);
  // ---- Projectiles.
  let t = 0, tick = 0, winner = null, leadChanges = 0, lead = -1;
  const bullets = [], nades = [], shells = [], log = [], finishedShots = [], finishedNades = [], finishedShells = [], finishedThrows = [];
  if (TR) { // every projectile is stamped with the event that launched it, whichever module launches it
    const stamp = (arr, fn) => { const p = arr.push.bind(arr); arr.push = (...a) => { for (const o of a) if (o && o.tid === undefined) o.tid = fn(o); return p(...a); }; };
    stamp(bullets, (b) => tr('shot', [b.by?.id ?? -1, b.target?.id ?? -1, b.weapon?.id ?? -1, Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10], cause || b.by?.squad?.tid || 0));
    stamp(nades, (n) => tr(n.smoke ? 'smoke' : 'grenade', [n.by?.id ?? -1, Math.round(n.x), Math.round(n.y)], cause || n.by?.squad?.tid || 0));
    stamp(shells, (h) => tr(h.smoke ? 'smokeshell' : h.mortar ? 'mortar' : h.bomb ? 'bomb' : 'shell', [h.side, Math.round(h.x), Math.round(h.y), h.by?.id ?? -1], cause || teams[h.side]?.ordTid || 0));
  }
  const say = (text, kind = 'info', cat = 'battle', x = null, y = null) => { if (TR) tr('say', [text, kind, cat, x, y]); if (cat === 'highlight' || cat === 'civil' || cat === 'objective' || cat === 'general') { notable.push(text); if (notable.length > 30) notable.shift(); } log.push({ t: Math.round(t), text, kind, cat, x, y }); };
  const SN = ['Azure', 'Crimson'], KN = ['blue', 'red'];
  const gauss = () => (rng.next() + rng.next() + rng.next() - 1.5) / 0.5;
  const fire = (s, q, tz) => {
    M.onShot(s);
    if (s.w.blast && s.w.id !== 8 && friendsNear(q.x, q.y, s.side, (s.w.radius || 3) + 1.5) > 0) { s.cool = 0.5; return; }
    const W0 = s.w.mortar ? WEAPONS.pistol : s.w;
    if (W0.jam && rng.next() < W0.jam * (1 + (100 - s.composure) * 0.01)) { s.jamUntil = t + 1.4 + (100 - s.aim) * 0.012; s.cool = 0.1; return; }
    s.recoil = Math.min(2.5, (s.recoil || 0) + (W0.recoil || 0)); if (W0.heat) { s.heat = (s.heat || 0) + W0.heat; if (s.heat >= 1) s.overheatUntil = t + 3.2; }
    for (let pellet = 0; pellet < (W0.pellets || 1); pellet++) launch(s, q, tz, W0);
    if (D) D.onShot(s, W0); s.ammo--; s.burst++; s.shotsRun = (s.shotsRun || 0) + 1; s.cool = W0.cool + (100 - s.aim) * 0.004 + (W0.burst && s.shotsRun % W0.burst === 0 ? W0.burstGap : 0); s.squad.contact = { x: q.x, y: q.y, t };
    if (s.ammo <= 0) { s.mode = 'safe'; s.goal = null; s.commit = 0; if (s.ammoMags > 0) { s.ammoMags--; s.reload = s.w.reload - s.composure * 0.006; } }
  };
  const launch = (s, q, tz, W0) => {
    const d = dist(s.x, s.y, q.x, q.y), T = clamp(d / W0.speed, 0.05, 1), moving = DM.hypot(s.vx, s.vy) > 1.2, skill = clamp(s.aim * 0.6 + s.composure * 0.4, 5, 99) / 100;
    const lead = clamp(s.anticipation / 90, 0.3, 1), lx = q.x + q.vx * T * lead, ly = q.y + q.vy * T * lead, sd = W0.spread * (1 + (s.recoil || 0)) * (1 + (s.fear || 0) * 0.35) * (1 + (s.tired || 0) * 0.35) * (t < (s.dizzy || 0) ? 1.5 : 1) * (1.02 - skill) * (moving ? 1.25 + (100 - s.composure) * 0.008 : 1) * (s.suppressed > 0 ? 1.5 : 1);
    const z0 = (s.pose === POSE.PRONE ? 0.5 : 1.45) + hAt(s.x, s.y), tzA = tz + hAt(q.x, q.y), yaw = DM.atan2(ly - s.y, lx - s.x) + gauss() * sd, flat = Math.min(d, W0.range) / W0.speed, vz0 = (tzA - z0 + 0.5 * G * flat * flat) / Math.max(flat, 0.05), pitch = DM.asin(clamp(vz0 / W0.speed, -0.5, 0.45)) + gauss() * sd * 0.5;
    const cp = DM.cos(pitch), b = { by: s, target: q, x: s.x + DM.cos(yaw) * 0.55, y: s.y + DM.sin(yaw) * 0.55, z: z0, vx: DM.cos(yaw) * cp * W0.speed, vy: DM.sin(yaw) * cp * W0.speed, vz: DM.sin(pitch) * W0.speed, t0: t, range: W0.range, travelled: 0, dmg: W0.damage, weapon: W0 };
    b.x0 = b.x; b.y0 = b.y; b.z0 = z0; b.vx0 = b.vx; b.vy0 = b.vy; b.vz0 = b.vz; bullets.push(b);
  };
  const kill = (u, by, ptid) => {
    const kpc = cause; if (TR) cause = tr('kill', [u.id, by ? by.id : -1, u.side], ptid ?? cause) || kpc; // what follows (grief, morale, the toll) is caused by this death
    // Down, not gone: a medic has a few seconds to reach them before it costs a ticket.
    wounded.push(u); if (D) D.onDeath(u, by); if (Z) Z.onDeath(u, by); if (EN) EN.onDeath(u); if (by) M.onKill(by, u, inCover); M.onDown(u, by, inCover, around); u.down = true; u.wounded = true; u.bleedAt = t + 12; u.pose = POSE.WOUNDED; u.goal = null; u.aimAt = null;
    if (by && by.side !== u.side) { by.kills++; by.merit += 3; teams[by.side].kills++; } else if (by) { by.merit -= 4; by.teamKills = (by.teamKills || 0) + 1; }
    u.deathsN++; deaths.push([Math.round(t * 10) / 10, Math.round(u.x), Math.round(u.y), u.side, by ? by.id : -1, u.id]);
    let at = null, ad = 40; for (const o of objectives) { const d = dist(o.x, o.y, u.x, u.y); if (d < ad) { ad = d; at = o; } } if (at) at.cas[u.side]++;
    u.squad.cas++;
    const T0 = teams[u.side];
    if (u.billet) { u.billet.holder = null; u.billet = null; }
    if (T0.general === u) { T0.general = null; T0.lastGeneral = u; T0.vacantSince = t; for (const q of T0.squads) q.morale = Math.max(0, q.morale - 8); say(`${SN[u.side]} General ${u.name} is down. Command is vacant`, KN[u.side], 'general', u.x, u.y); }
    if (u.rank >= 3 && by) say(`${RANK_SHORT[u.rank]} ${u.name} of ${SN[u.side]} is down, by ${by.name}`, KN[u.side], 'morale', u.x, u.y);
    const S = u.squad; S.morale -= (u.rank >= 1 ? 12 + u.rank : 6) * (1.3 - u.composure / 100);
    if (by?.squad) by.squad.morale = Math.min(100, by.squad.morale + 1.5);
    if (S.morale < 22 && t > S.brokenUntil) { S.brokenUntil = t + 14; say(`${SN[u.side]} ${S.name} breaks and falls back`, KN[u.side], 'morale', u.x, u.y); }
    cause = kpc;
  };
  const blast = (x, y, z, power, radius, side, by) => {
    const pc = cause; if (TR) cause = tr('blast', [Math.round(x * 10) / 10, Math.round(y * 10) / 10, power, radius, side, by ? by.id : -1]) || pc;
    if (Z) Z.onBlast(x, y, power);
    M.onBlast(x, y, power, around, inCover);
    if (D) { D.onBlast(x, y, z, power, radius, side); D.cutWire(x, y, radius, power); }
    around(x, y, radius + 1, (q) => { if (q.down) return; const d = dist(q.x, q.y, x, y); if (d < radius && lineClear(x, y, z + 0.3, q.x, q.y, 1)) damage(q, Math.round(power * (1 - d / (radius + 0.2))), by); else if (d < radius * 2) q.suppressed = Math.max(q.suppressed, 1.5); });
    { const seen0 = new Set(); for (let dy = -CS; dy <= CS; dy += CS) for (let dx = -CS; dx <= CS; dx += CS) for (const o of [...near(x + dx, y + dy)]) { if (seen0.has(o) || o[6] < 0) continue; seen0.add(o); const ex = Math.max(0, Math.abs(x - o[0]) - o[2]), ey = Math.max(0, Math.abs(y - o[1]) - o[3]), d = DM.hypot(ex, ey); if (d < radius) hitPiece(o, power * 1.1 * (1 - d / (radius + 0.5)), x, y); } }
    for (const c of trucks) if (c.state !== 'dead' && dist(c.x, c.y, x, y) < radius + 1.5) { c.hp -= power; if (c.hp <= 0) { for (const u of c.cargo) { u.inTruck = null; u.deathsN++; deaths.push([Math.round(t * 10) / 10, Math.round(c.x), Math.round(c.y), u.side, -1, u.id]); u.x = c.x; u.y = c.y; u.pose = POSE.DEAD; u.respawnAt = t + 12; teams[u.side].tickets--; teams[u.side].deaths++; u.squad.morale -= 3; } say(`${SN[c.side]} truck destroyed${c.cargo.length ? ` with ${c.cargo.length} aboard` : ''}`, KN[c.side], 'truck', c.x, c.y); finishedNades.push([t, c.x, c.y, 0.5, t, 1]); c.cargo = []; c.state = 'dead'; c.deadUntil = t + 30; } }
    for (const H of hqs) if (dist(H.x, H.y, x, y) < radius + 7) H.hp -= power * 0.5;
    cause = pc;
  };
  const damage = (u, n, by) => { if (D) { D.onHurt(u, n); n *= D.shelter(u); } n *= 1 - 0.3 * (u.armor || 0); const ht = TR ? tr('hurt', [u.id, by ? by.id : -1, Math.round(n * 10) / 10, Math.round(u.hp - n)]) : 0; u.hp -= n; u.suppressed = Math.max(u.suppressed, 1.6); if (u.hp <= 0 && !u.down) kill(u, by, ht || undefined); else M.onHurt(u, n, by, inCover); };
  const stepBullets = () => {
    const h = DT / 3;
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i]; let done = false, hit = 0;
      for (let k = 0; k < 3 && !done; k++) {
        b.vz -= G * h; b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h; b.travelled += DM.hypot(b.vx, b.vy) * h;
        if (b.z <= hAt(b.x, b.y) || b.travelled >= b.range || b.x < 0 || b.y < 0 || b.x > L || b.y > W) { done = true; break; }
        const wall = near(b.x, b.y).find((o) => o[4] > 0 && Math.abs(b.x - o[0]) < o[2] && Math.abs(b.y - o[1]) < o[3] && b.z < o[4] + o[8]);
        if (wall && wall !== b.through) { const thin = Math.min(wall[2], wall[3]) * 2; hitPiece(wall, (b.weapon.breach || 1) * Math.max(4, b.dmg * 0.2), b.x, b.y); if (b.weapon.pen && thin <= b.weapon.pen * 2 && !b.pierced) { b.pierced = true; b.through = wall; b.dmg *= 0.55; } else { done = true; break; } }
        const cell = ugrid[Math.floor(b.x / US) + Math.floor(b.y / US) * UW];
        for (const q of cell) if (!q.down && q.side !== b.by.side && b.z - hAt(q.x, q.y) <= heightOf(q) && dist(q.x, q.y, b.x, b.y) < RADIUS) { const pc = cause; cause = b.tid || 0; damage(q, b.dmg * (1 - (b.weapon.falloff || 0) * Math.min(1, b.travelled / b.range)), b.by); cause = pc; hit = 1; done = true; break; }
      }
      if (!done && b.weapon.suppress && tick % 2 === 0) around(b.x, b.y, 2.2, (q) => { if (q.side !== b.by.side && !q.down && dist(q.x, q.y, b.x, b.y) < 2.2) q.suppressed = Math.min(2.4, q.suppressed + 0.14); });
      if (!done && b.target && !b.target.down && dist(b.x, b.y, b.target.x, b.target.y) < 1.6) b.target.suppressed = Math.min(2.4, b.target.suppressed + 0.05 + (b.weapon.suppress || 0));
      if (done) { bullets.splice(i, 1); finishedShots.push([b.t0, b.x0, b.y0, b.z0, b.vx0, b.vy0, b.vz0, t, b.by.side, hit, b.weapon.id, b.x, b.y, b.by.id]); if (b.weapon.burn) ignite(b.x, b.y, b.by.side, b.by); if (b.weapon.blast) { blast(b.x, b.y, b.z, b.weapon.blast, b.weapon.radius, b.by.side, b.by); finishedNades.push([b.t0, b.x, b.y, Math.max(0.1, b.z), t, 1]); } }
    }
  };
  const lob = (u, k) => {
    u.nades--; u.cool = 0.9; finishedThrows.push([t, u.id]); M.onLob(u); const T0 = 0.95, err = (1.2 - u.aim / 100) * 2, tx = k.x + rng.range(-err, err), ty = k.y + rng.range(-err, err);
    nades.push({ by: u, x: u.x, y: u.y, z: 1.8, vx: (tx - u.x) / T0, vy: (ty - u.y) / T0, vz: (-1.8 + 0.5 * G * T0 * T0) / T0, at: t + 1.7, t0: t, x0: u.x, y0: u.y });
  };
  const burns = [], mines = [], finishedBurns = [], finishedMines = [];
  const ignite = (x, y, side, by) => { if (burns.some((q) => dist(q.x, q.y, x, y) < 1.4)) return; burns.push({ x, y, side, by, r: 2.6, until: t + 6 }); finishedBurns.push([t, Math.round(x * 10) / 10, Math.round(y * 10) / 10, t + 6]); };
  const stepBurns = () => { for (let i = burns.length - 1; i >= 0; i--) { const q = burns[i]; if (t >= q.until) { burns.splice(i, 1); continue; } if (tick % 15 === 0) around(q.x, q.y, q.r + 1, (u) => { if (u.side !== q.side && !u.down && dist(u.x, u.y, q.x, q.y) < q.r) { damage(u, 8, q.by); u.suppressed = Math.max(u.suppressed, 2); } }); } };
  const stepMines = () => { if (tick % 5) return; for (let i = mines.length - 1; i >= 0; i--) { const m = mines[i]; let boom = false; around(m.x, m.y, 2, (u) => { if (u.side !== m.side && !u.down && dist(u.x, u.y, m.x, m.y) < 1.3) boom = true; }); if (!boom) for (const c of trucks) if (c.side !== m.side && c.state !== 'dead' && dist(c.x, c.y, m.x, m.y) < 2.4) boom = true; if (boom) { mines.splice(i, 1); blast(m.x, m.y, 0.1, 95, 3.4, m.side, m.by); finishedNades.push([t, m.x, m.y, 0.1, t, 1]); say(`${SN[1 - m.side]} hit a mine`, KN[1 - m.side], 'battle', m.x, m.y); } } };
  // Mortars: indirect, onto what the squad can see, over any cover.
  const fireMortar = (u, k) => { u.ammo--; u.cool = u.w.cool; const d = dist(u.x, u.y, k.x, k.y), err = 0.5 + d * 0.09 * (1.2 - u.aim / 100); shells.push({ side: u.side, by: u, x: clamp(k.x + rng.range(-err, err), 1, L - 1), y: clamp(k.y + rng.range(-err, err), 1, W - 1), t0: t, at: t + 2 + d * 0.03, power: 60, radius: 3.2, mortar: true }); if (u.ammo <= 0 && u.ammoMags > 0) { u.ammoMags--; u.reload = u.w.reload; } };
  const throwSmoke = (u, k) => {
    u.smokes--; u.cool = 0.9; const d = dist(u.x, u.y, k.x, k.y) || 1, s0 = Math.min(5, d * 0.5), tx = u.x + (k.x - u.x) / d * s0, ty = u.y + (k.y - u.y) / d * s0, T0 = 0.8;
    nades.push({ by: u, smoke: true, x: u.x, y: u.y, z: 1.8, vx: (tx - u.x) / T0, vy: (ty - u.y) / T0, vz: (-1.8 + 0.5 * G * T0 * T0) / T0, at: t + 1, t0: t, x0: u.x, y0: u.y });
  };
  const stepNades = () => {
    for (let i = nades.length - 1; i >= 0; i--) {
      const n = nades[i];
      if (n.vx || n.vy || n.vz) { n.vz -= G * DT; n.x += n.vx * DT; n.y += n.vy * DT; n.z += n.vz * DT; const c = near(n.x, n.y).find((o) => Math.abs(n.x - o[0]) < o[2] && Math.abs(n.y - o[1]) < o[3] && n.z < o[4]); if (c || n.z <= 0.05) { n.z = c && n.z > c[4] - 0.4 ? c[4] : 0.1; n.vx = n.vy = n.vz = 0; } }
      if (t < n.at) continue;
      nades.splice(i, 1);
      if (n.smoke) { smokes.push({ x: n.x, y: n.y, r: 4.5, until: t + 16 }); finishedSmokes.push([t, n.x, n.y, t + 16, 4.5]); continue; }
      finishedNades.push([n.t0, n.x, n.y, n.z, t, 0, n.x0, n.y0]);
      { const pc = cause; cause = n.tid || 0; blast(n.x, n.y, n.z, 75, 3.2, n.by.side, n.by); cause = pc; }
    }
  };
  // ---- The fight, as in the arena: read positions, step out, burst, step back, reload, again.
  const candidates = (u) => {
    const out = [[u.x, u.y]];
    for (let i = 0; i < 8; i++) out.push([u.x + DM.cos(i * 0.785) * 3, u.y + DM.sin(i * 0.785) * 3]);
    const seen = new Set();
    for (const dy of [-8, 0, 8]) for (const dx of [-8, 0, 8]) for (const o of near(u.x + dx, u.y + dy)) { if (seen.has(o) || dist(o[0], o[1], u.x, u.y) > 11) continue; seen.add(o); const ex = o[2] + 0.6, ey = o[3] + 0.6; for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]) out.push([o[0] + a * ex, o[1] + b * ey]); }
    return out.filter(([x, y]) => x >= 1 && y >= 1 && x <= L - 1 && y <= W - 1 && !near(x, y).some((o) => Math.abs(o[0] - x) < o[2] + 0.4 && Math.abs(o[1] - y) < o[3] + 0.4));
  };
  let lastNN = 0;
  const readSpot = (u, k, x, y, safe, pressed) => {
    const moved = dist(x, y, u.x, u.y), r = dist(x, y, k.x, k.y), reach = u.w.range - 1.7, shot = r <= reach && lineClear(x, y, 1.45, k.x, k.y, 1.25), hidden = !lineClear(k.x, k.y, 1.45, x, y, 0.95), nearby = inCover(x, y);
    let score = (rng.next() - 0.5) * (1.3 - u.decision / 100) * 1.4 - moved * (safe ? 0.3 : pressed ? 0.1 : 0.2);
    if (safe) score += (hidden ? 3 : 0) + (nearby ? 1 : 0) + (r > 3 ? 0.5 : -1);
    else { score += shot ? 3 - Math.abs(r - reach * 0.7) * 0.3 : -1.5 - r * (pressed ? 0.25 : 0.12); if (nearby) score += shot ? 2.4 : 0.2; if (hidden && !shot) score -= 0.5; if (!nearby && !pressed) score -= 1.4 + (u.sit?.[2] || 0); score += clamp(hAt(x, y) - hAt(k.x, k.y), -3, 3) * 0.14 + (u.sit?.[0] || 0) * (u.side ? u.x - x : x - u.x) * 0.05; }
    score += M.spotBias(u, x, y, k, safe, shot, nearby, hidden, r, reach);
    let crowd = 0; around(x, y, 2.5, (q) => { if (q !== u && q.side === u.side && dist(q.x, q.y, x, y) < 2.5) crowd++; }); score -= crowd;
    const th = brains[u.side];
    lastNN = 0; if (th) score += lastNN = spotScore(th, [shot ? 1 : 0, hidden ? 1 : 0, nearby ? 1 : 0, safe ? 1 : 0, pressed ? 1 : 0, Math.min(moved, 14) / 14, Math.min(r, 30) / 30, u.hp / 100, Math.min(crowd, 3) / 3, u.suppressed / 2.4, u.w.range / 26]);
    return score;
  };
  const tactic = (u, k, e) => {
    const arrived = !u.goal;
    if (!arrived && t < u.commit) return;
    if (u.mode === 'safe' && arrived && (t < u.hideUntil || u.reload > 0)) return;
    if (u.mode === 'safe' && arrived) u.burst = 0;
    const weak = e && !e.down && (e.reload > 0 || e.hp < 40), done = u.burst >= Math.max(1, 2 + Math.round(u.composure / 35) + M.burstBonus(u)), hurt = u.hp < M.hurtAt(u) && u.composure < 62, th = brains[u.side], lean = th ? stanceScore(th, [u.hp / 100, u.ammo / u.w.mag, u.suppressed / 2.4, weak ? 1 : 0, u.squad.morale / 100, Math.min(u.burst, 6) / 6]) : 0, handSafe = u.ammo <= 0 || u.reload > 0 || (!weak && (done || hurt || u.suppressed > 1.2)), safe = handSafe || lean > 1, N = teams[u.side].nn;
    if (th) { N.stance++; if (safe !== handSafe) N.stanceChanged++; }
    if (!safe && u.mode === 'fight' && arrived && dist(u.x, u.y, k.x, k.y) <= u.w.range - 1.7 && lineClear(u.x, u.y, 1.45, k.x, k.y, 1.25) && (inCover(u.x, u.y) || t < (u.openUntil || 0) || weak)) return;
    const was = u.mode;
    let best = null, bs = -1e9, handBest = null, hs = -1e9;
    for (const c of candidates(u)) { const sc = readSpot(u, k, c[0], c[1], safe, weak), hand = sc - lastNN; if (sc > bs) { bs = sc; best = c; } if (hand > hs) { hs = hand; handBest = c; } }
    if (th) { N.spot++; if (best !== handBest) N.spotChanged++; }
    // A thrown screen when the position is bad and there's nowhere to go.
    const urge = u.urge || [0, 0, 0, 0];
    if (safe && u.smokes > 0 && !inCover(u.x, u.y) && u.cool <= 0 && u.suppressed > 0.5 - urge[0] * 0.3 && rng.next() < 0.3 + urge[0] * 0.2) { throwSmoke(u, k); if (th && urge[0] > 0) N.act[0]++; }
    u.mode = safe ? 'safe' : 'fight'; u.goal = best && dist(best[0], best[1], u.x, u.y) > 0.5 ? best : null; u.commit = t + 0.45 + (100 - u.decision) * 0.008;
    // Nothing better than where they stand: stop looking for a while and fight from here.
    if (!safe && !u.goal) u.openUntil = t + 2.5;
    if (safe && was !== 'safe') u.hideUntil = t + 0.9 + rng.next() * 0.9;
    if (!safe) u.burst = 0;
  };
  const lookFor = (u) => {
    let best = null, bd = 1e9, checks = 0; const sight = Math.max(u.role === 'scout' ? 30 : 18, u.w.range + 3) * (D ? D.vis(u) : 1);
    around(u.x, u.y, sight, (q) => { if (q.side === u.side || q.down) return; const d = dist(u.x, u.y, q.x, q.y); if (q.role === 'medic' && t - (q.shotAt || -9) > 3) return; if (q.role === 'sniper' && d > 11 && (q.pose === POSE.PRONE || q.pose === POSE.COVER) && t - (q.shotAt || -9) > 2.5) return; if (d < bd && d < sight) { if (checks++ > 5) return; if (lineClear(u.x, u.y, u.pose === POSE.COVER ? 1 : 1.65, q.x, q.y, heightOf(q) - 0.1)) { bd = d; best = q; } } });
    return best;
  };
  const k0 = (u, S) => (u.contact && t - u.contact.t < 5) || (S.contact && t - S.contact.t < 5 && dist(S.contact.x, S.contact.y, u.x, u.y) < 28);
  const board = (u, c) => { c.cargo.push(u); if (c.cargo.length === 1) c.since = t; u.down = true; u.inTruck = c; u.pose = POSE.RUN; u.goal = null; u.holding = false; u.respawnAt = Infinity; };
  // The soldier's quick read of the situation, which the action net can lean on.
  const readActions = (u, e) => { const th = brains[u.side]; if (!th) { u.urge = null; return; } let friends = 0, foes = 0; around(u.x, u.y, 14, (q) => { if (q.down) return; if (q.side === u.side) friends++; else foes++; }); u.urge = actionScores(th, [u.hp / 100, u.ammo / u.w.mag, u.suppressed / 2.4, e ? 1 : 0, inCover(u.x, u.y) ? 1 : 0, u.squad.morale / 100, u.w.range / 26, clamp((foes - friends) / 8, -1, 1)]); };
  // Each side's picture of the battlefield: not any one soldier, but who and what is where. It fades unless refreshed.
  const FS = 20, FW = Math.ceil(L / FS) + 1, FH = Math.ceil(W / FS) + 1, fieldMaps = [0, 1].map(() => ({ foe: new Float32Array(FW * FH), friend: new Float32Array(FW * FH), fire: new Float32Array(FW * FH) }));
  const cellOf = (x, y) => clamp(Math.floor(x / FS), 0, FW - 1) + clamp(Math.floor(y / FS), 0, FH - 1) * FW;
  const updateFields = () => { for (const F of fieldMaps) { F.friend.fill(0); for (let i = 0; i < F.foe.length; i++) { F.foe[i] *= 0.82; F.fire[i] *= 0.7; } } for (const u of soldiers) { if (u.down) continue; fieldMaps[u.side].friend[cellOf(u.x, u.y)]++; if (u.contact && t - u.contact.t < 1.5) fieldMaps[u.side].foe[cellOf(u.contact.x, u.contact.y)] += 0.5; if (u.suppressed > 0.5) fieldMaps[u.side].fire[cellOf(u.x, u.y)] += 0.6; } aimers.fill(0); for (const u of soldiers) if (!u.down && u.aimAt !== null) aimers[u.aimAt]++; };
  const readBattlefield = (u) => {
    const F = fieldMaps[u.side], c = cellOf(u.x, u.y), dir = u.side ? -1 : 1, ahead = cellOf(u.x + dir * FS, u.y), th = brains[u.side], S = u.squad, obj = objectives.reduce((b, o) => Math.min(b, dist(o.x, o.y, u.x, u.y)), 999), mates = S.members.filter((m) => !m.down); let cx = 0, cy = 0; for (const m of mates) { cx += m.x; cy += m.y; } if (mates.length) { cx /= mates.length; cy /= mates.length; }
    u.apart = dist(u.x, u.y, cx, cy); u.mateX = cx; u.mateY = cy;
    u.sit = th ? sitScores(th, [Math.min(F.foe[c], 8) / 8, Math.min(F.foe[ahead], 8) / 8, Math.min(F.friend[c], 12) / 12, Math.min(F.friend[ahead], 12) / 12, Math.min(F.fire[c], 6) / 6, S.morale / 100, u.hp / 100, Math.min(obj, 60) / 60, clamp(hAt(u.x, u.y) / 8, -1, 1), Math.min(u.apart, 40) / 40]) : null;
    if (u.sit) { const N = teams[u.side].nn; N.sit = (N.sit || 0) + 1; for (let i = 0; i < 4; i++) N.sitSum[i] += u.sit[i]; }
  };
  const paceFor = (u) => { const l = lanes[laneOf(u.y)]; return (Math.abs(l.x - u.x) < 46 ? 0.55 + u.composure * 0.0015 : 1) + M.pace(u); };
  // Where this soldier can actually draw a weapon or ammunition right now: the nearest stocked depot, front-line cache
  // or serving truck, or the headquarters and its armoury towers. This is what stops a respawned soldier running the
  // whole way back to the rear when there is a cache closer to the line. The answer depends on what they need — an
  // unarmed soldier needs a shelf with guns on it, a dry one a crate of ammunition — and when several places can
  // serve a dry soldier they spread across them, so one cache is not drained by a whole squad at once.
  const hqPts = hqs.map((H) => ({ x: H.x, y: H.y, kind: 'hq', total: 999 }));
  const nearestSupply = (u, need = 'ammo') => {
    // Home bases will always serve, at the price of the walk (+15% on the choice): a stocked cache a little further on is the better answer.
    let best = null, bs = 1e18, bd = 1e18;
    const consider = (p, bias) => { const d = dist(u.x, u.y, p.x, p.y), sc = d * bias; if (sc < bs) { bs = sc; best = p; bd = d; } };
    const availOf = (p) => (need === 'guns' ? (p.stock?.guns ?? 0) : (p.stock?.ammo ?? 0) + (p.kind === 'convoy' ? p.cargo ?? 0 : 0));
    if (D) for (const p of D.resupplyPoints(u.side)) if (availOf(p) >= 1) consider(p, 1);
    for (const o of objectives) if (o.kind === 'tower' && o.owner === u.side) consider(o, 1.15);
    consider(hqPts[u.side], 1.15);
    if (!best) return null;
    if (need === 'ammo') {
      // Dry soldiers spread across the serving places nearby instead of all queueing at one cache.
      const pool = [best];
      const add = (p) => { if (p !== best && dist(u.x, u.y, p.x, p.y) <= bd * 1.3 + 6) pool.push(p); };
      if (D) for (const p of D.resupplyPoints(u.side)) if (availOf(p) >= 1) add(p);
      for (const o of objectives) if (o.kind === 'tower' && o.owner === u.side) add(o);
      add(hqPts[u.side]);
      best = pool[u.id % pool.length]; bd = dist(u.x, u.y, best.x, best.y);
    }
    return { ...best, d: bd };
  };
  const think = (u) => {
    const S = u.squad, e = lookFor(u), T = teams[u.side];
    if (tick % 90 < 10) readActions(u, e);
    if (N && N.truceHold(u)) return;
    if (K && K.lag(u)) return;
    if (D && D.react(u, e)) return;
    u.pace = 1;
    const homeTower = () => objectives.filter((o) => o.kind === 'tower' && o.owner === u.side).sort((a, b) => dist(a.x, a.y, u.x, u.y) - dist(b.x, b.y, u.x, u.y))[0];
    // First stop after HQ, and whenever the ammo runs out: the nearest place that can actually serve the need.
    if (!u.armed || (u.ammo <= 0 && u.ammoMags <= 0 && u.reload <= 0)) { const nd = nearestSupply(u, u.armed ? 'ammo' : 'guns'); if (nd && (!e || !u.armed)) { u.task = A.Equipping; u.mode = 'fight'; u.goal = [nd.x + (u.side ? -3.2 : 3.2), nd.y]; return; } }
    if (u.role === 'medic' && !e) {
      let best = null, bd = 34; for (const q of wounded) if (q.side === u.side) { const d = dist(q.x, q.y, u.x, u.y); if (d < bd) { bd = d; best = q; } }
      if (best) { u.task = A.Medic; u.mode = 'fight'; u.goal = bd > 1.1 ? [best.x, best.y] : null; if (bd <= 1.4) { u.reviving += 0.3; if (u.reviving >= 2) { u.reviving = 0; revive(best, u); } } return; }
    }
    // An officer steadies a shaken squad; a good one can stop a rout.
    if (u.rank >= 1 && !u.down && S.morale < 45 && t > S.rallyAt && u.composure > 40 + rng.next() * 40) { S.morale = Math.min(100, S.morale + 12 + u.composure * 0.08); S.rallyAt = t + 22; u.merit += 2; u.rallyUntil = t + 2.5; if (S.morale > 30) S.brokenUntil = t; say(`${u.name} rallies ${SN[u.side]} ${S.name}`, KN[u.side], 'morale', u.x, u.y); }
    if (t < (u.rallyUntil || 0)) { u.task = A.Rallying; u.goal = null; return; }
    // The general stays behind the line, where orders can be given.
    if (T.general === u && !e) { const mean = lanes.reduce((a, l) => a + l.x, 0) / LANES, dir = u.side ? -1 : 1, gx = clamp(mean - dir * 45, 8, L - 8), gy = W / 2 + DM.sin(u.id) * W * 0.12; u.task = A.Commanding; u.mode = 'fight'; u.pace = 0.8; if (dist(u.x, u.y, gx, gy) > 6) { if (!u.goal || dist(u.goal[0], u.goal[1], gx, gy) > 8) u.goal = [gx, gy]; } return; }
    // Far from the fight with no one in sight: catch a truck instead of marching.
    if (u.armed && T.general !== u && !k0(u, S) && S.order && dist(u.x, u.y, S.order.x, S.order.y) > 60) {
      let best = null, bd = 40; for (const c of trucks) if (c.side === u.side && c.state === 'load' && c.cargo.length < TRUCK_SEATS) { const d = dist(c.x, c.y, u.x, u.y); if (d < bd) { bd = d; best = c; } }
      if (best) { if (bd < 4.5) { board(u, best); return; } u.task = A['To truck']; u.mode = 'fight'; u.goal = [best.x, best.y]; return; }
    }
    if (t < S.brokenUntil) { const tw = homeTower() || { x: teams[u.side].base[0], y: W / 2 }; u.task = A.Retreating; u.mode = 'safe'; u.goal = dist(u.x, u.y, tw.x, tw.y) > 6 ? [tw.x + (u.side ? -5 : 5), tw.y] : null; return; }
    if (e) { u.contact = { x: e.x, y: e.y, t, pid: e.id }; S.contact = { x: e.x, y: e.y, t }; }
    const mine = u.contact && t - u.contact.t < 5 ? u.contact : null, shared = S.contact && t - S.contact.t < 5 && dist(S.contact.x, S.contact.y, u.x, u.y) < 28 ? S.contact : null, k = mine || shared;
    if (D && D.work(u, e)) return;
    if (k) { u.holding = false; u.task = A.Fighting; tactic(u, k, e); return; }
    // Strung out with nothing happening: close up on the squad first.
    if (u.apart > 55 - (u.sit?.[3] || 0) * 15 && !S.order.hold && S.order && !S.order.flank && u.squad.members.length > 1) { u.task = A.Regrouping; u.mode = 'fight'; u.pace = 1; u.holding = false; if (!u.goal) u.goal = [u.mateX, u.mateY]; return; }
    // No contact: move with the squad toward its objective, spreading into a loose line.
    const dest = (D && D.destFor(S)) || S.order || { x: L / 2, y: W / 2, r: 12 };
    u.mode = 'fight'; u.pace = paceFor(u); u.task = u.pace < 1 ? A.Advancing : A.Sprinting;
    if (D && D.roleGoal(u, dest)) return;
    // Near the line, squads bound: half move while the other half watches, then they swap.
    const far = dist(u.x, u.y, dest.x, dest.y) > 9;
    if (u.pace < 1 && far && !dest.flank && (u.slot + Math.floor(t / 4 + S.id * 0.37)) % 2) { u.goal = null; u.holding = false; u.task = A.Overwatch; return; }
    if (dest.flank) { u.task = A.Flanking; u.pace = 0.85; }
    // In the danger zone, move from cover to cover rather than straight across the open.
    if (u.pace < 1 && far && !dest.hold && !u.goal) { const gxx = dest.x, gyy = dest.y, here = dist(u.x, u.y, gxx, gyy); let best = null, bs = 1e9; for (const c of candidates(u)) { if (!inCover(c[0], c[1])) continue; const left = dist(c[0], c[1], gxx, gyy); if (left > here - 3) continue; const sc = dist(c[0], c[1], u.x, u.y) + left * 0.5; if (sc < bs) { bs = sc; best = c; } } if (best) { u.goal = best; return; } }
    if (dest.hold) {
      // Dig in along the line: spread out, support weapons a little behind, and into the nearest cover.
      const dir = u.side ? -1 : 1, support = u.w.range > 12 || u.role === 'medic', gx = clamp(dest.x - (u.w.mortar ? dir * 24 : support ? dir * 7 : 0), 1, L - 1), gy = clamp(dest.y + (u.slot - squadSize / 2) * 3.1, 1, W - 1);
      if (dist(u.x, u.y, gx, gy) > 7) { u.holding = false; if (!u.goal || dist(u.goal[0], u.goal[1], gx, gy) > 4) u.goal = [gx, gy]; return; }
      if (!u.holding && !u.goal) { let best = null, bd = 7; for (const [x, y] of candidates(u)) { if (!inCover(x, y)) continue; const d = dist(x, y, gx, gy); if (d < bd) { bd = d; best = [x, y]; } } u.goal = best; u.holding = true; u.holdSince = t; }
      if (u.holding) {
        u.task = u.w.range > 12 ? A.Overwatch : A.Holding;
        if (u.mines > 0 && mines.filter((m) => m.side === u.side).length < 60 && rng.next() < 0.05) { const a3 = rng.next() * 2 - 1; mines.push({ x: clamp(u.x + dir * (5 + rng.next() * 7), 1, L - 1), y: clamp(u.y + a3 * 8, 1, W - 1), side: u.side, by: u }); u.mines--; finishedMines.push([t, mines.at(-1).x, mines.at(-1).y, u.side]); u.merit += 0.5; }
        // No cover here: make some. Trenches and sandbags are the front line's own terrain.
        const urge = u.urge?.[3] || 0;
        if (!u.goal && !inCover(u.x, u.y) && u.w.range <= 12 && u.role !== 'medic' && T.dug < 110 && t - u.holdSince > (5 - urge * 2) / M.digMult(u)) {
          if (!u.digUntil) u.digUntil = t + 5;
          u.task = A['Digging in'];
          if (t >= u.digUntil) { u.digUntil = 0; const hx = 0.45, hy = 1.5, x = clamp(u.x + dir * 1, 1, L - 1), y = u.y; if (!near(x, y).some((o) => Math.abs(o[0] - x) < o[2] + hx + 0.4 && Math.abs(o[1] - y) < o[3] + hy + 0.4)) { const o = [x, y, hx, hy, 1.15, 'dug']; works.push(o); if (D) D.deform('trench', x, y - 1.5, x, y + 1.5, 0.6); near(x, y).push(o); T.dug++; finishedWorks.push([t, x, y, u.side]); if (urge > 0) T.nn.act[3]++; } u.holdSince = t; }
        }
      }
      return;
    }
    u.holding = false;
    const ang = (u.slot / squadSize) * 6.283 + S.id, spread = Math.min(dest.r * 0.75, 2 + u.slot), gx = clamp(dest.x + DM.cos(ang) * spread, 1, L - 1), gy = clamp(dest.y + DM.sin(ang) * spread, 1, W - 1);
    if (dest.assault && dist(u.x, u.y, gx, gy) < 3) { u.goal = null; return; }
    if (!u.goal || dist(u.goal[0], u.goal[1], gx, gy) > 4) u.goal = [gx, gy];
    if (dist(u.x, u.y, gx, gy) < 2) { const c = candidates(u).filter(([x, y]) => inCover(x, y) && dist(x, y, dest.x, dest.y) < dest.r)[0]; u.goal = c || null; if (!u.goal) u.task = A.Holding; }
  };
  const steer = (u, tx, ty, k) => { const dx = tx - u.x, dy = ty - u.y, d = DM.hypot(dx, dy) || 1, top = u.top * k * (0.82 + 0.18 * u.stamina / 100), want = Math.min(top, d * 3), ax = dx / d * want - u.vx, ay = dy / d * want - u.vy, am = DM.hypot(ax, ay) || 1, lim = u.acc * DT; u.vx += ax / am * Math.min(am, lim); u.vy += ay / am * Math.min(am, lim); };
  const wounded = [];
  const revive = (q, by) => { if (TR) tr('revive', [q.id, by.id]); M.onRevive(by, q); q.down = false; q.wounded = false; q.hp = 45; q.pose = POSE.COVER; q.suppressed = 1; by.revives++; by.merit += 2; q.squad.morale = Math.min(100, q.squad.morale + 4); const i = wounded.indexOf(q); if (i >= 0) wounded.splice(i, 1); };
  const equip = (u, kit = null) => {
    const T = teams[u.side], mat = kit || T.materiel; let w = WEAPONS[{ medic: 'smg', engineer: 'shotgun', pioneer: 'carbine', scout: 'carbine', grenadier: 'gl' }[u.role] || u.role] || WEAPONS.rifle;
    if ((w === WEAPONS.flamer && !MOD.flame) || (w === WEAPONS.mortar && !MOD.mortar)) w = WEAPONS.rifle;
    // A gun from a stocked shelf or the army's materiel is free; otherwise the old strategic supply pays for it.
    const fromStock = !!(mat && mat.guns >= 1);
    if (!fromStock && (w.cost || 0) > T.supply) w = WEAPONS.rifle;
    if (fromStock) mat.guns -= 1; else if (!kit) T.supply -= w.cost || 0;
    let fullKit = true;
    if (mat && mat.ammo >= 1) mat.ammo -= 1; else if (kit) fullKit = false; // a gun but no ammunition crate: half a load scrounged
    if (mat && mat.armor >= 1) { mat.armor -= 1; u.armor = 1; } else u.armor = 0;
    u.w = w; u.ammo = w.mag; u.ammoMags = fullKit ? w.mags : Math.max(1, Math.ceil(w.mags / 2)); u.armed = true; u.nades = u.role === 'rifle' ? 2 : 1; u.smokes = u.role === 'rifle' || u.officer ? 1 : 0; u.mines = u.role === 'engineer' && MOD.mines ? 3 : 0; u.goal = null;
  };
  const stepSoldier = (u) => {
    u.suppressed = Math.max(0, u.suppressed - DT * (1 + M.steady(u))); u.cool = Math.max(0, u.cool - DT); u.dodge = Math.max(0, u.dodge - DT); u.dodgeCool = Math.max(0, u.dodgeCool - DT); u.rollCool = Math.max(0, u.rollCool - DT); u.roll = Math.max(0, u.roll - DT);
    if (u.reload > 0) { u.reload -= DT; if (u.reload <= 0) u.ammo = u.w.mag; }
    u.recoil = Math.max(0, (u.recoil || 0) - DT * 2.2); u.heat = Math.max(0, (u.heat || 0) - DT * 0.16); u.vault = Math.max(0, (u.vault || 0) - DT);
    if (tick % 30 === u.id % 30) readBattlefield(u);
    if (u.ammo <= 0 && u.reload <= 0 && u.ammoMags > 0) { u.ammoMags--; u.reload = u.w.reload - u.composure * 0.006; }
    if (tick % 15 === u.id % 15) {
      const nd = nearestSupply(u, u.armed ? 'ammo' : 'guns');
      if (nd && nd.d < (nd.kind === 'hq' ? 12 : 8)) {
        const T = teams[u.side], local = nd.kind === 'depot' || nd.kind === 'cache' || nd.kind === 'convoy';
        // Arming at a depot, cache or truck draws the kit off its shelves; arming at home draws on the armoury.
        if (!u.armed) { if (!local) equip(u); else { const kit = D.drawKit(nd); if (kit.guns >= 1) equip(u, kit); } }
        else if (u.ammoMags < u.w.mags / 2) {
          if (local) { if (D.takeSupply(nd, 1.2, ['ammo']) > 0) { u.ammoMags = u.w.mags; u.ammo = u.w.mag; } }
          else { u.ammoMags = u.w.mags; u.ammo = u.w.mag; if (T.supply > 2) T.supply -= 0.4; }
        }
      }
    }
    u.think -= DT; if (u.think <= 0) { u.think = 0.3; think(u); }
    if (D && u.job) D.workTick(u);
    // Whether we're in cover only changes when we move: re-test after a quarter metre, or every ten ticks.
    if (tick - u.cvT >= 10 || Math.abs(u.x - u.cvX) + Math.abs(u.y - u.cvY) > 0.25) { u.cv = inCover(u.x, u.y); u.cvT = tick; u.cvX = u.x; u.cvY = u.y; }
    const covered = u.cv, k = u.contact && t - u.contact.t < 5 ? u.contact : null, moving = u.goal && dist(u.x, u.y, u.goal[0], u.goal[1]) >= 0.8;
    if (u.goal && !moving) u.goal = null;
    const target = u.aimAt !== null ? soldiers[u.aimAt] : null, walking = moving && !u.reload && k && dist(u.x, u.y, k.x, k.y) < u.w.range - 1 && (tick % 4 === u.id % 4 ? (u.walkLos = lineClear(u.x, u.y, 1.45, k.x, k.y, 1.2)) : u.walkLos); // the line of sight is re-checked every fourth tick
    // Feelers: five short rays ahead, so a soldier knows about a wall before reaching it, and can step around or over it.
    if (moving && tick % 6 === u.id % 6 && u.vault <= 0) {
      const head = DM.atan2(u.goal[1] - u.y, u.goal[0] - u.x), sense = u.sense = [0, 0, 0, 0, 0]; let ahead = null;
      for (let i = 0; i < 5; i++) { const a0 = head + (i - 2) * 0.55, o = blockedBy(u.x, u.y, u.x + DM.cos(a0) * 3.2, u.y + DM.sin(a0) * 3.2, 0.32); if (o) { sense[i] = 1; if (i === 2) ahead = o; } }
      u.sideStep = 0; if (ahead) { const left = sense[0] + sense[1], right = sense[3] + sense[4]; u.sideStep = left < right ? -1 : right < left ? 1 : u.id % 2 ? 1 : -1;
        // Low and thin: go over it, if the goal lies beyond.
        if (ahead[4] <= 1.35 && Math.min(ahead[2], ahead[3]) <= 0.75 && dist(u.x, u.y, u.goal[0], u.goal[1]) > 2.5 && u.stamina > 30 && u.agility > 30) { u.vault = 0.55; u.vaultOver = ahead; u.stamina -= 3; u.vx = DM.cos(head) * u.top * 0.75; u.vy = DM.sin(head) * u.top * 0.75; } }
    }
    // Pinned in the open with nowhere to go: hit the dirt and crawl.
    if (!covered && !u.roll && t >= u.proneUntil && u.suppressed > 1.1 - (u.urge?.[2] || 0) * 0.35 && !(k && walking)) { u.proneUntil = t + 2 + rng.next() * 1.5; if ((u.urge?.[2] || 0) > 0) teams[u.side].nn.act[2]++; }
    const prone = t < u.proneUntil && !u.roll;
    // Under someone's sights in the open, on the way somewhere: roll. Agility decides how often and how far.
    u.rollHeat = Math.max(0, (u.rollHeat || 0) - DT / 8);
    if (moving && !walking && !covered && !u.rollCool && u.dodge <= 0 && u.stamina > 30 && u.suppressed > 0 && dist(u.x, u.y, u.goal[0], u.goal[1]) > 2 && rng.next() < (0.06 + u.agility * 0.002) / (1 + (u.rollHeat || 0) * 2)) { const gd = dist(u.x, u.y, u.goal[0], u.goal[1]); u.roll = u.dodge = 0.5; u.dodgeK = 1 + u.agility * 0.004; u.dodgeX = (u.goal[0] - u.x) / gd; u.dodgeY = (u.goal[1] - u.y) / gd; u.rollHeat = (u.rollHeat || 0) + 1; u.stamina -= 4 + 5 * u.rollHeat; u.rollCool = (3.6 - u.agility * 0.018) * (1 + 0.7 * u.rollHeat); u.dizzy = t + 0.8 + 0.5 * u.rollHeat; u.rolls = (u.rolls || 0) + 1; }
    if (u.dodge > 0) { u.vx += (u.dodgeX * u.top * u.dodgeK - u.vx) * 0.5; u.vy += (u.dodgeY * u.top * u.dodgeK - u.vy) * 0.5; }
    else if (moving) { if (u.vault > 0) { /* momentum carries over the obstacle */ } else { if (!u.way || tick % 4 === u.id % 4) u.way = route(u, u.goal[0], u.goal[1], false, u.way); const [rx, ry] = u.way, sk = u.sideStep || 0, gd0 = DM.hypot(rx - u.x, ry - u.y) || 1, grade = (hAt(u.x + (rx - u.x) / gd0 * 2, u.y + (ry - u.y) / gd0 * 2) - hAt(u.x, u.y)) / 2, slope = clamp(1 - grade * 1.4, 0.6, 1.12); steer(u, rx - (ry - u.y) / gd0 * sk * 1.2, ry + (rx - u.x) / gd0 * sk * 1.2, prone ? 0.13 : walking ? 0.34 + u.composure * 0.002 : Math.min(u.pace, u.stamina < 35 ? 0.7 : 1) * slope * biomeSpeed(u.x, u.y) * (N ? N.roadK(u.x, u.y) : 1) * (1 - (u.tired || 0) * 0.2) * (t < (u.dizzy || 0) ? 0.8 : 1) * (D ? D.wireSlow(u) : 1)); } } else steer(u, u.x, u.y, 1);
    u.x = clamp(u.x + u.vx * DT, 0.5, L - 0.5); u.y = clamp(u.y + u.vy * DT, 0.5, W - 0.5);
    // Wall contact is only worth scanning while the body is actually travelling somewhere.
    if (moving || Math.abs(u.vx) + Math.abs(u.vy) > 0.5 || u.vault > 0) for (const o of near(u.x, u.y)) { if (u.vault > 0 && o === u.vaultOver) continue; const ox = u.x - o[0], oy = u.y - o[1], lx = o[2] + RADIUS, ly = o[3] + RADIUS; if (Math.abs(ox) < lx && Math.abs(oy) < ly) { if (lx - Math.abs(ox) < ly - Math.abs(oy)) { u.x = o[0] + Math.sign(ox || 1) * lx; u.vx = 0; } else { u.y = o[1] + Math.sign(oy || 1) * ly; u.vy = 0; } } }
    // Not getting anywhere? Stop, sidestep and rethink, rather than pushing against a wall.
    if (tick % 30 === u.id % 30) { if (moving && dist(u.x, u.y, u.lastX ?? 0, u.lastY ?? 0) < 0.5) { u.stuck = (u.stuck || 0) + 1; u.way = null; if (u.stuck >= 2) { u.stuck = 0; u.goal = null; u.commit = 0; const a2 = rng.next() * 6.283; u.vx = DM.cos(a2) * 3; u.vy = DM.sin(a2) * 3; } } else u.stuck = 0; u.lastX = u.x; u.lastY = u.y; }
    u.stamina = clamp(u.stamina + (DM.hypot(u.vx, u.vy) > u.top * 0.6 ? -DT * 1.6 : DT * 2), 25, 100);
    const popUp = !moving && covered && u.mode === 'fight' && u.cool > 0.22 && !u.w.planted && (tick % 6 !== u.id % 6 ? u.lowWall : (u.lowWall = near(u.x, u.y).some((o) => o[4] > 0 && o[4] < 1.7 && Math.abs(o[0] - u.x) < o[2] + 0.95 && Math.abs(o[1] - u.y) < o[3] + 0.95)));
    u.pose = prone ? POSE.PRONE : u.reload > 0 && !moving ? POSE.RELOAD : u.roll > 0 ? POSE.ROLL : walking || (moving && u.pace < 1) ? POSE.WALK : moving ? POSE.RUN : popUp || covered && (u.mode === 'safe' || ((u.holding || u.task === A.Overwatch) && u.w.range <= 12) || u.suppressed > 0.8) ? POSE.COVER : POSE.AIM;
    u.action = u.vault > 0 ? A.Vaulting : t < (u.jamUntil || 0) ? A['Clearing jam'] : t < (u.overheatUntil || 0) ? A.Overheated : u.reload > 0 ? A.Reloading : u.roll > 0 ? A.Rolling : prone ? A.Prone : u.pose === POSE.COVER ? (u.task === A['Digging in'] || (u.job && u.task >= A.Chopping) ? u.task : A['In cover']) : u.task;
    if (u.pose === POSE.COVER && u.mode === 'safe' && u.ammo <= Math.ceil(u.w.mag / 3) && !u.reload && u.w.mag > 1) { if (u.ammoMags > 0) { u.ammoMags--; u.reload = u.w.reload - u.composure * 0.006; } }
    if (u.pose === POSE.RUN || u.pose === POSE.ROLL || (u.pose === POSE.COVER && !popUp)) u.aimT = 0;
    if (t < (u.jamUntil || 0) || t < (u.overheatUntil || 0)) return;
    if (N && N.truceOn()) return;
    if (u.digUntil && t < u.digUntil) return;
    if (k) u.noShot += DT;
    // Mortar crews stop, set up and drop rounds on whatever the squad has spotted, well behind the line.
    if (u.w.mortar && u.armed) {
      const c = u.squad.contact && t - u.squad.contact.t < 6 ? u.squad.contact : k;
      if (c && !u.reload && u.cool <= 0 && u.ammo > 0 && !moving) { const d = dist(u.x, u.y, c.x, c.y); if (d > 9 && d < u.w.range && friendsNear(c.x, c.y, u.side, 9) === 0) { fireMortar(u, c); u.action = A.Suppressing; } }
      if (c && dist(u.x, u.y, c.x, c.y) < 9 && false) u.noShot = 0;
    }
    if (u.w.mortar && dist(u.x, u.y, (k || { x: 1e4 }).x, (k || { y: 1e4 }).y) > 9) return;
    if (u.reload > 0 || u.cool > 0 || u.ammo <= 0 || u.pose === POSE.RUN || u.pose === POSE.ROLL || u.pose === POSE.COVER || (u.w.planted && u.pose === POSE.WALK)) return;
    // Aim only at someone with a clear path. The check is cheap because it's local and only runs when ready to fire.
    const shotRange = u.w.mortar ? 8 : u.w.range;
    let seen = target && !target.down && target.side !== u.side ? target : null;
    const zOf = (q) => (inCover(q.x, q.y) ? heightOf(q) - 0.28 : heightOf(q) * 0.68), reach = shotRange - 1.6;
    if (seen && (dist(u.x, u.y, seen.x, seen.y) >= reach || !lineClear(u.x, u.y, 1.45, seen.x, seen.y, zOf(seen)))) seen = null;
    if (seen && t < (u.ambushUntil || 0) && dist(u.x, u.y, seen.x, seen.y) > 9) seen = null;
    if (!seen && tick % 5 === u.id % 5) { let bd = 1e9; around(u.x, u.y, reach, (q) => { if (q.side === u.side || q.down || (q.role === 'medic' && t - (q.shotAt || -9) > 3)) return; const d = dist(u.x, u.y, q.x, q.y); const sc = d + aimers[q.id] * (1.6 + (u.sit?.[1] || 0) * 1.2); if (d < reach && sc < bd && lineClear(u.x, u.y, 1.45, q.x, q.y, zOf(q))) { bd = sc; seen = q; } }); }
    if (seen) {
      u.noShot = 0;
      if (u.aimAt !== seen.id) { u.aimAt = seen.id; u.aimT = 0; }
      // Too many rifles on one target already? Look for another next time round.
      if (aimers[seen.id] > 3 + (u.sit?.[1] || 0) * -2 && tick % 15 === u.id % 15) { u.aimAt = null; return; }
      u.aimT += DT;
      if (u.aimT >= 0.68 - u.composure * 0.006 - M.aimQuick(u)) fire(u, seen, zOf(seen));
    } else {
      u.aimAt = null;
      if (N && N.shootCiv(u)) return;
      // Keep heads down at a known position, if a round can get over there.
      if (k && u.ammo > 1 && u.pose === POSE.AIM) { const d = dist(u.x, u.y, k.x, k.y), want = (u.w.suppress ? 0.2 : 0.012) * (1 + (u.urge?.[1] || 0)) * (t < (u.llmSup || 0) ? 10 : 1); if (d < u.w.range - 1 && rng.next() < want && lineClear(u.x, u.y, 1.45, k.x, k.y, 1.5)) { fire(u, { x: k.x, y: k.y, vx: 0, vy: 0 }, 1.5); u.action = A.Suppressing; if ((u.urge?.[1] || 0) > 0) teams[u.side].nn.act[1]++; return; } }
      if (k && u.nades > 0 && u.noShot > 0.6) { const d = dist(u.x, u.y, k.x, k.y); if (d > 3.5 && d < 12 && rng.next() < (0.015 + u.decision * 0.0004) * M.nadeMult(u) && friendsNear(k.x, k.y, u.side, 6) === 0) lob(u, k); }
    }
  };
  // ---- The chain of command. Every billet covers a group of squads; orders pass down it, and a gap slows them.
  const buildChain = (T) => {
    const list = T.squads, chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n)), B = [], add = (rank, title, squads, parent) => { const b = { rank, title, squads, parent, holder: null }; B.push(b); return b; };
    const top = add(10, 'Theatre', list, null), dep = add(9, 'Deputy, fires and reserves', list, top);
    const half = Math.ceil(list.length / 2);
    [list.slice(0, half), list.slice(half)].forEach((wing, w) => { if (!wing.length) return; const wn = w ? 'South' : 'North', mg = add(8, `${wn} Wing`, wing, dep), bg = add(7, `${wn} Brigade`, wing, mg);
      chunk(wing, 6).forEach((rg, r) => { const col = add(6, `${wn} Regt ${r + 1}`, rg, bg), lt = add(5, `${wn} Bn ${r + 1}`, rg, col), maj = add(4, `${wn} Bn ${r + 1} XO`, rg, lt);
        chunk(rg, 3).forEach((coy, c) => { const cap = add(3, `${wn} ${r + 1}/${c + 1} Coy`, coy, lt), xo = add(2, `${wn} ${r + 1}/${c + 1} Coy XO`, coy, cap); void maj; for (const S of coy) { S.coy = cap; S.wing = mg; S.brigade = bg; S.regt = col; S.leader = add(1, S.name, [S], cap); } void xo; }); }); });
    T.chain = B; T.top = top; T.deputy = dep;
  };
  const inScope = (b) => soldiers.filter((u) => u.side === b.squads[0].side && !u.down && b.squads.includes(u.squad));
  const fillBillet = (T, b) => {
    const pool = inScope(b).filter((u) => !u.billet || u.billet.rank < b.rank); if (!pool.length) return;
    const score0 = (u) => u.rank * 25 + u.merit * 2 + u.decision * 0.3 + u.composure * 0.2 + (u.officer ? 6 : 0);
    const u = pool.reduce((a, q) => (score0(q) > score0(a) ? q : a), pool[0]), was = u.rank;
    if (u.billet) u.billet.holder = null;
    u.billet = b; b.holder = u; u.rank = Math.max(u.rank, b.rank);
    if (t > 3 && u.rank > was && u.rank >= 3) say(`${u.name} promoted to ${RANKS[u.rank]}, ${b.title}`, KN[T.side], 'rank', u.x, u.y);
  };
  // Promotion for action: enough merit earns the next rank, even without a post to fill.
  const stepChain = () => {
    if (tick % 45) return;
    for (const T of teams) {
      for (const b of T.chain) if (b.rank < 10 && !b.holder) fillBillet(T, b);
      for (const u of soldiers) if (u.side === T.side && !u.down && u.rank < 6 && u.merit >= MERIT_FOR[u.rank + 1]) { u.rank++; if (u.rank >= 3) say(`${u.name} promoted to ${RANKS[u.rank]} for action`, KN[T.side], 'rank', u.x, u.y); }
    }
    for (const T of teams) for (const S of T.squads) if (S.pending && t >= S.pending.at) { S.order = S.pending.order; S.role = S.pending.role; if (TR) S.tid = tr('ordered', [S.side, S.id], S.pending.tid || 0); S.pending = null; if (K) K.applied(S); }
  };
  // How long an order takes to reach a squad: a step for each level, more for each empty post.
  const delayTo = (S) => { let d = 0.6; for (const b of [S.wing, S.brigade, S.regt, S.coy, S.leader]) d += b && b.holder ? 0.5 : 2.2; return d; };
  const issue = (S, order, role, prio = 0) => { if (t < 3) { S.order = order; S.role = role; return true; } let extra = 0; if (K) { const r = K.route(S, order, role, prio); if (r === false) return false; order = r.order; role = r.role; extra = r.delay; }
    // A garbled order while the line is being established still must not march a squad into the enemy's trenches.
    if (N && phaseNow() !== 'engage' && order.hold) order = { ...order, x: S.side ? Math.max(order.x, L / 2 + 26) : Math.min(order.x, L / 2 - 26) };
    const tid = TR ? tr('issue', [S.side, S.id, Math.round(order.x ?? -1), Math.round(order.y ?? -1), role, order.hold ? 'hold' : order.flank ? 'flank' : order.assault ? 'assault' : 'move', prio], cause || teams[S.side].stratTid || 0) : 0; if (S.pending) S.pending = { order, role, at: S.pending.at, tid }; else S.pending = { order, role, at: t + delayTo(S) + extra, tid }; return true; };
  // ---- The general: promoted by a vote of squads, or earned by action in the field.
  const promote = (T) => {
    const pool = soldiers.filter((u) => u.side === T.side && !u.down); if (!pool.length) return;
    const hero = pool.reduce((a, u) => (u.merit > a.merit ? u : a), pool[0]);
    let chosen = null, method = '';
    const fresh = t < 2 && campaign?.roster?.[T.side]?.length;
    if (!fresh && hero.merit >= 25) { chosen = hero; method = `field promotion, ${hero.kills} takedowns and ${hero.revives} revives`; }
    else {
      const seniors = pool.filter((u) => u.rank >= (fresh ? 2 : 6)), officers = seniors.length ? seniors : pool.filter((u) => u.officer), list = officers.length ? officers : pool, votes = new Map();
      for (const S of T.squads) { let pick = null, ps = -1e9; for (const c of list) { const sc = c.decision + c.composure + c.merit * 3 + (c.lastMerit || 0) * 2 + c.rank * 5 + (c.squad === S ? 18 : 0) + rng.next() * 30; if (sc > ps) { ps = sc; pick = c; } } votes.set(pick, (votes.get(pick) || 0) + 1); }
      let top = 0; for (const [c, v] of votes) if (v > top) { top = v; chosen = c; }
      method = fresh ? `elected for war ${campaign.war + 1} on last war's record, ${top} of ${T.squads.length} squads` : `squad vote, ${top} of ${T.squads.length}`;
    }
    if (chosen.billet) chosen.billet.holder = null;
    chosen.billet = T.top; T.top.holder = chosen; chosen.rank = 10;
    T.general = chosen; T.genMethod = method; T.genSince = t; T.generals++;
    // The new general brings a temperament of their own; command will lean on it. A general who has
    // commanded before keeps the style they are known for.
    T.genStyle = chosen.savedStyle || temperamentOf(chosen);
    say(`${chosen.name} of ${chosen.squad.name} is ${SN[T.side]}'s general (${method}). Temperament: ${T.genStyle.title}`, KN[T.side], 'general', chosen.x, chosen.y);
  };
  const recallFor = (T) => {
    const mem = campaign?.memory || [], v = [0, 0, 0, 0]; let n = 0;
    for (const m of mem) { if (m.winner < 0) continue; const w = m.theme === theme ? 1 : 0.25; for (const s of [0, 1]) { const sign = m.winner === s ? 1 : -1; for (let i = 0; i < 4; i++) v[i] += sign * w * m.doctrine[s][i]; n += w; } }
    const out = { v: n ? v.map((q) => clamp(q / n * 2.5, -1, 1)) : v, wars: mem.length, here: mem.filter((m) => m.theme === theme).length };
    if (mem.length) { const k = ['aggression', 'flanking', 'artillery', 'reserves'], best = out.v.map((q, i) => [Math.abs(q), i]).sort((a, b) => b[0] - a[0])[0]; say(`${SN[T.side]} staff recall ${mem.length} past wars, ${out.here} on ${theme}: ${out.v[best[1]] >= 0 ? 'more' : 'less'} ${k[best[1]]}`, KN[T.side], 'general'); }
    return out;
  };
  const order = (T, text, x, y, b = null) => { const h = (b && b.holder) || T.general; T.orders++; if (TR) T.ordTid = tr('command', [T.side, h.id, text, x, y], cause || T.stratTid || 0); /* stratTid: the auditor marks the President directive in force, which shapes the general's plan */ say(`${RANK_SHORT[h.rank]} ${h.name}: ${text}`, KN[T.side], 'order', x, y); };
  // The opening of a war is its own phase: deploy, fortify the line, stock it, and only then engage. In a nation war the
  // generals hold the line while the pioneers dig and the depots fill, unless the President has ordered otherwise.
  let warPhase = 'deploy', phaseSaid = '';
  const PHASE_WORDS = { fortify: 'The armies dig in: trenches, wire and sandbags along a chosen line', supply: 'Caches and depots go up behind the line, and the supply trucks start running', engage: 'The lines are set — the engagement begins' };
  const phaseNow = () => {
    if (!N) return 'engage';
    if (t > 150 || teams.some((T) => T.squads.some((S) => S.contact && t - S.contact.t < 8))) warPhase = 'engage';
    else if (t > 95) warPhase = 'supply';
    else if (t > 40) warPhase = 'fortify';
    else warPhase = 'deploy';
    if (warPhase !== phaseSaid) { phaseSaid = warPhase; if (PHASE_WORDS[warPhase] && t > 2) say(PHASE_WORDS[warPhase], 'end', 'highlight'); }
    return warPhase;
  };
  const command = (T) => {
    const me = T.side, all = objectives.filter((o) => o.kind === 'point'), held = all.filter((o) => o.owner === me).length, theirs = all.filter((o) => o.owner === 1 - me).length, E = teams[1 - me], th = brains[me];
    const alive = T.squads.map((S) => soldiers.filter((u) => u.squad === S && !u.down));
    T.squads.forEach((S, i) => { S.alive = alive[i].length; if (S.lane === undefined) S.lane = i % LANES; });
    // No general, no new orders: squads carry on with the last ones they had.
    if (!T.general) return;
    const G = T.genStyle || (T.genStyle = temperamentOf(T.general));
    const moraleAvg = T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length, avgLine = lanes.reduce((a, l) => a + l.x, 0) / LANES, progress = (me ? L - avgLine : avgLine) / L, ownStr = lanes.reduce((a, l) => a + l.str[me], 0), foeStr = lanes.reduce((a, l) => a + l.str[1 - me], 0);
    // Past wars on this kind of ground: lean toward what won there, and away from what lost.
    const rec = T.recall || (T.recall = recallFor(T));
    const docOut = th ? doctrineScores(th, [held / all.length, theirs / all.length, clamp((T.tickets - E.tickets) / 300, -1, 1), clamp(T.supply / 300, 0, 1), moraleAvg / 100, clamp(t / 900, 0, 1), progress, clamp((ownStr - foeStr) / 60, -1, 1)]) : [0, 0, 0, 0];
    // Doctrine is the general's temperament plus what the network has learned, not just the network.
    const D = T.doctrine = {
      aggression: clamp(docOut[0] * 0.5 + G.aggression * 0.8 + rec.v[0] * 0.3, -1, 1),
      flank: clamp(0.08 + 0.24 * (docOut[1] + rec.v[1] * 0.5) + 0.24 * G.flank, 0, 0.5),
      artillery: clamp(docOut[2] * 0.5 + G.artillery * 0.7 + rec.v[2] * 0.3, -1, 1),
      reserve: clamp(0.05 + 0.16 * (docOut[3] + rec.v[3] * 0.5) + 0.16 * G.reserve, 0, 0.4),
    };
    const deep = me ? avgLine < L * 0.22 : avgLine > L * 0.78;
    const was = T.posture; T.posture = held / all.length >= 0.55 || deep ? 'assault' : T.tickets < E.tickets - 150 && theirs / all.length >= 0.4 ? 'counterattack' : D.aggression < -0.45 + G.reserve * 0.15 ? 'hold' : held / all.length >= 0.42 - G.aggression * 0.08 ? 'hold' : 'advance';
    if (T.llmGen && t < T.llmGen.until && T.llmGen.posture) T.posture = T.llmGen.posture;
    if (N && phaseNow() !== 'engage' && !(T.llmGen && t < T.llmGen.until && T.llmGen.posture)) T.posture = 'hold';
    if (T.posture !== was && t > 5) order(T, `all sectors, ${T.posture}`);
    // Rank the sectors: hand-written need, adjusted by the sector net.
    const dir = me ? -1 : 1, prizeIn = (l) => objectives.filter((o) => o.owner !== me && laneOf(o.y) === l.id && Math.abs(o.x - l.x) < 34).length;
    let handBest = 0, nnBest = 0, hb = -1e9, nb = -1e9;
    T.sector = lanes.map((l) => {
      // Each general has a preferred part of the front: flankers work the edges, methodical commanders the centre.
      const edge = LANES > 1 ? (l.id / (LANES - 1)) * 2 - 1 : 0;
      const gap = l.str[1 - me] - l.str[me], prize = prizeIn(l), hand = gap * 0.15 + prize * (0.35 + 0.4 * G.focus) + G.bias * edge * 0.45;
      const nn = th ? sectorScore(th, [l.str[me] / 40, l.str[1 - me] / 40, (me ? L - l.x : l.x) / L, prize ? 1 : 0, objectives.some((o) => o.owner === me && laneOf(o.y) === l.id) ? 1 : 0, 1 - Math.abs(l.y - W / 2) / (W / 2), clamp((T.tickets - E.tickets) / 300, -1, 1), clamp(T.supply / 300, 0, 1), moraleAvg / 100, l.str[1 - me] === 0 ? 1 : 0]) : 0;
      if (hand > hb) { hb = hand; handBest = l.id; } if (hand + nn > nb) { nb = hand + nn; nnBest = l.id; }
      return Math.round((hand + nn) * 100) / 100;
    });
    if (T.llmGen && t < T.llmGen.until && T.llmGen.focus !== undefined) T.sector[T.llmGen.focus] += 1.5;
    if (th) { T.nn.sector++; if (handBest !== nnBest) T.nn.sectorChanged++; }
    const n = T.squads.length; let nReserve = Math.round(n * D.reserve), nFlank = Math.round(n * D.flank);
    // Even the most cautious or manoeuvre-minded general keeps a line in front of the enemy.
    if (nReserve + nFlank > n - 2) { const q = (n - 2) / (nReserve + nFlank); nReserve = Math.floor(nReserve * q); nFlank = Math.floor(nFlank * q); }
    const enemyHQ = hqs[1 - me], counts = {}, rank = T.sector.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    T.squads.forEach((S, i) => {
      if (!S.alive) return;
      if (t < (S.presUntil || 0)) return; // the President's own order stands until events overtake it
      const cx = alive[i].reduce((a, u) => a + u.x, 0) / S.alive, cy = alive[i].reduce((a, u) => a + u.y, 0) / S.alive, slot = (S.id * 7 + Math.floor(t / 60)) % n, was2 = S.role;
      // In an assault, a share of the army goes for the enemy HQ itself; bold generals send more.
      const assaultShare = clamp(0.3 + 0.35 * G.aggression + 0.2 * G.tempo, 0.2, 0.85);
      if (T.posture === 'assault' && (S.id % 10) < assaultShare * 10) { const o2 = { x: enemyHQ.x + (me ? 13 : -13) * -1, y: enemyHQ.y, r: 12, assault: true }; issue(S, o2, 'assault'); if (was2 !== 'assault') order(T, `${S.name}, assault their HQ`, o2.x, o2.y, S.regt); return; }
      if (slot < nReserve) { const l = lanes[rank[0][1]]; S.lane = l.id; issue(S, { x: clamp(l.x - dir * 34, 4, L - 4), y: clamp(l.y + (S.id % 3 - 1) * laneW * 0.3, 2, W - 2), r: 6, hold: true }, 'reserve'); return; }
      // No flanking moves while the line is still being dug: those squads dig with everyone else.
      if (slot < nReserve + nFlank && !(N && phaseNow() !== 'engage')) {
        const l = lanes[rank[Math.min(1, LANES - 1)][1]], side2 = S.id % 2 ? 1 : -1, y2 = clamp(l.y + side2 * laneW * 0.55, 3, W - 3);
        S.lane = l.id; const o3 = { x: clamp(l.x + dir * 12, 4, L - 4), y: y2, r: 8, flank: true }; issue(S, o3, 'flank');
        if (was2 !== 'flank') order(T, `${S.name}, flank in sector ${l.id + 1}`, o3.x, y2, S.brigade); return;
      }
      const lane = lanes[S.lane], pushing = lane.str[me] > lane.str[1 - me] * (1.2 - 0.35 * D.aggression);
      // A point near the line that isn't ours is worth leaving the line for — but during the opening the army takes
      // only the ground on its own side, and leaves the disputed middle alone until the engagement.
      const opening = N && phaseNow() !== 'engage';
      const prize = objectives.filter((o) => o.owner !== me && laneOf(o.y) === S.lane && Math.abs(o.x - lane.x) < 34 + 10 * D.aggression && (counts[o.id] || 0) < 3 && (o.kind === 'point' || o.home === me || T.posture !== 'advance') && (!opening || o.kind !== 'point' || (me ? o.x > L / 2 + 26 : o.x < L / 2 - 26))).sort((a, b) => dist(a.x, a.y, cx, cy) - dist(b.x, b.y, cx, cy))[0];
      if (prize) { issue(S, prize, 'line'); counts[prize.id] = (counts[prize.id] || 0) + 1; return; }
      { const sp = N ? N.prize(me, S, cx, cy, counts) : null; if (sp) { issue(S, sp, 'line'); return; } }
      // While the battle line is being established, the squads hold on their own side of it — dug in behind it,
      // leaving a no-man's-land — not on top of the enemy's half-dug trench.
      const back = N && phaseNow() !== 'engage' ? 26 : 0;
      issue(S, { x: clamp(lane.x - dir * back + dir * (pushing ? ({ assault: 18, counterattack: 12, advance: 9, hold: -3 }[T.posture] ?? 6) * (0.6 + 0.6 * D.aggression) : -9), 4, L - 4), y: clamp(lane.y + ((S.id % 3) - 1) * laneW * 0.3, 2, W - 2), r: 6, hold: true }, 'line');
    });
    // Reinforce: every cycle, the top-ranked sector takes a squad from the lowest.
    const weak = rank[0], safe = rank[LANES - 1];
    if (weak[0] - safe[0] > 1.5 && t >= (T.nextShift || 0)) { const S = T.squads.find((q) => q.lane === safe[1] && q.role === 'line' && q.wing?.holder); if (S) { S.lane = weak[1]; T.nextShift = t + 22 - 10 * G.tempo; order(T, `${S.name} to sector ${weak[1] + 1}`, lanes[weak[1]].x, lanes[weak[1]].y, S.wing); } }
    // Fire missions: the deputy runs the guns; without one they come slowly. High explosive on the densest enemy group
    // someone can actually see, or a smoke screen for a sector that's pinned down.
    if (MOD.artillery && t >= T.nextShell && T.supply >= 30 && !(N && N.truceOn())) {
      const gunner = T.deputy.holder ? T.deputy : T.top, slow = (T.deputy.holder ? 1 : 1.6) / (0.8 + 0.5 * G.tempo);
      // A cautious general waits for a bigger concentration; an aggressive one fires sooner.
      let spot = null, most = 5 - 2 * D.artillery + G.reserve * 1.5;
      for (const S of T.squads) { const c = S.contact; if (!c || t - c.t > 6) continue; if (friendsNear(c.x, c.y, me, 20) > 0) continue; let k = 0; around(c.x, c.y, 10, (q) => { if (q.side !== me && !q.down) k++; }); if (k > most) { most = k; spot = c; } }
      const pinned = T.squads.find((S) => S.alive && S.morale < 55 && S.contact && t - S.contact.t < 6);
      if (spot && N && N.roeBlocks(me, spot.x, spot.y)) spot = null;
      // The guns eat ordnance — shells — and only a held munitions works turns those out. Without it, silence.
      if (spot && T.supply >= 45) {
        if (T.ordnance >= 12) { T.supply -= 45; T.ordnance -= 12; T.nextShell = t + (38 - D.artillery * 12) * slow; order(T, `high explosive on sector ${laneOf(spot.y) + 1}`, spot.x, spot.y, gunner); for (let i = 0; i < 7; i++) shells.push({ side: me, x: spot.x + rng.range(-11, 11), y: spot.y + rng.range(-11, 11), t0: t + i * 0.9, at: t + 3 + i * 0.9 }); }
        else { T.nextShell = t + 25; if (!T.dryGuns) { T.dryGuns = true; say(`${SN[me]} battery holds its fire: out of shells — take the munitions works`, KN[me], 'general'); } }
      }
      else if (pinned && T.ordnance >= 4) { const c = pinned.contact; T.supply -= 30; T.ordnance -= 4; T.nextShell = t + 30 * slow; order(T, `smoke screen for ${pinned.name}`, c.x, c.y, gunner); for (let i = 0; i < 4; i++) shells.push({ side: me, smoke: true, x: c.x + rng.range(-8, 8), y: c.y + rng.range(-8, 8), t0: t + i * 0.6, at: t + 2.5 + i * 0.6 }); }
    }
  };
  const updateFront = () => {
    for (const l of lanes) {
      const xs = [[], []]; for (const u of soldiers) if (!u.down && u.armed && laneOf(u.y) === l.id) xs[u.side].push(u.x);
      l.str = [xs[0].length, xs[1].length];
      const a = xs[0].sort((p, q) => q - p).slice(0, Math.ceil(xs[0].length * 0.3)), b = xs[1].sort((p, q) => p - q).slice(0, Math.ceil(xs[1].length * 0.3)), mean = (v) => v.reduce((p, q) => p + q, 0) / v.length;
      let target = l.x;
      if (a.length && b.length) target = (mean(a) + mean(b)) / 2 + clamp(l.str[0] - l.str[1], -10, 10) * 1.2; else if (a.length) target = l.x + 16; else if (b.length) target = l.x - 16;
      l.x = clamp(l.x + clamp(target - l.x, -14, 14), L * 0.08, L * 0.92);
    }
  };
  // What the supply net reads when a truck is loading. Every input is normalised, so weights stay comparable.
  const logiInputs = (c, T) => {
    const own = trucks.filter((q) => q.side === c.side), avgLane = lanes.reduce((a, l) => a + l.x, 0) / lanes.length;
    let alive = 0, contact = 0, need = 0, ours = 0, theirs = 0;
    for (const S of T.squads) {
      if (!S.alive) continue;
      alive++;
      if (S.contact && t - S.contact.t < 6) contact++;
      let low = 0, men = 0;
      for (const u of S.members) if (!u.down) { men++; const mag = u.w.mag || 1; if (u.ammo + (u.ammoMags === 99 ? 0 : u.ammoMags) * mag <= mag * 0.5) low++; }
      if (men && low / men > 0.4) need++;
    }
    for (const l of lanes) { ours += l.str[c.side]; theirs += l.str[1 - c.side]; }
    const lost = own.filter((q) => q.state === 'dead').length / Math.max(1, own.length);
    return [c.cargo.length / TRUCK_SEATS, own.filter((q) => q.state === 'load').length / Math.max(1, own.length), Math.max(0, Math.min(1, T.supply / 220)), Math.min(1, Math.abs(c.x - avgLane) / Math.max(1, L / 2)), alive ? need / alive : 0, lost, alive ? contact / alive : 0, Math.min(1, Math.abs(ours - theirs) / Math.max(1, ours + theirs))];
  };
  const stepTrucks = () => {
    for (const c of trucks) {
      if (c.state === 'dead') { if (t >= c.deadUntil && teams[c.side].supply >= 25) { teams[c.side].supply -= 25; const [x, y] = depot(c.side); Object.assign(c, { x, y, hp: 240, state: 'load', cargo: [], vx: 0, vy: 0, since: t, logiAt: -9 }); } continue; }
      if (c.state === 'load') {
        // The logistics net is read at most every 1.5s per truck. With an untrained brain both outputs are zero,
        // which reproduces the old hand-written rule exactly: leave when full or after nine seconds, stop 32 m back.
        if (t - (c.logiAt ?? -9) > 1.5) {
          const th = brains[c.side], [push, hold] = th ? logiScores(th, logiInputs(c, teams[c.side])) : [0, 0];
          c.logi = [push, hold]; c.logiAt = t;
          if (th) { const N = teams[c.side].nn; N.truck++; N.truckPush += push; N.truckWait += hold; if (Math.abs(push) + Math.abs(hold) > 0.08) N.truckChanged++; }
        }
        const [push, hold] = c.logi || [0, 0], leaveAt = TRUCK_SEATS - Math.max(0, Math.round(-hold * 8)), wait = 9 + Math.max(0, hold) * 16;
        if (c.cargo.length && (c.cargo.length >= leaveAt || t - c.since > wait)) {
          // Head for the sector that needs men most; stop short of the fighting. A positive push moves the drop-off
          // nearer the front, a negative one keeps the trucks further back.
          const me = c.side, dir = me ? -1 : 1, lane = c.cargo[0].squad.lane !== undefined ? lanes[c.cargo[0].squad.lane] : lanes[2];
          // In the opening phase the trucks stage the men behind the line that is being dug, not on top of it.
          const opening = N && phaseNow() !== 'engage', back = opening ? 48 : 32 - push * 40;
          c.dest = [clamp(lane.x - dir * back, 10, L - 10), lane.y]; c.state = 'drive';
          if ((me ? c.x - c.dest[0] : c.dest[0] - c.x) < 25) { c.dest[0] = c.x + dir * 2; c.state = 'unload'; c.since = t; }
        }
        continue;
      }
      if (c.state === 'unload') {
        if (t - c.since < 1.2) continue;
        for (const [i, u] of c.cargo.entries()) { u.down = false; u.inTruck = null; u.x = clamp(c.x + ((i % 4) - 1.5) * 1.3, 1, L - 1); u.y = clamp(c.y + (i % 2 ? 2.4 : -2.4) + Math.floor(i / 4), 1, W - 1); for (let q = 0; q < 12 && near(u.x, u.y).some((o) => Math.abs(o[0] - u.x) < o[2] + 0.4 && Math.abs(o[1] - u.y) < o[3] + 0.4); q++) u.x = clamp(u.x + (c.side ? 1 : -1) * 1.2, 1, L - 1); u.goal = null; u.vx = u.vy = 0; u.think = rng.next() * 0.3; }
        c.cargo = []; c.state = 'return'; c.dest = depot(c.side); continue;
      }
      const [gx, gy] = c.dest;
      const res = driveStep(c, { gx, gy, route, near, clamp, DT, L, W, tick, t, speed: TRUCK_SPEED * (1 + (c.logi?.[0] || 0) * 0.3), blend: 0.08, margin: 1.5, arriveD: 4, probe: 60 });
      if (res === 'arrived') { if (c.state === 'drive') { c.state = 'unload'; c.since = t; } else { c.state = 'load'; c.cargo = []; c.since = t; c.logiAt = -9; } continue; }
      // Reversing and re-routing both failed: drop the troops here, or come home another way.
      if (res === 'hopeless') { if (c.state === 'drive') { c.state = 'unload'; c.since = t; } else { const [hx, hy] = depot(c.side); c.x = hx; c.y = hy; c.state = 'load'; c.cargo = []; c.vx = c.vy = 0; } continue; }
    }
  };
  const stepShells = () => { for (let i = shells.length - 1; i >= 0; i--) { const h = shells[i]; if (t < h.at) continue; shells.splice(i, 1); if (h.smoke) { smokes.push({ x: h.x, y: h.y, r: 7, until: t + 22 }); finishedSmokes.push([t, h.x, h.y, t + 22, 7]); } else { const pc = cause; cause = h.tid || 0; blast(h.x, h.y, 0.1, h.power ?? 85, h.radius ?? 5, h.side, h.by ?? null); cause = pc; finishedShells.push([h.t0, h.at, h.x, h.y, h.side, h.mortar ? 1 : 0, h.direct ? 2 : h.bomb ? 3 : 0, h.from ? h.from[0] : 0, h.from ? h.from[1] : 0]); } } };
  const stepWounded = () => { for (let i = wounded.length - 1; i >= 0; i--) { const q = wounded[i]; if (t < q.bleedAt) continue; wounded.splice(i, 1); q.wounded = false; q.pose = POSE.DEAD; if (D) D.onCorpse(q); q.respawnAt = t + 10 + rng.next() * 4; teams[q.side].tickets--; teams[q.side].deaths++; } };
  const stepObjectives = () => {
    for (const o of objectives) {
      const n = [0, 0]; around(o.x, o.y, o.r, (u) => { if (!u.down && dist(u.x, u.y, o.x, o.y) < o.r) n[u.side]++; });
      o.count = n; o.friendNear = n; o.threat = [n[1] > 0, n[0] > 0];
      const push = clamp(n[0] - n[1], -8, 8) * 0.005 * DT * 30, before = o.owner;
      o.control = clamp(o.control + push * DT * 8, -1, 1);
      if (o.control >= 1) o.owner = 0; else if (o.control <= -1) o.owner = 1; else if (Math.abs(o.control) < 0.05) o.owner = -1;
      if (o.owner !== before && o.owner >= 0 && t > 3) { if (TR) tr('capture', [o.name, o.owner, before, Math.round(o.x), Math.round(o.y)]); o.flips++; around(o.x, o.y, o.r, (u) => { if (u.side === o.owner && !u.down) u.merit += 2; }); const what = o.kind === 'tower' ? `armoury ${o.name}` : o.ptype === 'munitions' ? `the munitions works at ${o.name}` : o.ptype === 'depot' ? `the army depot at ${o.name}` : o.ptype === 'railhead' ? `the railhead at ${o.name}` : `objective ${o.name}`; say(`${SN[o.owner]} takes ${what}`, KN[o.owner], 'objective', o.x, o.y); }
    }
    if (tick % 30 === 0) for (const T of teams) {
      // The points feed the war machine, each by its own trade: heavy shells out of a munitions works (they cannot be
      // had anywhere else), a drip of military stores out of an army depot, and supply down the line from a railhead.
      let inc = 1.6;
      for (const o of objectives) {
        if (o.owner !== T.side || o.kind !== 'point') continue;
        inc += 1.2;
        if (o.ptype === 'munitions') T.ordnance += 0.55;
        else if (o.ptype === 'depot') { T.ordnance += 0.3; if (T.materiel) T.materiel.ammo += 0.2; else inc += 0.1; }
        else if (o.ptype === 'railhead') inc += 1.4;
      }
      T.supply += inc;
      for (const S of T.squads) S.morale = clamp(S.morale + 0.35, 0, 100);
    }
    // Ticket bleed (the side holding fewer points loses reinforcements every 4 s) is an arena scoring rule; in a war with
    // nations, ground held feeds the will to fight instead (sim/end.js) and reinforcements are only lost with soldiers.
    if (!EN && tick % 120 === 0) { const held = [0, 1].map((s) => objectives.filter((o) => o.kind === 'point' && o.owner === s).length), diff = held[0] - held[1]; if (diff > 0) teams[1].tickets -= diff; else if (diff < 0) teams[0].tickets += diff; }
  };
  // Moving objectives: pairs drift slowly and mirror each other, so neither side gains by it.
  const stepDrift = () => {
    const pts2 = objectives.filter((o) => o.kind === 'point');
    for (let i = 1; i + 1 < pts2.length; i += 2) {
      const o = pts2[i], m = pts2[i + 1];
      if (!o.way || dist(o.x, o.y, o.way[0], o.way[1]) < 2) { for (let k = 0; k < 8; k++) { const x = clamp(o.x + rng.range(-70, 70), L * 0.14, L * 0.46), y = clamp(o.y + rng.range(-70, 70), W * 0.08, W * 0.92); if (!near(x, y).some((c) => c[5] === 'water')) { o.way = [x, y]; break; } } }
      if (!o.way) continue;
      const d = dist(o.x, o.y, o.way[0], o.way[1]) || 1, v = 0.55 * DT; o.x += (o.way[0] - o.x) / d * v; o.y += (o.way[1] - o.y) / d * v; m.x = L - o.x; m.y = W - o.y;
    }
    const c = pts2[0]; c.x = L / 2 + DM.sin(t * 0.012) * 24; c.y = W / 2 + DM.sin(t * 0.017) * 18;
  };
  const stepSmoke = () => { for (let i = smokes.length - 1; i >= 0; i--) if (t >= smokes[i].until) smokes.splice(i, 1); };
  const stepHQ = () => {
    if (tick % 30) return;
    for (const H of hqs) { let n = 0; around(H.x, H.y, 16, (u) => { if (!u.down && u.side !== H.side && u.armed && dist(u.x, u.y, H.x, H.y) < 14) n++; }); if (n) { H.hp -= n * 2.5; if (!H.warned) { H.warned = true; say(`${SN[H.side]} HQ is under attack!`, KN[H.side], 'objective', H.x, H.y); } } }
  };
  const step = () => {
    if (winner !== null) return false;
    if (D) D.pre();
    t = Math.round((t + DT) * 30000) / 30000; tick++; fieldBudget = 2;
    rebuild();
    if (tick % 30 === 0) { updateFields(); clk = clockAt(t, seed, MOD.cycle !== false); if (K) K.sample(); }
    // Flow fields are revalidated lazily, and the epoch turns at most every ten seconds: one blast does not stampede the router.
    if (fieldsDirty && tick % 600 === 0) { fieldEpoch++; fieldsDirty = false; } // every 20 s at most: between turns, local steering handles a fallen wall or a new one
    if (tick === 1) for (const T of teams) { buildChain(T); promote(T); T.deputy && fillBillet(T, T.deputy); for (const b of T.chain) if (b.rank < 10 && !b.holder) fillBillet(T, b); }
    if (tick % 30 === 0) for (const T of teams) if (!T.general && t - T.vacantSince > 6) promote(T);
    if (tick % 150 === 1) { updateFront(); for (const T of teams) { const pc = cause; if (TR) cause = tr('plan', [T.side, T.general ? T.general.id : -1, T.posture, Math.round(T.doctrine.aggression * 100) / 100, T.tickets], T.stratTid || 0); command(T); cause = pc; } } // every five seconds each staff re-plans: the root of the general's own orders
    if (D) D.step();
    if (N) N.step();
    if (EN && winner === null) EN.step();
    if (Z && tick % 10 === 0) Z.step();
    if (tick % 20 === 3) M.step(soldiers, around);
    for (const u of soldiers) { if (u.down) { if (!u.wounded && t >= u.respawnAt && teams[u.side].tickets > 0) spawnAt(u); continue; } stepSoldier(u); }
    // Bodies don't overlap.
    if (tick % 2 === 0) for (const c of occ) for (let a = 0; a < c.length; a++) for (let b = a + 1; b < c.length; b++) { const p = c[a], q = c[b], ddx = p.x - q.x, ddy = p.y - q.y, d2 = ddx * ddx + ddy * ddy, lim = p.side === q.side ? 0.65 : 2.2; if (d2 >= lim * lim) continue; const d = Math.sqrt(d2); if (d > 0.001) { const m = Math.min((lim - d) / d / 2, (p.side === q.side ? 0.06 : 0.12) / d), dx = (p.x - q.x) * m, dy = (p.y - q.y) * m, inWall = (x, y) => near(x, y).some((o) => o[4] > 0 && Math.abs(x - o[0]) < o[2] + 0.3 && Math.abs(y - o[1]) < o[3] + 0.3); if (!inWall(p.x + dx, p.y + dy)) { p.x += dx; p.y += dy; } if (!inWall(q.x - dx, q.y - dy)) { q.x -= dx; q.y -= dy; } } }
    stepBullets(); stepNades(); stepShells(); stepTrucks(); stepWounded(); stepSmoke(); stepBurns(); stepMines(); stepObjectives(); stepChain(); stepHQ(); if (drift) stepDrift();
    const gap = teams[0].tickets - teams[1].tickets, l = Math.abs(gap) < 25 ? lead : gap > 0 ? 0 : 1; // only a real swing counts as a change of lead
     if (l !== lead) { if (lead >= 0) { leadChanges++; say(`${SN[l]} takes the lead`, KN[l], 'battle'); } lead = l; }
    const fallen = hqs.find((H) => H.hp <= 0);
    if (EN && (fallen || teams[0].tickets <= 0 || teams[1].tickets <= 0 || t >= maxT)) EN.militaryEnd(fallen, teams[0].tickets <= 0 ? 0 : teams[1].tickets <= 0 ? 1 : -1, t >= maxT);
    else if (fallen || teams[0].tickets <= 0 || teams[1].tickets <= 0 || t >= maxT) { winner = fallen ? 1 - fallen.side : (N && N.truceOn()) || teams[0].tickets === teams[1].tickets ? -1 : teams[0].tickets > teams[1].tickets ? 0 : 1; say(fallen ? `${SN[fallen.side]} HQ has fallen. ${SN[winner]} wins` : winner < 0 ? 'The battle ends in a draw' : `${SN[winner]} wins the battle`, 'end'); }
    return true;
  };
  // Everything the command panel shows, once a simulated second.
  const snapshot = () => ({
    t: Math.round(t), phase: phaseNow(),
    sides: teams.map((T) => { const actions = new Array(ACTIONS.length).fill(0); let fielded = 0, carried = 0; for (const u of soldiers) { if (u.side !== T.side) continue; if (u.inTruck) carried++; else if (!u.down) { fielded++; actions[u.action]++; } } return { tickets: T.tickets, kills: T.kills, deaths: T.deaths, supply: Math.round(T.supply), ordnance: Math.round(T.ordnance), materiel: T.materiel ? { guns: Math.round(T.materiel.guns), ammo: Math.round(T.materiel.ammo), armor: Math.round(T.materiel.armor) } : null, morale: Math.round(T.squads.reduce((a, S) => a + S.morale, 0) / T.squads.length), posture: T.posture, general: T.general ? T.general.id : -1, method: T.genMethod, since: Math.round(T.genSince), generals: T.generals, orders: T.orders, doctrine: T.doctrine, style: T.genStyle ? { ...T.genStyle } : null, sector: T.sector, dug: T.dug, actions, fielded, carried, nn: { ...T.nn, act: [...T.nn.act], sitSum: [...T.nn.sitSum] } }; }),
    objectives: objectives.map((o) => ({ cas: [...o.cas], count: [...o.count], flips: o.flips, control: Math.round(o.control * 100), owner: o.owner })),
    squads: teams.flatMap((T) => T.squads.map((S) => ({ side: T.side, id: S.id, name: S.name, kind: S.kind, morale: Math.round(S.morale), lane: S.lane ?? 0, role: S.role, cas: S.cas, alive: S.alive, ord: S.order ? [Math.round(S.order.x), Math.round(S.order.y), S.order.hold ? 1 : S.order.flank ? 2 : S.order.assault ? 3 : 0] : null, broken: t < S.brokenUntil, ...M.squadView(S, soldiers) }))),
    lanes: lanes.map((l) => ({ x: Math.round(l.x), str: [...l.str] })),
    trucks: trucks.map((c) => ({ state: c.state, cargo: c.cargo.length, hp: Math.round(c.hp), ids: c.cargo.map((u) => u.id), policy: c.logi ? c.logi.map((v) => Math.round(v * 100) / 100) : null, dest: c.dest ? c.dest.map(Math.round) : null })),
    soldiers: soldiers.flatMap((u) => [Math.max(0, Math.round(u.hp)), u.kills, u.ammo, u.ammoMags === 99 ? 0 : u.ammoMags, u.revives, Math.round(u.merit), u.deathsN, Math.round(u.squad.morale), u.rank, u.wars || 0, (u.careerKills || 0) + u.kills, (u.sense || [0, 0, 0, 0, 0]).reduce((a, v, i) => a + (v << i), 0), Math.round((u.heat || 0) * 100), Math.round((u.recoil || 0) * 40)]),
    recall: teams.map((T) => T.recall ? { v: T.recall.v, wars: T.recall.wars, here: T.recall.here } : null), standing: cover.length,
    burns: burns.length, mines: mines.map((m) => [Math.round(m.x), Math.round(m.y), m.side]),
    chain: teams.map((T) => (T.chain || []).filter((b) => b.rank >= 3).map((b) => [b.rank, b.title, b.holder ? b.holder.id : -1, b.parent ? T.chain.indexOf(b.parent) : -1])),
    hq: hqs.map((H) => Math.max(0, Math.round(H.hp))), clock: { label: clk.label, light: Math.round(clk.light * 100), day: clk.day, phase: Math.round(clk.phase * 100) / 100, phaseName: clk.phaseName, weather: weatherAt(t, seed, theme === 'mountains').kind }, depth: D ? D.snap() : null, nation: N ? N.snap() : null, end: EN ? EN.snap() : null, outcome, minds: Object.fromEntries((D ? D.featuredIds() : []).map((id) => [id, M.view(soldiers[id])])),
  });
  // What this battle passes on: the roster for the next war, and what each side's doctrine was when it ended.
  // A roster entry keeps the same soldier from war to war, including what they learned and the temperament
  // they would bring to command. Index by squad and slot, not global id, so it stays stable.
  const veterans = () => teams.map((T) => soldiers.filter((u) => u.side === T.side).map((u) => {
    const prev = campaign?.roster?.[T.side]?.[u.squad.id * squadSize + u.slot];
    const won = T.tickets > teams[1 - T.side].tickets;
    const gained = Math.min(1.2, u.kills * 0.08 + u.revives * 0.05) + (won ? 0.2 : 0) + (u.rank >= 3 ? 0.1 : 0);
    return { name: u.name, rank: Math.min(u.rank, 8), merit: Math.round(u.merit), wars: (u.wars || 0) + 1, kills: (u.careerKills || 0) + u.kills, xp: Math.min(9, (prev?.xp || 0) + gained), mind: M.save(u, (u.wars || 0) + 1), style: T.general === u || (!T.general && T.lastGeneral === u) ? { ...T.genStyle } : (prev?.style || null) };
  }));
  const lesson = () => ({ theme, seed, mapSeed: mapSeed ?? seed, L, W, winner, secs: Math.round(t), doctrine: teams.map((T) => { const D = T.doctrine; return [D.aggression, (D.flank - 0.15) / 0.3, D.artillery, (D.reserve - 0.1) / 0.2].map((q) => Math.round(q * 100) / 100); }), colony: D ? D.colonyBias() : null, general: teams.map((T) => (T.general ? [T.general.name, T.genMethod, T.genStyle?.title || 'Balanced'] : null)), tickets: teams.map((T) => T.tickets), kills: teams.map((T) => T.kills) });
  // ---- The depth layer: economy, construction, reactions, a living battlefield, and the decision interface.
  const piecesIn = (x0, y0, x1, y1) => { const out = [], seen = new Set(); for (let cy = Math.max(0, Math.floor(y0 / CS)); cy <= Math.min(CH - 1, Math.floor(y1 / CS)); cy++) for (let cx = Math.max(0, Math.floor(x0 / CS)); cx <= Math.min(CW - 1, Math.floor(x1 / CS)); cx++) for (const o of buckets[cx + cy * CW]) { if (seen.has(o)) continue; seen.add(o); if (o[0] + o[2] >= x0 && o[0] - o[2] <= x1 && o[1] + o[3] >= y0 && o[1] - o[3] <= y1) out.push(o); } return out; };
  const endWar = (w, why, oc = null) => { if (winner === null) { winner = w; if (oc) outcome = oc; say(w < 0 ? `${why}. The war ends` : `${why}. ${SN[w]} wins the war`, 'end'); } };
  let outcome = null; // how the war ended and what it settled (sim/end.js)
  const dctx = ({ L, W, WATER, seed, makeRng, soldiers, teams, trucks, objectives, hqs, cover, lanes, LANES, laneW, laneOf, mines, burns, nades, shells, wounded, hAt, near, around, lineClear, inCover, say, ignite, launch, linkPiece, dress, hitPiece, markSolid, solid, solidT, BUFFER, TRUCK_BUF, WEAPONS, POSE, A, ACTIONS, RANK_SHORT, fieldMaps, cellOf, finishedMines, finishedBurns, piecesIn, overlay, SN, KN, DT, squadSize, candidates, revive, damage, brains, campaign, unlink, friendsNear, clock: () => clk, weather: () => weatherAt(t, seed, theme === 'mountains').wet, route, fire, blast, order: (T, text, x, y) => order(T, text, x, y), t: () => t, tick: () => tick, dirtyFields: () => { fieldsDirty = true; }, setChopper: (u) => { chopper = u; }, endWar, recent: (side, n) => notable.slice(-n), weatherKind: () => weatherAt(t, seed, theme === 'mountains').kind, truce: () => !!(N && N.truceOn()), phase: phaseNow, equip: (u) => equip(u), trace: (k, d, p) => tr(k, d, p), setCause: (id) => { const pc = cause; cause = id || 0; return pc; }, cause: () => cause, orderSquad: (side, idx, order, role, prio = 0) => { const S = teams[side]?.squads[idx]; if (!S || !S.members.some((u) => !u.down)) return false; if (!issue(S, order, role, prio)) return false; S.presUntil = t + 45 + prio * 35; return true; } });
  if (MOD.depth) D = installDepth(dctx);
  if (MOD.depth && MOD.nation) { if (MOD.command !== false) K = installCommand(dctx); Z = installToll({ ...dctx, nation: () => N, minds: M }); N = installNation({ ...dctx, blockedBy, bullets, laneOf, command: () => K, toll: () => Z, end: () => EN, maxT }, D, dctx); if (MOD.ending !== false) EN = installEnd({ ...dctx, nation: () => N, toll: () => Z, endWar: (w, why, oc) => endWar(w, why, oc) }); }
  if (N) { for (let i = biomes.length - 1; i >= 0; i--) if (biomes[i][0] === 'city') biomes.splice(i, 1); buildings.length = 0; }
  say(campaign ? `War ${campaign.war + 1} begins on ${theme} ground` : 'The battle begins');
  return {
    L, W, theme, MOD, minds: M, get nation() { return N; }, fieldStats, overlay, biome, biomeW: MW, BIOME_NAMES, biomeAt, flow: flowField, get depth() { return D; }, heights: Array.from(heights), HS, HW, hAt, moist: Array.from(moist), moistW: MW, rivers, waterLevel: WATER, crossings, buildings, route, veterans, lesson, breakOf: () => breaks, biomes, cover, works, objectives, soldiers, teams, hqs, trucks, lanes, step, say, snapshot, promote, drift,
    get t() { return t; }, get tick() { return tick; }, get winner() { return winner; }, get leadChanges() { return leadChanges; },
    get outcome() { return outcome; }, get end() { return EN; }, get toll() { return Z; },
    setCause(id) { const pc = cause; cause = id || 0; return pc; }, trace: (kind, data, parent) => tr(kind, data, parent),
    takeShots() { const a = finishedShots.splice(0), b = finishedNades.splice(0), c = log.splice(0), d = finishedShells.splice(0), e = finishedSmokes.splice(0), f = finishedWorks.splice(0), g = deaths.splice(0), h = finishedBurns.splice(0), i = finishedMines.splice(0), j = breaks.splice(0); return { breaks: j, shots: a, nades: b, log: c, shells: d, smokes: e, works: f, deaths: g, burns: h, minesLaid: i, events: (D ? D.takeEvents() : []).concat(N ? N.takeEvents() : []), throws: finishedThrows.splice(0) }; },
  };
}
