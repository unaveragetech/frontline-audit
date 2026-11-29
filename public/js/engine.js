// The replay engine (a module worker). It loads the exact sim source a recording was made with, re-runs the war from its
// config and feeds back every outside input at the tick it happened, so the war unfolds again exactly as it did.
//
// Two jobs:
//   index  - run the whole war once with causal tracing on, streaming to the inspector:
//              frames      every 3 ticks: each soldier's position, hp, pose, weapon and action, each truck;
//              events      every traced event (shot, wound, death, blast, order, log line, input, request...) with its tick,
//                          its data and the id of the event that caused it;
//              snapshots   once a simulated second, the sim's own summary of everything (sides, squads, nation, depth...);
//              requests    for every question put to a President or the adviser: the staff facts they were shown and the
//                          exact prompt, rebuilt with the same code; and the answer that came back (from the recording).
//   probe  - replay to a given tick and dump the complete raw state of the simulation (every field of every soldier, squad,
//            team, truck, the nation, the depth layer...). Going back means replaying from the start, so it keeps the battle
//            and only steps forward when it can.
let S = null; const SW = 10; // bytes per soldier per frame: hp, pose, weapon, action, ammo, fear, suppression, trauma, flags, squad morale // { mod, rec, b, P, ... }
const post = (m, tr) => postMessage(m, tr || []);
const KINDS = []; const kindIx = new Map(); const kindOf = (k) => { let i = kindIx.get(k); if (i === undefined) { i = KINDS.length; KINDS.push(k); kindIx.set(k, i); } return i; };

// Everything is static (it runs on GitHub Pages): data/index.json lists the wars, each recording is a gzip file decompressed
// here, and each sim version lives in data/sim/<version>/ so its modules import one another by relative path.
const DATA = new URL('../data/', import.meta.url);
const gunzip = async (buf) => { const u8 = new Uint8Array(buf); if (u8[0] !== 0x1f || u8[1] !== 0x8b) return new TextDecoder().decode(u8); /* already inflated by the server */ if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress recordings (no DecompressionStream). Use a current Chrome, Edge, Firefox or Safari.'); return new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); };
let indexCache = null;
const warIndex = async () => indexCache || (indexCache = await fetch(new URL('index.json', DATA), { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`data/index.json: HTTP ${r.status}`); return r.json(); }));
async function boot(id) {
  const idx = await warIndex(), all = [idx.current, ...(idx.archive || [])].filter(Boolean), entry = all.find((w) => w.id === id);
  if (!entry) throw new Error(`No war "${id}" in this archive.`);
  const r = await fetch(new URL(`wars/${entry.file}`, DATA)); if (!r.ok) throw new Error(`wars/${entry.file}: HTTP ${r.status}`);
  const rec = JSON.parse(await gunzip(await r.arrayBuffer())), base = new URL(`sim/${entry.sim}/`, DATA);
  const load = (f) => import(new URL(f, base).href);
  let battle, record; try { [battle, record] = await Promise.all([load('battle.js'), load('record.js')]); } catch (e) { throw new Error(`The sim version this war ran on (${entry.sim}) could not be loaded: ${e.message}`); }
  const [pres, llm] = await Promise.all([load('president.js').catch(() => null), load('llm.js').catch(() => null)]);
  return { rec, battle, record, pres, llm, entry };
}

// A fresh battle wired for replay. `trace` receives every causal event (null when probing: faster, same war).
function start(mods, trace, onOp) {
  const cfg = JSON.parse(JSON.stringify(mods.rec.config)); cfg.mods = { ...(cfg.mods || {}), ...(trace ? { trace } : {}) };
  const b = mods.battle.createBattle(cfg), P = mods.record.replayer(mods.rec, { onOp: onOp ? (op, run) => onOp(b, op, run) : null });
  return { b, P };
}

