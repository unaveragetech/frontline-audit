import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// Orders are not obeyed instantly or perfectly. Every order that goes down from the headquarters to a squad passes through this:
//   * it takes time, more of it when the radio net is poor (rain, night, distance, the squad's officer down, a gap in the chain) and a
//     runner has to carry it on foot;
//   * it can be misheard: the position shifts, or an assault is understood as "hold";
//   * the squad may balk (slow-walk it) or refuse it outright when it has lost too many people, its morale is low or it has stopped
//     trusting the command. A refusing squad keeps to its previous orders for a minute and the refusal is on the record;
//   * inside the squad, not everyone listens at once: a few stragglers keep doing what they were doing for several seconds.
// The Presidents see all of this late and in summary (report), and they see the enemy only through an estimate (intel).
export function installCommand(c) {
  const { teams, soldiers, hqs } = c, rng = c.makeRng(`${c.seed}:command`), clamp = (v, a, b) => (v < a ? a : v > b ? b : v), dist = (ax, ay, bx, by) => DM.hypot(ax - bx, ay - by);
  const stats = [0, 1].map(() => ({ issued: 0, obeyed: 0, delayed: 0, misread: 0, balked: 0, refused: 0, totalDelay: 0, stragglers: 0 })), log = [], hist = [[], []];
  const RISK = { assault: 0.8, flank: 0.55, reserve: 0.15, hold: 0.05, line: 0.25 };
  const members = (S) => (Array.isArray(S.members) ? S.members : soldiers.filter((u) => u.squad === S));
  const cmd = (S) => (S.cmd ||= { trust: 0.55 + rng.next() * 0.35, lastKey: '', defyUntil: 0, orders: 0 });
  const centre = (S) => { const m = members(S).filter((u) => !u.down && !u.inTruck); if (!m.length) return null; return [m.reduce((a, u) => a + u.x, 0) / m.length, m.reduce((a, u) => a + u.y, 0) / m.length]; };
  // How well the headquarters can reach this squad right now, 0 (cut off) to 1 (clear radio).
  const quality = (S) => {
    let q = 0.95; const ctr = centre(S), H = hqs[S.side], wet = c.weather?.() ?? 0, clk = c.clock?.(), m = members(S), alive = m.filter((u) => !u.down).length;
    if (ctr) q -= Math.min(0.3, dist(ctr[0], ctr[1], H.x, H.y) / 1800); q -= 0.22 * wet; if (c.weatherKind?.() === 'fog') q -= 0.12; if (clk && clk.light < 0.25) q -= 0.1; if (S.contact) q -= 0.14;
    for (const b of [S.wing, S.brigade, S.regt, S.coy, S.leader]) if (b && !b.holder) q -= 0.05; if (!m.some((u) => !u.down && u.rank >= 1)) q -= 0.15; q -= 0.2 * Math.min(1, S.cas / Math.max(1, m.length * 2.5)); if (alive < 2) q -= 0.2;
    return clamp(q, 0.12, 1);
  };
  const keyOf = (order, role) => `${role}:${Math.round(order.x / 90)}:${Math.round(order.y / 90)}:${order.hold ? 1 : 0}${order.assault ? 1 : 0}${order.flank ? 1 : 0}`;
  const record = (t, side, S, kind, detail) => { log.push({ t: Math.round(t), side, squad: S.name, kind, detail }); if (log.length > 400) log.shift(); };
  // Called when headquarters issues `order` to squad S. Returns what the squad will really do and how long it takes, or false if nothing changes.
  // prio: 0 routine traffic, 1 priority (runs faster, questioned less), 2 override (a staff car with sirens: no frills, no refusal).
  const route = (S, order, role, prio = 0) => {
    const t = c.t(), K = cmd(S), key = keyOf(order, role), st = stats[S.side];
    // Re-aiming a squad that already has this job (the line creeping forward, a reserve shuffling) is routine, not a new command; only a change of job is.
    const cur = S.pending ? S.pending.role : S.role, moved = S.order ? dist(S.order.x, S.order.y, order.x, order.y) : 999;
    if (key === K.lastKey || (cur === role && moved < 140)) { K.lastKey = key; return { order, role, delay: 0 }; }
    K.lastKey = key; st.issued++; K.orders++;
    if (prio >= 2) { st.obeyed++; st.overridden = (st.overridden || 0) + 1; record(t, S.side, S, 'obeyed', `${S.name} takes the override order to ${role} at once`); return { order, role, delay: 0.6 }; }
    const q = quality(S), m = members(S), risk = RISK[role] ?? 0.25, ctr = centre(S), H = hqs[S.side];
    if (t < K.defyUntil) { st.refused++; record(t, S.side, S, 'refused', `${S.name} is still ignoring orders and keeps to ${S.role}`); return false; }
    // Willingness: trust in the command, the squad's morale, the danger of what is asked and how much it has already bled.
    const w = 0.42 * K.trust + 0.3 * (S.morale / 100) + 0.28 * (1 - risk) + prio * 0.15 - 0.3 * Math.min(1, S.cas / Math.max(1, m.length * 2.5)) * (risk > 0.4 ? 1 : 0.3) + (rng.next() - 0.5) * 0.12;
    if (w < 0.34 && risk > 0.3) { K.trust = clamp(K.trust - 0.12, 0, 1); K.defyUntil = t + 60; st.refused++; record(t, S.side, S, 'refused', `${S.name} refuses to ${role} (willingness ${Math.round(w * 100)}%, trust ${Math.round(K.trust * 100)}%, ${S.cas} lost)`); c.say?.(`${S.name} will not ${role}: "we have bled enough"`, c.KN[S.side], 'order', ctr?.[0], ctr?.[1]); return false; }
    let delay = 3 + (1 - q) * 28 + rng.next() * 4, out = order, rl = role, what = null;
    if (prio >= 1) delay = 2 + (1 - q) * 9 + rng.next() * 2; // a marked-urgent dispatch rides first
    if (q < 0.45 && ctr && prio < 1) delay += dist(ctr[0], ctr[1], H.x, H.y) / 5; // a runner carries it
    if (w < 0.5) { delay *= 2.6; st.balked++; what = 'balked'; record(t, S.side, S, 'balked', `${S.name} drags its feet over "${role}" (willingness ${Math.round(w * 100)}%)`); }
    if (rng.next() < (1 - q) * 0.34) { // misheard
      st.misread++; const shift = rng.next() < 0.6;
      if (shift) { const a = rng.next() * 6.283, d = 25 + rng.next() * 40; out = { ...order, x: clamp(order.x + DM.cos(a) * d, 4, c.L - 4), y: clamp(order.y + DM.sin(a) * d, 2, c.W - 2) }; }
      else if (role === 'line') { const a = rng.next() * 6.283; out = { ...order, x: clamp(order.x + DM.cos(a) * 30, 4, c.L - 4), y: clamp(order.y + DM.sin(a) * 30, 2, c.W - 2) }; }
      else if (role === 'assault') { out = { ...order, assault: false, hold: true, r: 8 }; rl = 'reserve'; } else if (role === 'flank') { out = { ...order, flank: false }; rl = 'line'; } else if (role === 'reserve') { out = { ...order, hold: false }; rl = 'line'; }
      record(t, S.side, S, 'misread', `${S.name} understood "${role}" as ${shift ? `an order to a position ${Math.round(dist(order.x, order.y, out.x, out.y))} m away` : `"${rl}"`} (link quality ${Math.round(q * 100)}%)`); what = 'misread';
    }
    st.totalDelay += delay; if (delay > 12) st.delayed++; if (!what) { st.obeyed++; K.trust = clamp(K.trust + 0.01, 0, 1); }
    return { order: out, role: rl, delay };
  };
  // When the squad's new orders take effect, not everyone moves at once.
  const applied = (S) => { const t = c.t(); for (const u of members(S)) { if (u.down) continue; const r = rng.next(); const lag = r < 0.14 ? 4 + rng.next() * 8 : r < 0.5 ? rng.next() * 3 : 0; if (lag > 3.9) stats[S.side].stragglers++; u.lagUntil = t + lag; } };
  const lag = (u) => u.lagUntil > c.t() && !u.down;
  // What the President is told, and when: the figures are from about 40 s ago.
  const sample = () => { const t = c.t(); for (const s of [0, 1]) { const x = stats[s]; hist[s].push({ t, issued: x.issued, obeyed: x.obeyed, misread: x.misread, balked: x.balked, refused: x.refused, totalDelay: x.totalDelay }); if (hist[s].length > 60) hist[s].shift(); } };
  const report = (side) => { const t = c.t(), old = hist[side].filter((h) => h.t <= t - 40).at(-1) || hist[side][0]; if (!old) return null; const n = Math.max(1, old.issued); return { issued: old.issued, followedAsIntended: Math.round((old.obeyed / n) * 100), misunderstood: old.misread, slowWalked: old.balked, refused: old.refused, avgDelay: Math.round(old.totalDelay / n), ageSeconds: Math.round(t - old.t) }; };
  const intel = (side) => { const E = teams[1 - side]; const noise = 1 + (rng.next() - 0.5) * 0.12; return { enemyTickets: Math.round(E.tickets * noise / 5) * 5, confidence: 'estimate from prisoners, intercepts and scouts (about 5% either way)' }; };
  const squadRows = (side) => teams[side].squads.map((S) => ({ name: S.name, trust: Math.round(cmd(S).trust * 100), morale: Math.round(S.morale), lost: S.cas, link: Math.round(quality(S) * 100), role: S.role, ignoring: c.t() < cmd(S).defyUntil }));
  return { route, applied, lag, sample, report, intel, quality, stats, log, squadRows, snap: () => ({ stats, recent: log.slice(-12), squads: [0, 1].map(squadRows) }) };
}
