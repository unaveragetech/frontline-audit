import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// The toll of war on the people fighting it, beyond the dead:
//   * combat stress: seeing friends die, being shelled and killing add up (u.trauma); past a soldier's breaking point (higher with
//     composure) they break down and are led to the rear, and the worst cases never come back;
//   * desertion: in a bled-out, demoralised squad some slip away, mostly at night or in fog;
//   * surrender: a hurt or frightened soldier cut off from friends, with enemies close, may give up. What happens to the
//     prisoner depends on the captors: most are marched to the rear and fed (it costs supply), but hatred, a bled squad and the
//     other side's earlier crimes make it likelier that prisoners are killed. Every killing is a war crime on the record: it hardens
//     the victims' side (they stop surrendering for a while, and their President's hostility rises) and, if it gets out, costs the
//     killers' President approval;
//   * looting: hungry or demoralised soldiers in a town take what they can; it feeds them but the town's people suffer and
//     resent it, whichever side owns it.
// Everything is counted per side (snap) for the viewer, the analysis and the Presidents' briefings.
export function installToll(c) {
  const { soldiers, teams, around, say, KN, SN } = c, rng = c.makeRng(`${c.seed}:toll`), clamp = (v, a, b) => (v < a ? a : v > b ? b : v), dist = (ax, ay, bx, by) => DM.hypot(ax - bx, ay - by);
  const S = [0, 1].map(() => ({ breakdowns: 0, evacuatedForGood: 0, deserted: 0, surrendered: 0, prisonersHeld: 0, prisonersKilled: 0, crimesKnown: 0, looted: 0, weariness: 0 }));
  const resolveUntil = [0, 0], lastSay = new Map();
  const tr = (k, d) => (c.trace ? c.trace(k, d) : 0), willOf = (side) => c.end?.()?.factsFor(side)?.will ?? 80;
  const speak = (key, text, side, x, y, gap = 25) => { const t = c.t(); if (t - (lastSay.get(key) ?? -99) < gap) return; lastSay.set(key, t); say(text, KN[side], 'toll', x, y); };
  // Takes a soldier off the field. `forGood` costs the side a reinforcement; otherwise they return after `secs`.
  const withdraw = (u, secs, forGood) => {
    u.down = true; u.wounded = false; u.pose = 0; u.goal = null; u.aimAt = null; u.job = null; u.manning = null; u.carry = null; u.trauma = 0;
    if (u.billet) { u.billet.holder = null; u.billet = null; }
    u.respawnAt = forGood ? Infinity : c.t() + secs; if (forGood) { teams[u.side].tickets--; u.squad.cas++; }
  };
  const nation = () => c.nation?.();
  const step = () => {
    const t = c.t(), clk = c.clock?.(), dark = (clk?.light ?? 1) < 0.25 || c.weatherKind?.() === 'fog';
    for (const u of soldiers) {
      if (u.down || u.inTruck || u === teams[u.side].general) continue; /* the general is spared: the army's memory rides on them */ const T = teams[u.side], sq = u.squad, calm = u.suppressed < 0.2 && !sq.contact;
      u.trauma = Math.max(0, u.trauma - (calm ? 0.35 : 0.05));
      // Breakdown.
      const limit = 85 + u.composure * 0.6 + (c.minds ? c.minds.breakLimit(u) : 0);
      if (u.trauma > limit && rng.next() < 0.012) { const worst = u.trauma > limit * 1.5 && rng.next() < 0.4; S[u.side].breakdowns++; if (worst) S[u.side].evacuatedForGood++; tr('breakdown', [u.id, u.side, worst ? 1 : 0]); sq.morale = clamp(sq.morale - 2, 0, 100); speak(`bd${u.side}`, `${u.name || 'A soldier'} of ${sq.name} breaks down under the strain${worst ? ' and is sent home' : ' and is led to the rear'}`, u.side, u.x, u.y); withdraw(u, 120 + rng.next() * 180, worst); continue; }
      // Desertion.
      const bled = sq.cas / Math.max(1, sq.members.length * 2);
      if (sq.morale < 80 && bled > 0.3 && rng.next() < (dark ? 0.0012 : 0.00025) * (1 - sq.morale / 100) * (1 + bled) * (willOf(u.side) < 25 ? 3 : 1)) { S[u.side].deserted++; tr('desertion', [u.id, u.side]); /* a broken nation's soldiers desert three times as often */ sq.morale = clamp(sq.morale - 3, 0, 100); speak(`de${u.side}`, `${SN[u.side]} soldiers are slipping away from ${sq.name}${dark ? ' under cover of darkness' : ''}`, u.side, u.x, u.y, 40); withdraw(u, 0, true); continue; }
      // Surrender.
      if (t > resolveUntil[u.side] && (u.hp < 50 || u.fear > 0.4) && sq.morale < 85 && rng.next() < 0.05 * (1 - (c.minds ? c.minds.steady(u) : 0) * 2)) {
        let foes = 0, friends = 0, captor = null; around(u.x, u.y, 25, (q) => { if (q.down || q === u) return; const d = dist(q.x, q.y, u.x, u.y); if (q.side === u.side) friends++; else if (d < 15) { foes++; if (!captor || d < dist(captor.x, captor.y, u.x, u.y)) captor = q; } });
        if (foes >= 2 && friends <= 1 && foes > friends + 1 && captor) surrender(u, captor);
      }
    }
    // Looting: soldiers inside a town, more so when supplies or spirits are low.
    const N = nation(); if (N?.settlements) for (const st of N.settlements) { if (st.pop < 5) continue; around(st.x, st.y, st.R, (u) => { if (u.down || u.inTruck) return; const T = teams[u.side], hungry = T.supply < 60, low = u.squad.morale < 55; if (!hungry && !low) return; const p = (hungry ? 0.003 : 0.0008) * (low ? 2 : 1) * (st.side === u.side ? 0.4 : 1); if (rng.next() >= p) return; // well-fed, steady troops leave towns alone; their own people least of all
      S[u.side].looted++; T.supply += 3; st.unrest = clamp((st.unrest || 0) + (st.side === u.side ? 0.03 : 0.06), 0, 1); st.morale = clamp((st.morale ?? 0.8) - 0.02, 0, 1); const Pn = N.P?.[u.side], Pv = N.P?.[st.side]; if (st.side === u.side && Pn) Pn.approval = clamp(Pn.approval - 0.004, 0, 1); else if (Pv) Pv.hostility = clamp((Pv.hostility || 0) + 0.01, 0, 1);
      speak(`lo${u.side}${st.id}`, `${SN[u.side]} soldiers loot ${st.name}${st.side === u.side ? ', their own people' : ''}`, u.side, st.x, st.y, 60); }); }
    // Prisoners must be fed.
    if (Math.round(t) % 30 === 0) for (const s of [0, 1]) teams[s].supply = Math.max(0, teams[s].supply - S[s].prisonersHeld * 0.3);
    // War-weariness: the dead, the broken and the crimes, against how many have fought.
    for (const s of [0, 1]) { const T = teams[s], x = S[s]; x.weariness = Math.round(clamp((T.deaths + x.breakdowns * 2 + x.deserted * 2 + x.crimesKnown * 8) / Math.max(200, soldiers.length * 4), 0, 1) * 100); }
  };
  const surrender = (u, captor) => {
    const side = captor.side, N = nation(), host = N?.P?.[side]?.hostility ?? 0.2, sq = captor.squad, other = S[u.side];
    S[u.side].surrendered++; tr('surrender', [u.id, u.side, captor.id]); speak(`su${u.side}`, `${u.name || 'A soldier'} of ${u.squad.name} throws down their rifle and surrenders to ${sq.name}`, u.side, u.x, u.y, 15);
    withdraw(u, 0, true); u.squad.morale = clamp(u.squad.morale - 2, 0, 100);
    const pKill = clamp(0.02 + host * 0.22 + (sq.morale < 40 ? 0.08 : 0) + (sq.cas > sq.members.length ? 0.08 : 0) + Math.min(0.2, other.prisonersKilled * 0.02) - (c.minds ? c.minds.mercy(captor) * 0.12 : 0), 0, 0.6); // a merciful captor rarely, a merciless one readily
    if (rng.next() < pKill) {
      S[side].prisonersKilled++; const known = rng.next() < 0.55; if (known) S[side].crimesKnown++; tr('prisoner_killed', [u.id, captor.id, known ? 1 : 0]);
      speak(`cr${side}`, `A prisoner taken by ${sq.name} is killed${known ? '. Word gets out' : ''}`, side, captor.x, captor.y, 10);
      resolveUntil[u.side] = c.t() + 150; for (const q of teams[u.side].squads) q.morale = clamp(q.morale + 3, 0, 100); // the victims' side stops surrendering and fights harder
      const Pv = N?.P?.[u.side], Pk = N?.P?.[side]; if (Pv) Pv.hostility = clamp((Pv.hostility || 0) + 0.08, 0, 1); if (known && Pk) Pk.approval = clamp(Pk.approval - 0.02, 0, 1);
    } else S[side].prisonersHeld++;
  };
  // Stress, fed by the battle as things happen: a death near you, and every blast you are close to.
  const onDeath = (v, by) => { const x = v.x, y = v.y; around(x, y, 14, (u) => { if (u.down || u === v) return; u.trauma += u.side === v.side ? 3 + (dist(u.x, u.y, x, y) < 5 ? 3 : 0) : u === by ? 2 : 0.3; }); };
  const onBlast = (x, y, power) => { const r = power > 150 ? 22 : 14, k = power > 150 ? 5 : 2.2; around(x, y, r, (u) => { if (!u.down) u.trauma += k; }); };
  const factsFor = (side) => { const m = S[side], f = S[1 - side]; return { yours: { ...m }, theirs: { breakdowns: f.breakdowns, deserted: f.deserted, surrendered: f.surrendered, prisonersHeld: f.prisonersHeld, crimesKnown: f.crimesKnown, looted: f.looted } }; };
  // A whole squad lays down its arms (sim/end.js): one decision by the captors for the group, as with one prisoner.
  const surrenderGroup = (us, captor) => { for (const u of us) if (!u.down) surrender(u, captor); };
  // Prisoners go home: under an accord's exchange article both sides swap what they hold (as many as the smaller count), or
  // under a treaty all are returned. Each returning prisoner is a soldier back in the ranks (a ticket).
  const exchange = (all = false) => { const k = all ? [S[0].prisonersHeld, S[1].prisonersHeld] : (() => { const m = Math.min(S[0].prisonersHeld, S[1].prisonersHeld); return [m, m]; })(); for (const s of [0, 1]) { S[s].prisonersHeld -= k[s]; teams[1 - s].tickets += k[s]; S[s].returned = (S[s].returned || 0) + k[s]; } return k; };
  return { step, onDeath, onBlast, stats: S, factsFor, surrenderGroup, exchange, snap: () => S.map((x) => ({ ...x })) };
}