// ---- index
async function index(id) {
  const mods = await boot(id), rec = mods.rec;
  // Columnar event store, flushed to the inspector in chunks.
  let ev = { kind: [], parent: [], tick: [], data: [] }, next = 1; const reqByKey = new Map();
  const trace = (kind, data, parent, t, tick) => { ev.kind.push(kindOf(kind)); ev.parent.push(parent || 0); ev.tick.push(tick); ev.data.push(data); return next++; };
  const extra = []; // requests and answers: { id, ... }
  let opIndex = 0; // every recorded input passes through here in order: its index lets a what-if fork find it again
  const onOp = (b, op, run) => {
    const oi = opIndex++; if (!run) return null; // a requeue: nothing to trace
    const [, mod, name, args] = op; let summary = '';
    if (name === 'apply' || name === 'directive') { const r = args[0] || {}; summary = `${r.kind || ''} ${r.key || ''} side ${r.side ?? ''}${r.model ? ` · ${r.model}` : ''}${r.ms ? ` · ${r.ms} ms` : ''}${r.mock ? ' · rule-based' : ''}`; }
    else if (name === 'poll') summary = `n=${args[0] ?? ''}${args[1] !== undefined && args[1] !== null ? ` side ${args[1]}` : ''}`;
    else summary = JSON.stringify(args).slice(0, 80);
    const parent = (name === 'apply' || name === 'directive' || name === 'fail') ? reqByKey.get(args[0]?.key ?? args[0]) || 0 : 0;
    const iid = b.trace('input', [mod, name, summary], parent), pc = b.setCause(iid);
    let out; try { out = run(); } finally { b.setCause(pc); }
    if (name === 'apply' || name === 'directive') extra.push({ id: iid, type: 'answer', mod, key: args[0]?.key, payload: args[0], accepted: !!out, op: oi });
    // A President's directive in force shapes every plan the general makes until the next one: trace those orders to it.
    if (name === 'apply' && out && args[0]?.kind === 'pres_directive' && b.teams[args[0].side]) b.teams[args[0].side].stratTid = iid;
    if (name === 'poll' && Array.isArray(out)) for (const r of out) {
      const rid = b.trace('request', [mod, r.key, r.kind, r.side ?? -1], iid); reqByKey.set(r.key, rid);
      let prompt = null; try { prompt = mod === 'nation' ? mods.pres?.buildPresidentPrompt?.(r) : mods.llm?.buildPrompt?.(r); } catch (e) { prompt = { error: String(e.message || e) }; }
      let truth = null; if (mod === 'nation') { try { const br = b.nation.briefing(), own = r.side ? br.crimson : br.azure, foe = r.side ? br.azure : br.crimson; truth = { tickets: own?.tickets, enemyTickets: foe?.tickets, losses: own?.deaths, enemyLosses: foe?.deaths, kills: own?.kills, held: own?.pointsHeld?.length, enemyHeld: foe?.pointsHeld?.length, morale: own?.morale, enemyMorale: foe?.morale, approval: own?.approval, enemyApproval: foe?.approval, supply: own?.supply, enemySupply: foe?.supply, will: b.end?.will?.()[r.side], enemyWill: b.end?.will?.()[1 - r.side] }; } catch { truth = null; } }
      extra.push({ id: rid, type: 'request', mod, key: r.key, kind: r.kind, side: r.side, facts: JSON.parse(JSON.stringify(r.facts ?? null)), prompt, truth });
    }
    return out;
  };
  const { b, P } = start(mods, trace, onOp);
  const n = b.soldiers.length, nt = b.trucks.length;
  // What never changes, plus the opening state of the map.
  const sq = []; for (const T of b.teams) for (const s of T.squads) sq.push({ side: T.side, id: s.id, name: s.name, kind: s.kind });
  post({ type: 'meta', id, entry: mods.entry, rec: { ...rec, ops: undefined, config: { ...rec.config, campaign: rec.config.campaign ? { roster: '(in recording)', memory: (rec.config.campaign.memory || []).length } : null } }, ops: rec.ops.length,
    SW, names: { actions: mods.battle.ACTIONS || [], weapons: mods.battle.WEAPON_NAMES || [], ranks: mods.battle.RANKS || [], poses: Object.keys(mods.battle.POSE || {}) }, L: b.L, W: b.W, HS: b.HS, HW: b.HW, heights: b.heights, water: b.waterLevel, theme: b.theme,
    soldiers: b.soldiers.map((u) => ({ id: u.id, name: u.name, side: u.side, squad: u.squad.id, squadName: u.squad.name, role: u.role, slot: u.slot, aim: Math.round(u.aim), composure: Math.round(u.composure), decision: Math.round(u.decision), speed: Math.round(u.speed), rank: u.rank, wars: u.wars || 0 })),
    squads: sq, trucks: nt, cover: b.cover.map((o) => [Math.round(o[0] * 10) / 10, Math.round(o[1] * 10) / 10, o[2], o[3], o[4], o[5], o[7] ?? -1]), objectives: b.objectives.map((o) => ({ name: o.name, kind: o.kind, x: o.x, y: o.y })),
    settlements: b.nation ? b.nation.settlements.map((s) => ({ name: s.name, x: s.x, y: s.y, R: s.R, side: s.side })) : [], presidents: b.nation ? b.nation.P.map((p) => ({ name: p.name, nation: p.nation, persona: p.persona, identity: p.identity })) : [] });
  const endTick = rec.result?.tick ?? Infinity; let frames = [], snaps = [], lastFlush = performance.now();
  const flush = (done = false) => {
    const fr = frames; frames = []; const e = ev; ev = { kind: [], parent: [], tick: [], data: [] };
    post({ type: 'chunk', kinds: KINDS.slice(), frames: fr, events: e, snaps, extra: extra.splice(0), tick: b.tick, endTick, done, mismatches: P.mismatches.length, final: done ? { tick: b.tick, winner: b.winner, tickets: b.teams.map((T) => T.tickets), kills: b.teams.map((T) => T.kills), outcome: b.outcome ? JSON.parse(JSON.stringify(b.outcome)) : null, will: b.end?.history?.() || null } : null }, fr.flatMap((f) => [f.pos.buffer, f.st.buffer]));
    snaps = []; lastFlush = performance.now();
  };
  while (b.tick < endTick) {
    P.before(b); if (!b.step()) break;
    if (b.tick % 3 === 0) {
      const pos = new Int16Array(n * 2 + nt * 3), st = new Uint8Array(n * SW);
      for (let i = 0; i < n; i++) { const u = b.soldiers[i], gone = u.down && !u.wounded && u.pose !== 7; pos[i * 2] = gone || u.inTruck ? -1 : Math.round(u.x * 20); pos[i * 2 + 1] = gone || u.inTruck ? -1 : Math.round(u.y * 20); const o = i * SW; st[o] = Math.max(0, Math.min(255, Math.round(u.hp))); st[o + 1] = u.pose; st[o + 2] = u.w.id; st[o + 3] = u.action; st[o + 4] = Math.min(255, u.ammo | 0); st[o + 5] = Math.round(Math.min(1, u.fear || 0) * 255); st[o + 6] = Math.round(Math.min(2.4, u.suppressed || 0) / 2.4 * 255); st[o + 7] = Math.min(255, Math.round(u.trauma || 0)); st[o + 8] = (u.mode === 'safe' ? 1 : 0) | (u.goal ? 2 : 0) | (u.holding ? 4 : 0) | (u.carry ? 8 : 0) | (u.job ? 16 : 0) | (u.billet ? 32 : 0) | (u.mind?.buddy ? 64 : 0) | (u.mind && b.t < u.mind.huntUntil ? 128 : 0); st[o + 9] = Math.max(0, Math.min(255, Math.round(u.squad.morale * 2.55))); }
      for (let k = 0; k < nt; k++) { const c = b.trucks[k]; pos[n * 2 + k * 3] = Math.round(c.x * 20); pos[n * 2 + k * 3 + 1] = Math.round(c.y * 20); pos[n * 2 + k * 3 + 2] = c.state === 'dead' ? 0 : 1; }
      frames.push({ tick: b.tick, pos, st, lines: b.lanes.map((l) => Math.round(l.x)), tickets: b.teams.map((T) => T.tickets), kills: b.teams.map((T) => T.kills), obj: b.objectives.map((o) => [Math.round(o.control * 100), o.owner]), supply: b.teams.map((T) => Math.round(T.supply)), truce: !!b.nation?.truceOn?.(), will: b.end ? b.end.will() : null });
    }
    { const x = b.takeShots(); for (const e of x.events || []) if (Array.isArray(e)) trace(`ev:${e[0]}`, e.slice(1), 0, 0, b.tick); } // the sim's own event stream (buildings, letters, collapses...), drained every tick
    if (b.tick % 30 === 0) snaps.push({ tick: b.tick, s: b.snapshot() });
    if (performance.now() - lastFlush > 250) { flush(); await new Promise((r) => setTimeout(r, 0)); if (S?.stop) return; }
  }
  flush(true);
}

