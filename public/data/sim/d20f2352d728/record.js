// Recording a war so it can be replayed exactly, anywhere.
//
// The simulation is deterministic: the same config gives the same war, tick for tick. The only things that come from outside
// are the language models (the Presidents and the squads' adviser) and a few viewer commands, and they all enter through a
// handful of calls on battle.nation and battle.depth. So a recording is just:
//   * the config createBattle was given (seed, map, armies, the campaign roster with every veteran's mind, mods);
//   * every outside call, in order, with the tick it happened before: polls (which requests a model picked up), the answers
//     applied (the President's letter, directive or address in full, with model and latency), failures, retries, toggles;
//   * a hash of each sim source file, so the auditor replays with exactly the code that ran.
// A whole war is typically a few hundred KB, against hundreds of MB for video, and replaying it reproduces every soldier's
// every step, so anything at all can be inspected at any tick.
export const REC_VERSION = 1;
const OPS = { nation: ['poll', 'apply', 'fail', 'setLlm'], depth: ['poll', 'directive', 'fail', 'setLlm', 'feature'] };
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));

// Wraps the battle's outside entry points and logs each call. Returns the op list and a finish() that builds the recording.
export function recordBattle(b, config, meta = {}) {
  const ops = [], started = new Date().toISOString();
  for (const [mod, names] of Object.entries(OPS)) {
    const M = b[mod]; if (!M) continue;
    for (const name of names) {
      const fn = M[name]; if (typeof fn !== 'function') continue;
      M[name] = (...args) => {
        const op = [b.tick, mod, name, plain(args)];
        const out = fn.apply(M, args);
        if (name === 'poll') op.push(out.map((r) => r.key)); // which requests went out, as a check on replay
        ops.push(op); return out;
      };
    }
    // A President's request put back in the queue after a failed call (president.js retry).
    if (M.requests instanceof Map) { const set = M.requests.set.bind(M.requests); M.requests.set = (k, r) => { if (r && (r.tries || r.retried)) ops.push([b.tick, mod, 'requeue', [k, r.id ?? null]]); return set(k, r); }; } // after a failure (tries) or a duplicate letter the hub puts the question back
  }
  const finish = (extra = {}) => ({ version: REC_VERSION, started, ended: new Date().toISOString(), config: plain(config), ops, meta: { ...meta, ...extra }, result: { tick: b.tick, t: b.t, winner: b.winner, tickets: b.teams.map((T) => T.tickets), kills: b.teams.map((T) => T.kills), outcome: b.outcome ? JSON.parse(JSON.stringify(b.outcome)) : null } });
  return { ops, finish };
}

// Feeds a recording's outside calls back into a fresh battle. Call before(b) before every b.step(): it replays the ops that
// happened at this tick. onOp(op, result) lets the auditor see each one (and set the causal context around it).
export function replayer(rec, { onOp = null } = {}) {
  let i = 0; const ops = rec.ops, mismatches = [], handed = new Map(); // requests handed out, so a requeued one can be put back even after the sim dropped it
  const before = (b) => {
    while (i < ops.length && ops[i][0] <= b.tick) {
      const op = ops[i++], [, mod, name, args, keys] = op, M = b[mod]; if (!M) continue;
      if (name === 'requeue') { const r = (args[1] != null && handed.get(`${mod}#${args[1]}`)) || handed.get(`${mod}:${args[0]}`) || M.requests?.get(args[0]); if (r) { r.sent = false; M.requests.set(args[0], r); } onOp?.(op, null); continue; } // the hub puts back the very request it was handed, even over a newer one
      const res = onOp ? onOp(op, () => M[name](...args)) : M[name](...args);
      if (name === 'poll') for (const q of res || []) { handed.set(`${mod}:${q.key}`, q); if (q.id != null) handed.set(`${mod}#${q.id}`, q); } // by key, and by the request's own id: a late retry can put back an older request than the latest
      if (name === 'poll' && keys) { const got = (res || []).map((r) => r.key); if (got.join() !== keys.join()) mismatches.push({ tick: b.tick, want: keys, got }); }
    }
  };
  return { before, get done() { return i >= ops.length; }, mismatches };
}
