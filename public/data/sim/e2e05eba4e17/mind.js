import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// Minds: what makes one soldier fight unlike another, and how they change with what happens to them.
//
// Every soldier has
//   * a temperament they are born with (nerve, dash, patience, mercy, grit), which drifts only a little in a lifetime;
//   * habits they learn from their own fights (push, cover, range, flank, nades, dig). Each is a learned value in -1..1, nudged
//     after every outcome that matters to them: a takedown rewards whatever they were doing at the time, being hit or put down
//     punishes it, surviving a blast in cover teaches them to dig. Young soldiers learn fast, old hands slowly but firmly;
//   * practice: hours behind the rifle make them quicker to the shot, independent of their talent;
//   * memories: the friend they lost, the enemy who put them down (their nemesis, whom they go after), the day they were buried
//     by a shell. Memories colour behaviour (a soldier who lost a mate fights harder near the squad; one who was shelled flinches
//     at blasts) and are carried from war to war with the rest of the mind in the roster;
//   * a buddy: the squadmate they spend the most time beside. Together they steady each other; losing them is a heavy blow.
// What stays universal (everyone reloads, takes cover under heavy fire, helps the wounded) is left to battle.js; minds only
// bend the choices where people genuinely differ: how long they stay in a fight, where they like to stand, when they throw.
// A squad's character comes from its people: its cohesion is how bonded its members are, and its epithet from what most of
// them have learned.
export const HABITS = ['push', 'cover', 'range', 'flank', 'nades', 'dig'];
export const TEMPER = ['nerve', 'dash', 'patience', 'mercy', 'grit'];
const QUIRKS = {
  push: ['Fighter', 'Cautious'], cover: ['Cover-hugger', 'Runs in the open'], range: ['Long shot', 'Close-quarters'], flank: ['Flanker', 'Straight ahead'], nades: ['Grenadier', 'Keeps the pin in'], dig: ['Digger', 'Never digs'],
};
const EPITHET = { push: 'the Hammers', cover: 'the Ghosts', range: 'the Long Rifles', flank: 'the Foxes', nades: 'the Bombers', dig: 'the Moles' };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createMinds({ makeRng, seed, t, say, KN, SN }) {
  const rng = makeRng(`${seed}:minds`), r2 = (v) => Math.round(v * 100) / 100;
  const gauss = () => (rng.next() + rng.next() + rng.next() - 1.5) / 1.5; // -1..1, centred
  // Born: temperament from nothing, habits slightly coloured by it. A veteran's mind is restored from the roster.
  const born = (u, saved) => {
    const m = saved ? {
      temper: { ...saved.temper }, habit: { ...saved.habit }, practice: saved.practice || 0, fights: saved.fights || 0,
      memories: (saved.memories || []).slice(-8), nemesis: saved.nemesis || null, buddy: null, buddyName: saved.buddyName || null, shelled: saved.shelled || 0, grief: saved.grief || 0,
    } : {
      temper: Object.fromEntries(TEMPER.map((k) => [k, r2(gauss())])), habit: Object.fromEntries(HABITS.map((k) => [k, 0])), practice: 0, fights: 0,
      memories: [], nemesis: null, buddy: null, buddyName: null, shelled: 0, grief: 0,
    };
    if (!saved) { const T = m.temper; m.habit.push = r2(T.dash * 0.3); m.habit.cover = r2(-T.dash * 0.2 + T.patience * 0.1); m.habit.range = r2(T.patience * 0.3); m.habit.nades = r2(T.dash * 0.15); }
    for (const k of HABITS) m.habit[k] ??= 0; for (const k of TEMPER) m.temper[k] ??= 0;
    m.near = new Map(); m.blastAt = -99; m.lastLob = -99; m.lastShot = -99; m.hits = 0; m.learned = 0; m.huntUntil = 0;
    u.mind = m; return m;
  };
  // How fast this soldier learns now: quick when green, slower with every fight they have survived.
  const rate = (m) => 0.09 / (1 + m.fights * 0.04);
  const nudge = (m, k, d) => { m.habit[k] = clamp(m.habit[k] + d * rate(m), -1, 1); m.learned++; };
  const remember = (m, text) => { m.memories.push({ war: null, t: Math.round(t()), text }); if (m.memories.length > 8) m.memories.shift(); };
  // What were they doing when it happened? Read from the soldier's state at that moment.
  const context = (u, other, inCover) => ({ fighting: u.mode === 'fight', covered: inCover(u.x, u.y), d: other ? DM.hypot(other.x - u.x, other.y - u.y) : 0, lobbed: t() - u.mind.lastLob < 3.5, wide: other ? Math.abs(other.y - u.y) > Math.abs(other.x - u.x) * 0.8 : false, dug: (u.digUntil || 0) > 0 });
  // A reward (+) or a punishment (-) for what they were doing, scaled by how much it mattered.
  const learn = (u, ctx, r, reach) => {
    const m = u.mind; if (!m) return;
    nudge(m, 'push', ctx.fighting ? r : -r * 0.4);
    if (ctx.covered) nudge(m, 'cover', r * 0.4); else if (r < 0) nudge(m, 'cover', -r * 0.8); else nudge(m, 'cover', -r * 0.15);
    if (ctx.d > 0) nudge(m, 'range', (ctx.d > reach * 0.6 ? 1 : -1) * r * 0.7);
    if (ctx.wide) nudge(m, 'flank', r * 0.8);
    if (ctx.lobbed) nudge(m, 'nades', r * 1.2);
  };
  const onKill = (by, v, inCover) => {
    if (!by?.mind || by.side === v.side) return; const m = by.mind;
    learn(by, context(by, v, inCover), 1, by.w.range);
    if (m.nemesis && m.nemesis.id === v.id) { remember(m, `Settled the score with ${v.name}`); m.nemesis = null; m.huntUntil = 0; m.grief = Math.max(0, m.grief - 0.5); by.merit += 2; say(`${by.name} settles the score with ${v.name}`, KN[by.side], 'mind', by.x, by.y); }
    if (by.kills === 1 && !m.memories.some((q) => q.text.startsWith('First'))) remember(m, `First takedown: ${v.name}`);
  };
  const onHurt = (u, n, by, inCover) => { if (!u.mind || n < 8) return; learn(u, context(u, by, inCover), -clamp(n / 60, 0.15, 0.8), u.w.range); };
  const onDown = (u, by, inCover, around) => {
    const m = u.mind; if (!m) return;
    learn(u, context(u, by, inCover), -1, u.w.range);
    if (by && by.side !== u.side) { m.nemesis = { id: by.id, name: by.name }; remember(m, `Put down by ${by.name}${by.role === 'sniper' ? ', a sniper' : ''}`); }
    // The ones around them: their buddy grieves, the squad remembers.
    around(u.x, u.y, 20, (q) => {
      if (q === u || q.down || q.side !== u.side || !q.mind) return; const qm = q.mind;
      if (qm.buddy === u && (qm.near.get(u) || 0) > 100) { qm.grief = Math.min(2, qm.grief + 1); remember(qm, `Saw ${u.name}, their closest mate, go down`); qm.buddy = null; qm.near.delete(u); q.trauma += 12; if (by && by.side !== q.side) { qm.nemesis = { id: by.id, name: by.name }; qm.huntUntil = t() + 60 + qm.temper.dash * 30; } say(`${q.name} sees their mate ${u.name} fall`, KN[q.side], 'mind', q.x, q.y); }
      else if (q.squad === u.squad) qm.grief = Math.min(2, qm.grief + 0.15);
    });
  };
  // A blast close by: in a hole they learn the hole works; in the open they learn to fear it.
  const onBlast = (x, y, power, around, inCover) => around(x, y, power > 150 ? 18 : 10, (u) => {
    if (u.down || !u.mind) return; const m = u.mind, ok = inCover(u.x, u.y) || (u.digUntil || 0) > 0; if (t() - m.blastAt < 6) return; m.blastAt = t(); // one lesson per barrage, not per shell
    nudge(m, 'dig', ok ? 0.12 : 0.06); if (!ok) { nudge(m, 'cover', 0.1); m.shelled = Math.min(1, m.shelled + (power > 150 ? 0.08 : 0.03)); if (m.shelled > 0.6 && !m.memories.some((q) => q.text.startsWith('Shell'))) remember(m, 'Shell-shocked under a barrage'); }
  });
  const onRevive = (medic, v) => { if (medic.mind) { medic.mind.temper.mercy = clamp(medic.mind.temper.mercy + 0.02, -1, 1); } if (v.mind && medic.side === v.side && !v.mind.memories.some((q) => q.text.includes(medic.name))) remember(v.mind, `Pulled back from the edge by ${medic.name}`); };
  const onShot = (u) => { const m = u.mind; if (m) { m.practice = Math.min(40, m.practice + 0.004); m.lastShot = t(); } };
  const onLob = (u) => { if (u.mind) u.mind.lastLob = t(); };
  // Every few seconds: who is beside whom (buddies form), grief and shell-shock ease, and a hunter goes looking.
  const step = (soldiers, around) => {
    for (const u of soldiers) {
      const m = u.mind; if (!m || u.down || u.inTruck) continue;
      m.grief = Math.max(0, m.grief - 0.004); m.shelled = Math.max(0, m.shelled - 0.002);
      around(u.x, u.y, 5, (q) => { if (q !== u && !q.down && q.squad === u.squad) m.near.set(q, (m.near.get(q) || 0) + 1); });
      if (!m.buddy || m.buddy.down) { let best = null, bv = 0, second = 0; for (const [q, v] of m.near) if (!q.down) { if (v > bv) { second = bv; bv = v; best = q; } else if (v > second) second = v; } if (bv < 100 || bv < second * 1.4) best = null; if (best && best !== m.buddy) { m.buddy = best; if (m.buddyName !== best.name) { m.buddyName = best.name; if (best.mind?.buddy === u) remember(m, `Became close with ${best.name}`); } } }
    }
  };
  // ---- How a mind bends the decisions battle.js makes. Each returns a small, bounded adjustment.
  const buddyNear = (u) => { const b = u.mind?.buddy; return !!(b && !b.down && Math.abs(b.x - u.x) < 6 && Math.abs(b.y - u.y) < 6); };
  // Shots in a burst before they duck: dashing, pushing soldiers stay up longer; the shell-shocked and grieving-careful less.
  const burstBonus = (u) => { const m = u.mind; if (!m) return 0; return Math.round(clamp(m.habit.push * 1.6 + m.temper.dash * 0.8 + (t() < m.huntUntil ? 1 : 0) + m.grief * 0.5 - m.shelled * 1.5, -2, 3)); };
  // How hurt before they go to ground (default 40 hp).
  const hurtAt = (u) => { const m = u.mind; return m ? 40 + clamp(-m.temper.nerve * 12 - m.habit.push * 8 + m.shelled * 10, -18, 20) : 40; };
  // Personal taste in positions.
  const spotBias = (u, x, y, k, safe, shot, nearby, hidden, r, reach) => {
    const m = u.mind; if (!m) return 0; const H = m.habit; let s = 0;
    if (nearby) s += H.cover * 0.9; else s -= H.cover * 0.5;
    if (!safe && shot) s -= Math.abs(r - reach * (0.7 + H.range * 0.25)) * 0.12; // their preferred distance
    if (!safe && H.flank > 0) s += H.flank * clamp(Math.abs(y - u.y) - Math.abs(x - u.x) * 0.5, -3, 4) * 0.12; // they like coming in from the side
    if (!safe && t() < m.huntUntil && m.nemesis && k.id === m.nemesis.id) s += 1.2 - r * 0.05; // going after the one who did it
    if (safe && hidden) s += m.shelled * 0.8;
    const b = m.buddy; if (b && !b.down) { const d = DM.hypot(b.x - x, b.y - y); s += d < 5 ? 0.5 : d > 12 ? -0.3 : 0; } // fight beside their mate
    return s;
  };
  const nadeMult = (u) => (u.mind ? clamp(1 + u.mind.habit.nades * 1.5 + u.mind.temper.dash * 0.2, 0.15, 2.8) : 1);
  const aimQuick = (u) => (u.mind ? Math.min(0.12, u.mind.practice * 0.004) : 0);
  const pace = (u) => (u.mind ? clamp(u.mind.temper.dash * 0.08 + u.mind.habit.push * 0.06 - u.mind.shelled * 0.1, -0.15, 0.15) : 0);
  const digMult = (u) => (u.mind ? clamp(1 + u.mind.habit.dig * 1.4, 0.2, 2.4) : 1);
  // Steadiness under fire: buddies steady each other; grit, too. Used by suppression recovery and the toll.
  const steady = (u) => (u.mind ? clamp((buddyNear(u) ? 0.15 : 0) + u.mind.temper.grit * 0.12 - u.mind.shelled * 0.15, -0.25, 0.3) : 0);
  const breakLimit = (u) => (u.mind ? u.mind.temper.grit * 18 + (buddyNear(u) ? 10 : 0) - u.mind.shelled * 15 : 0);
  const mercy = (u) => (u.mind ? u.mind.temper.mercy : 0);
  // ---- Describing them.
  const quirks = (m) => { const out = []; for (const [k, v] of Object.entries(m.habit).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))) if (Math.abs(v) >= 0.2 && out.length < 3) out.push(QUIRKS[k][v > 0 ? 0 : 1]); if (m.temper.nerve > 0.5) out.push('Ice-cold'); else if (m.temper.nerve < -0.5) out.push('Jumpy'); if (m.temper.mercy > 0.55) out.push('Merciful'); else if (m.temper.mercy < -0.55) out.push('Merciless'); if (m.shelled > 0.5) out.push('Shell-shocked'); return out; };
  const view = (u) => { const m = u.mind; if (!m) return null; return { temper: m.temper, habit: Object.fromEntries(HABITS.map((k) => [k, r2(m.habit[k])])), practice: r2(m.practice), fights: m.fights, quirks: quirks(m), memories: m.memories.slice(-6), nemesis: m.nemesis?.name || null, hunting: t() < m.huntUntil, buddy: m.buddy && !m.buddy.down ? m.buddy.name : m.buddyName, grief: r2(m.grief), shelled: r2(m.shelled), learned: m.learned }; };
  // A squad's character is what sets it apart from the rest of its own army, not what every soldier learns anyway.
  const mean = (ms) => Object.fromEntries(HABITS.map((k) => [k, ms.reduce((a, m) => a + m.habit[k], 0) / Math.max(1, ms.length)]));
  let armyAvg = [null, null], armyAt = -99;
  const squadView = (S, all) => {
    const ms = S.members.map((u) => u.mind).filter(Boolean); if (!ms.length) return { bond: 0, epithet: null };
    if (t() - armyAt > 5 && all) { armyAt = t(); armyAvg = [0, 1].map((side) => mean(all.filter((u) => u.side === side && u.mind).map((u) => u.mind))); }
    const bond = ms.filter((m) => m.buddy && !m.buddy.down).length / ms.length, avg = mean(ms), base = armyAvg[S.side] || mean([]);
    const top = HABITS.map((k) => [k, avg[k] - base[k]]).sort((a, b) => b[1] - a[1])[0];
    return { bond: Math.round(bond * 100), epithet: top[1] > 0.06 ? EPITHET[top[0]] : null };
  };
  // What goes into the roster: the whole mind, with one more fight survived and memories stamped with the war.
  const save = (u, war) => { const m = u.mind; if (!m) return null; return { temper: Object.fromEntries(TEMPER.map((k) => [k, r2(clamp(m.temper[k], -1, 1))])), habit: Object.fromEntries(HABITS.map((k) => [k, r2(m.habit[k])])), practice: r2(m.practice), fights: m.fights + 1, memories: m.memories.map((q) => ({ ...q, war: q.war ?? war })).slice(-8), nemesis: m.nemesis, buddyName: m.buddy && !m.buddy.down ? m.buddy.name : m.buddyName, shelled: r2(m.shelled * 0.5), grief: r2(m.grief * 0.3) }; };
  return { born, step, onKill, onHurt, onDown, onBlast, onRevive, onShot, onLob, burstBonus, hurtAt, spotBias, nadeMult, aimQuick, pace, digMult, steady, breakLimit, mercy, view, squadView, save, quirks };
}