// ---- probe: the complete state at a tick
const refOf = (v) => (v && typeof v === 'object' ? (v.squad && v.w && 'side' in v && 'hp' in v ? `→ soldier #${v.id} ${v.name || ''}` : v.members && 'morale' in v ? `→ squad ${v.side}:${v.id} ${v.name || ''}` : null) : null);
function dump(v, depth = 0, seen = new WeakSet(), root = false) {
  if (v === null || v === undefined) return v ?? null; const ty = typeof v;
  if (ty === 'number') return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : String(v); if (ty === 'string' || ty === 'boolean') return v; if (ty === 'function') return undefined; if (ty === 'bigint') return String(v);
  if (!root) { const r = refOf(v); if (r && depth > 1) return r; }
  if (seen.has(v)) return '↺ (cycle)'; if (depth > 7) return '…';
  if (ArrayBuffer.isView(v)) return v.length > 64 ? { $typed: v.constructor.name, length: v.length, head: Array.from(v.slice(0, 32)) } : Array.from(v);
  seen.add(v);
  if (Array.isArray(v)) { const out = v.slice(0, 4000).map((x) => dump(x, depth + 1, seen)); if (v.length > 4000) out.push(`… ${v.length - 4000} more`); return out; }
  if (v instanceof Map) return { $map: [...v.entries()].slice(0, 2000).map(([k, x]) => [typeof k === 'object' ? refOf(k) || String(k) : k, dump(x, depth + 1, seen)]) };
  if (v instanceof Set) return { $set: [...v].slice(0, 2000).map((x) => dump(x, depth + 1, seen)) };
  const out = {}; for (const k of Object.keys(v)) { const x = dump(v[k], depth + 1, seen); if (x !== undefined) out[k] = x; } return out;
}
const pool = []; // up to three replays parked at different ticks: a probe resumes from the nearest one at or before its tick
async function probeTo(id, tick, what) {
  for (let k = pool.length - 1; k >= 0; k--) if (pool[k].id !== id) pool.splice(k, 1);
  let probe = pool.filter((p) => p.b.tick <= tick).sort((a, c) => c.b.tick - a.b.tick)[0];
  if (!probe) { const mods = await boot(id); const { b, P } = start(mods, null, null); probe = { id, mods, b, P }; if (pool.length >= 3) pool.splice(pool.indexOf(pool.reduce((a, c) => (c.b.tick > a.b.tick ? c : a))), 1); pool.push(probe); }
  const { b, P } = probe; let last = performance.now();
  while (b.tick < tick) { P.before(b); if (!b.step()) break; if (performance.now() - last > 200) { post({ type: 'probeProgress', tick: b.tick, want: tick }); last = performance.now(); await new Promise((r) => setTimeout(r, 0)); } }
  let body;
  if (what?.soldier !== undefined) { const u = b.soldiers[what.soldier]; body = { soldier: dump(u, 0, new WeakSet(), true), mind: b.minds?.view?.(u) ?? null, squad: dump(u.squad, 1) }; }
  else if (what?.squad) { const T = b.teams[what.squad[0]], Q = T?.squads[what.squad[1]]; body = { squad: dump(Q, 0, new WeakSet(), true) }; }
  else body = { t: b.t, tick: b.tick, winner: b.winner, teams: dump(b.teams, 1), soldiers: dump(b.soldiers, 1), trucks: dump(b.trucks, 1), objectives: dump(b.objectives, 1), hqs: dump(b.hqs, 1), lanes: dump(b.lanes, 1), works: dump(b.works, 1), nation: dump(b.nation, 1), depth: dump(b.depth, 1), cover: { count: b.cover.length, standing: b.cover.filter((o) => o[6] === undefined || o[6] > 0).length } };
  post({ type: 'probe', tick: b.tick, what, body });
}

