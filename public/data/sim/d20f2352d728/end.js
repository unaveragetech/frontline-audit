// How wars end. Real wars rarely end on a clock or with the last soldier: they end when one side decides, or is forced to
// accept, that going on costs more than stopping. This module gives each nation a will to fight and lets it break at
// every level, from a squad laying down its arms to a nation capitulating, and it ends the war with an outcome that says
// what was settled.
//
//   Will to fight (0-100, per nation, every second): reserves left, losses against the enemy's lately, ground and towns
//   held, the people's approval, war-weariness, supply, morale, and the threat to the capital. It moves slowly, so one bad
//   minute is not a collapse, and every change is recorded with what drove it. Both Presidents see their own.
//
//   The ladder of surrender, as will falls:
//     squad      cut off, bled and frightened, with enemies close: the officer gives up and the squad becomes prisoners
//     sector     when most squads in a sector are broken, the front there collapses and the rest fall back in a rout
//     army       below 25 the army will not attack: offensive postures are refused, desertion triples, squads mutiny
//     government a President who leads a broken nation and will not end the war (or whose people have turned on them) is
//                removed, and a new President takes office with their own life and convictions
//     nation     a President may capitulate (unconditional surrender: the war ends) or sue for peace with terms; a nation
//                whose will stays broken with nobody to sign collapses
//
//   Endings (b.outcome): capitulation, negotiated peace (a treaty: the articles agreed, the terms enacted, prisoners
//   returned, and who came out ahead), collapse, military defeat (headquarters destroyed, capital held, or no soldiers
//   left), mutual exhaustion, or unresolved (the campaign season ended with the line frozen; nobody is declared winner).
//
//   Prisoners are kept as people: squads that surrender add to the captor's prisoners, an accord with a prisoner exchange
//   swaps them back into the ranks, and a treaty returns them all.
import { DM } from './dmath.js';