// ---- What-if: replay to one recorded answer, put a different answer in its place, and let the war run on. Later answers
// are fed back as they were given (the Presidents in the fork say what they said in the original, where it still fits),
// so what changes is the consequence of this one decision. Reports the fork's course, second by second, and its ending.
async function fork(id, opIndex, payload, keepLater) {
  const mods = await boot(id), rec = mods.rec, cfg = JSON.parse(JSON.stringify(rec.config)), b = mods.battle.createBattle(cfg), ops = rec.ops, handed = new Map(); let i = 0, last = performance.now(); const series = [];
  const endTick = Math.max(rec.result.tick, 1) + (rec.config?.mods?.maxSeconds ? 0 : 0);
  const sample = () => series.push([b.tick, ...b.teams.map((T) => T.tickets), ...b.teams.map((T) => T.kills), ...(b.end ? b.end.will() : [0, 0])]);
  while (b.winner === null && b.tick < endTick * 2) {
    while (i < ops.length && ops[i][0] <= b.tick) { const op = ops[i], [, mod, name, args] = op, M = b[mod]; const here = i++; if (!M) continue;
      if (name === 'requeue') { const r = (args[1] != null && handed.get(`${mod}#${args[1]}`)) || handed.get(`${mod}:${args[0]}`) || M.requests?.get(args[0]); if (r) { r.sent = false; M.requests.set(args[0], r); } continue; }
      if (here > opIndex && !keepLater && (name === 'apply' || name === 'directive')) continue;
      const a = here === opIndex ? [payload] : args; try { const out = M[name](...a); if (name === 'poll') for (const q of out || []) { handed.set(`${mod}:${q.key}`, q); if (q.id != null) handed.set(`${mod}#${q.id}`, q); } } catch { /* an answer that no longer fits the forked war */ } }
    if (!b.step()) break; if (b.tick % 30 === 0) sample();
    if (performance.now() - last > 250) { post({ type: 'forkProgress', tick: b.tick, end: endTick }); last = performance.now(); await new Promise((r) => setTimeout(r, 0)); }
  }
  sample(); post({ type: 'fork', opIndex, series, outcome: b.outcome ? JSON.parse(JSON.stringify(b.outcome)) : null, final: { tick: b.tick, winner: b.winner, tickets: b.teams.map((T) => T.tickets), kills: b.teams.map((T) => T.kills), deaths: b.teams.map((T) => T.deaths) } });
}

onmessage = ({ data }) => {
  if (data.type === 'fork') { fork(data.id, data.op, data.payload, data.keepLater !== false).catch((e) => post({ type: 'error', error: String(e?.stack || e) })); return; }
  const fail = (e) => post({ type: 'error', error: String(e?.stack || e?.message || e) });
  if (data.type === 'index') { S = { stop: false }; index(data.id).catch(fail); }
  if (data.type === 'stop') { if (S) S.stop = true; }
  if (data.type === 'probe') probeTo(data.id, data.tick, data.what).catch(fail);
};