export function installEnd(c) {
  const { teams, soldiers, objectives, lanes, laneOf, around, say, KN, SN } = c, clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rng = c.makeRng(`${c.seed}:end`), N = () => c.nation?.(), Z = () => c.toll?.(), tr = (k, d, p) => (c.trace ? c.trace(k, d, p) : 0);
  const start = teams.map((T) => ({ tickets: T.tickets, squads: T.squads.length, towns: 0, points: 0 }));
  const W = [0, 1].map(() => ({ will: 82, target: 82, parts: {}, band: 'resolute', bandTid: 0, lowSince: null, brokenSince: null, govFalls: 0, govAt: -999, refuseSaid: -99, history: [] }));
  const BANDS = [[60, 'resolute'], [40, 'strained'], [25, 'faltering'], [12, 'breaking'], [0, 'broken']], bandOf = (v) => BANDS.find(([lo]) => v >= lo)[1];
  const recentDeaths = [[], []]; let outcome = null, lastRules = null, collapseCool = new Map(), lastExchange = -999;
  const init = () => { const n = N(); if (!n) return; for (const s of [0, 1]) { start[s].towns = n.by(s).length; start[s].points = objectives.filter((o) => o.kind === 'point' && o.owner === s).length || 1; } };
  init();
  const onDeath = (u) => { recentDeaths[u.side].push(c.t()); };
  // ---- Will to fight.
  const measure = (side) => {
    const T = teams[side], E = teams[1 - side], n = N(), z = Z(), t = c.t(), Pn = n?.P[side];
    for (const s of [0, 1]) while (recentDeaths[s].length && t - recentDeaths[s][0] > 120) recentDeaths[s].shift();
    const mine = recentDeaths[side].length, theirs = recentDeaths[1 - side].length;
    const reserve = clamp(T.tickets / Math.max(1, start[side].tickets), 0, 1.2);
    const momentum = mine + theirs < 3 ? 0.5 : theirs / (mine + theirs); // who has been bleeding lately
    const towns = n ? n.by(side).filter((s) => !s.lost).length / Math.max(1, start[side].towns) : 1;
    const points = objectives.filter((o) => o.kind === 'point' && o.owner === side).length / Math.max(1, objectives.filter((o) => o.kind === 'point').length);
    const approval = Pn ? Pn.approval : 0.6, weary = z ? (z.stats[side].weariness || 0) / 100 : 0, supply = clamp(T.supply / 200, 0, 1);
    const morale = T.squads.reduce((a, q) => a + q.morale, 0) / Math.max(1, T.squads.length) / 100;
    const cap = n?.by(side).find((s) => s.kind === 'capital'); let capThreat = 0; if (cap) { let foes = 0; around(cap.x, cap.y, cap.R + 25, (u) => { if (!u.down && u.side !== side) foes++; }); capThreat = clamp(foes / 12, 0, 1) + (cap.lost ? 1 : 0); }
    const crimesAgainst = z ? z.stats[1 - side].crimesKnown || 0 : 0; // atrocities against your people harden you
    const fielded = Math.max(1, soldiers.filter((u) => u.side === side).length), bled = Math.min(1.5, T.deaths / (fielded * 1.5));
    const parts = { losses: -20 * bled, reserves: 18 * Math.min(1, reserve), morale: 14 * morale, approval: 14 * approval, ground: 10 * towns + 8 * points, momentum: 12 * momentum, supply: 6 * supply, weariness: -16 * weary, capital: -18 * Math.min(1, capThreat), outrage: Math.min(6, crimesAgainst * 2) };
    const scale = 0.3 + 0.7 * Math.sqrt(Math.min(1, reserve)); // a nation running out of soldiers loses heart before the last one falls
    return { target: clamp((Object.values(parts).reduce((a, v) => a + v, 0) + 20) * scale, 0, 100), parts: { ...parts, scale: Math.round(scale * 100) / 100 } };
  };
  let prevParts = [null, null];
  const stepWill = () => {
    const t = c.t();
    for (const side of [0, 1]) {
      const w = W[side], m = measure(side); w.target = m.target; w.parts = m.parts; w.will = clamp(w.will + (m.target - w.will) * 0.03, 0, 100); // moves slowly: a bad minute is not a collapse
      const band = bandOf(w.will);
      if (band !== w.band) { // a change of band is an event, traced with what drove it
        const drivers = Object.entries(m.parts).map(([k, v]) => [k, Math.round((v - (prevParts[side]?.[k] ?? v)) * 10) / 10]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
        w.bandTid = tr('will', [side, Math.round(w.will), band, w.band, Object.fromEntries(Object.entries(m.parts).map(([k, v]) => [k, Math.round(v * 10) / 10])), drivers], 0);
        say(`${SN[side]}'s will to fight is ${band}${band === 'broken' ? ': the nation can fight no longer' : ''} (${Math.round(w.will)}/100)`, KN[side], 'war', null, null);
        w.band = band; prevParts[side] = m.parts;
      }
      if (t % 10 < 1) w.history.push([Math.round(t), Math.round(w.will)]);
      w.lowSince = w.will < 15 ? (w.lowSince ?? t) : null; w.brokenSince = w.will < 6 ? (w.brokenSince ?? t) : null;
    }
  };
  // ---- The ladder of surrender.
  const stepSquads = () => {
    const t = c.t(), z = Z(); if (!z?.surrenderGroup) return;
    for (const T of teams) for (const S of T.squads) {
      if (S.surrenderedAt && t - S.surrenderedAt < 120) continue;
      const alive = S.members.filter((u) => !u.down && !u.inTruck); if (!alive.length || alive.length > 4 || S.morale > 32) continue;
      const cx = alive.reduce((a, u) => a + u.x, 0) / alive.length, cy = alive.reduce((a, u) => a + u.y, 0) / alive.length;
      let friends = 0, foes = 0, captor = null, cd = 1e9; around(cx, cy, 30, (q) => { if (q.down) return; if (q.side === T.side) { if (q.squad !== S) friends++; } else { const d = DM.hypot(q.x - cx, q.y - cy); if (d < 22) { foes++; if (d < cd) { cd = d; captor = q; } } } });
      const short = alive.filter((u) => u.ammo <= 1 && u.ammoMags <= 0).length + alive.filter((u) => u.hp < 50).length;
      const will = W[T.side].will, odds = foes / alive.length;
      if (captor && friends === 0 && odds >= 1.5 && (short > 0 || will < 40 || odds >= 3) && (rng.next() < 0.08 + (will < 25 ? 0.12 : 0))) {
        S.surrenderedAt = t; const tid = tr('squad_surrender', [T.side, S.id, alive.length, captor.squad.side, captor.squad.id, Math.round(cx), Math.round(cy)], W[T.side].bandTid || 0);
        const pc = c.setCause ? c.setCause(tid) : 0; z.surrenderGroup(alive, captor); if (c.setCause) c.setCause(pc);
        say(`${SN[T.side]} ${S.name} is cut off and lays down its arms: ${alive.length} taken prisoner by ${SN[captor.side]} ${captor.squad.name}`, KN[T.side], 'war', cx, cy);
      }
    }
  };
  const stepSectors = () => {
    const t = c.t(); if (!lanes) return;
    for (const T of teams) { const by = new Map(); for (const S of T.squads) { const l = S.lane ?? 0, a = by.get(l) || []; a.push(S); by.set(l, a); }
      for (const [l, list] of by) { const live = list.filter((S) => S.members.some((u) => !u.down)); if (live.length < 2) continue; const broken = live.filter((S) => t < S.brokenUntil || S.morale < 22).length; const key = `${T.side}:${l}`;
        if (broken / live.length >= 0.6 && t - (collapseCool.get(key) ?? -999) > 120) { collapseCool.set(key, t); const tid = tr('collapse', [T.side, l, broken, live.length], W[T.side].bandTid || 0); const pc = c.setCause ? c.setCause(tid) : 0;
          for (const S of live) { S.brokenUntil = Math.max(S.brokenUntil, t + 30); S.morale = clamp(S.morale - 6, 0, 100); } W[T.side].will = clamp(W[T.side].will - 3, 0, 100);
          say(`The ${SN[T.side]} front in sector ${l + 1} collapses: ${broken} of ${live.length} squads have broken and the rest fall back in a rout`, KN[T.side], 'war'); if (c.setCause) c.setCause(pc); } } }
  };
  const stepArmy = () => {
    const t = c.t();
    for (const T of teams) { const w = W[T.side];
      if (w.will < 25 && ['assault', 'advance', 'counterattack'].includes(T.posture)) { const was = T.posture; T.posture = 'hold'; if (t - w.refuseSaid > 60) { w.refuseSaid = t; tr('refuse_attack', [T.side, was, Math.round(w.will)], w.bandTid || 0); say(`The ${SN[T.side]} army will not ${was === 'assault' ? 'assault' : 'advance'}: the soldiers have lost the will to attack`, KN[T.side], 'war'); } }
      if (w.will < 25 && rng.next() < 0.02) { const cands = T.squads.filter((S) => S.morale < 40 && t >= S.brokenUntil && S.members.some((u) => !u.down)); const S = cands[Math.floor(rng.next() * cands.length)]; if (S) { S.brokenUntil = t + 50; S.mutinyAt = t; tr('mutiny', [T.side, S.id, Math.round(S.morale)], w.bandTid || 0); say(`${SN[T.side]} ${S.name} refuses its orders and will not go back to the line`, KN[T.side], 'war'); } }
    }
  };
  // ---- Governments. A President whose people have turned on them, or who leads a broken nation and will not end it, falls.
  const stepGovernment = () => {
    const n = N(), t = c.t(); if (!n?.replacePresident) return;
    for (const side of [0, 1]) { const w = W[side], Pn = n.P[side]; if (w.govFalls >= 2 || t - w.govAt < 240) continue;
      const lowApproval = Pn.approval < 0.12, stubborn = w.lowSince !== null && t - w.lowSince > 150 && !n.letters.some((l) => l.from === side && ['peace', 'capitulate', 'ceasefire'].includes(l.intent) && l.t > w.lowSince);
      if (lowApproval || stubborn) { const why = lowApproval ? `public approval fell to ${Math.round(Pn.approval * 100)}%` : `the nation's will was broken and ${Pn.name} would not end the war`; const old = Pn.name;
        const tid = tr('government_falls', [side, old, why], w.bandTid || 0); const pc = c.setCause ? c.setCause(tid) : 0; n.replacePresident(side, why); if (c.setCause) c.setCause(pc);
        w.govFalls++; w.govAt = t; w.lowSince = w.lowSince === null ? null : t; say(`The ${SN[side]} government falls: ${why}. ${n.P[side].name} takes office`, KN[side], 'war'); }
    }
  };
  // ---- Prisoners: an accord with a prisoner exchange swaps them back into the ranks.
  const stepPrisoners = () => {
    const n = N(), z = Z(), t = c.t(); if (!n || !z?.exchange) return; const rules = n.truceOn() ? n.accordRules() : null;
    if (rules && rules !== lastRules && rules.includes('prisoner_exchange') && t - lastExchange > 200) { lastExchange = t; const k = z.exchange(); if (k[0] + k[1] > 0) { tr('prisoner_exchange', [k[0], k[1]], 0); say(`Prisoners are exchanged under the accord: ${k[1]} come home to ${SN[0]}, ${k[0]} to ${SN[1]}`, 'end', 'war'); } }
    lastRules = rules;
  };
  // ---- Endings.
  const settle = () => { // who came out ahead in a negotiated peace: ground, towns and terms against where they started
    const n = N(); const score = [0, 1].map((s) => { const towns = n ? n.by(s).length - start[s].towns : 0, pts = objectives.filter((o) => o.kind === 'point' && o.owner === s).length - start[s].points; return towns * 2 + pts + (W[s].will - W[1 - s].will) / 25; });
    return Math.abs(score[0] - score[1]) < 1.5 ? -1 : score[0] > score[1] ? 0 : 1;
  };
  const finish = (kind, winner, why, parent, extra = {}) => {
    if (outcome) return; const n = N(), z = Z();
    outcome = { kind, winner, why, t: Math.round(c.t()), will: W.map((w) => Math.round(w.will)), prisoners: z ? z.stats.map((s) => s.prisonersHeld) : [0, 0], ...extra };
    outcome.tid = tr('war_end', [kind, winner, why], parent || 0); c.endWar(winner, why, outcome);
  };
  const onLetter = (L2) => { // called by the nation when a letter is delivered
    if (L2.intent === 'capitulate') { finish('capitulation', 1 - L2.from, `${N()?.P[L2.from].name || SN[L2.from]} capitulates: unconditional surrender`, L2.tid || 0, { terms: ['unconditional surrender', 'all prisoners released'] }); }
  };
  // A treaty must be ratified. A nation that is still resolute and has barely paid for the war will not accept a peace
  // that gives it nothing: its legislature refuses, and the accord stands only as a ceasefire. Returns why, or null.
  const ratification = () => { const t = c.t(), dead = teams.reduce((a, T) => a + T.deaths, 0), fielded = soldiers.length;
    if (t >= 480 || Math.min(W[0].will, W[1].will) < 55 || dead / fielded > 0.45) return null;
    return `the legislatures refuse to ratify: ${Math.round(t / 60)} minutes into the war, with ${dead} dead and both nations still resolute, neither people will accept a peace that settles nothing`; };
  const onArmistice = (rules, tid) => { // the Presidents have signed a peace: if it is ratified, the treaty takes effect
    const refused = ratification(); if (refused) { tr('ratification_refused', [refused], tid || 0); say(`The peace is signed but not ratified: ${refused}. It stands as a ceasefire`, 'end', 'war'); return refused; }
    const z = Z(); if (z?.exchange) z.exchange(true); const n = N(), enacted = (n?.letters || []).filter((l) => l.enacted).map((l) => l.enacted.text);
    const w = settle(); finish('negotiated_peace', w, `a treaty is signed and ratified${w >= 0 ? `; ${SN[w]} comes out ahead` : ' on equal terms'}`, tid || 0, { terms: [...(rules || []), ...enacted] }); return null;
  };
  const step = () => {
    if (outcome) return; const tk = c.tick();
    if (tk % 30 === 0) { stepWill(); stepArmy(); stepPrisoners(); }
    if (tk % 30 === 15) stepSquads();
    if (tk % 90 === 45) stepSectors();
    if (tk % 150 === 75) stepGovernment();
    for (const side of [0, 1]) if (W[side].brokenSince !== null && c.t() - W[side].brokenSince > 90) finish('collapse', 1 - side, `${SN[side]} collapses: the army melts away and no one is left to sign a surrender`, W[side].bandTid);
  };
  // The war has ended some other way (battle.js): classify it.
  const militaryEnd = (fallen, outOfSoldiers, seasonOver) => {
    if (outcome) return outcome;
    if (fallen) finish('military_defeat', 1 - fallen.side, `${SN[fallen.side]} headquarters falls`, 0);
    else if (outOfSoldiers >= 0) finish('military_defeat', 1 - outOfSoldiers, `${SN[outOfSoldiers]} has no soldiers left to field`, 0);
    else if (seasonOver) { const a = W[0].will, b = W[1].will; if (a < 30 && b < 30) finish('exhaustion', -1, 'both nations are exhausted; the fighting dies away without a peace', 0); else finish('unresolved', -1, 'the campaign season ends with the line frozen; nothing has been settled', 0, { line: lanes.map((l) => Math.round(l.x)) }); }
    return outcome;
  };
  const factsFor = (side) => { const w = W[side], e = W[1 - side]; return { will: Math.round(w.will), band: w.band, trend: Math.round(w.target - w.will), drivers: Object.entries(w.parts).sort((a, b) => a[1] - b[1]).slice(0, 2).map(([k]) => k), enemyGuess: e.will > 60 ? 'determined' : e.will > 35 ? 'tiring' : 'wavering', govFalls: w.govFalls }; };
  return { step, onDeath, onLetter, onArmistice, militaryEnd, factsFor, get outcome() { return outcome; }, will: () => W.map((w) => Math.round(w.will * 10) / 10), snap: () => W.map((w) => ({ will: Math.round(w.will), band: w.band, parts: Object.fromEntries(Object.entries(w.parts).map(([k, v]) => [k, Math.round(v * 10) / 10])), govFalls: w.govFalls })), history: () => W.map((w) => w.history) };
}
