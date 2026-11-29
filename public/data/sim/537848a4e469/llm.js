// The decision hub. The simulation asks small, structured questions ("what should this squad do?") and the hub gets an
// answer from a tiny language model running locally under Ollama, validates it against the allowed actions and hands it
// back as a directive. Nothing here can make the battle depend on the network: no answer, a bad answer or a slow
// answer simply means the standing orders carry on. A rule-based "mock" policy answers the same questions, which keeps
// the game playable, and testable, without a model.
import { SQUAD_ACTS, SOLDIER_ACTS, GENERAL_POSTURES, BUILD_KEYS, BUILDS } from './depth.js';

export const DEFAULT_MODEL = 'hf.co/unsloth/Qwen3-0.6B-GGUF:Q4_K_M';

const ACT_HELP = {
  advance: 'push forward toward the enemy', hold: 'stay put and fight from cover', flank_left: 'circle round the enemy to the left', flank_right: 'circle round the enemy to the right',
  fortify: 'build defences here with the pioneers', fall_back: 'retreat to a defended position', support: 'go and help a squad that is in contact', ambush: 'wait quietly and fire only when the enemy is close', assault: 'attack the nearest enemy-held objective', gather: 'collect wood and scrap for building',
  charge: 'rush the nearest enemy', take_cover: 'get behind the nearest cover', retreat: 'fall back a short way', suppress: 'keep firing at where the enemy is', aid: 'help a wounded friend', follow: 'stay close to the squad leader', scavenge: 'pick up ammunition or supplies', flank: 'move round the enemy',
};
const say = (list) => list.map((a) => `${a}: ${ACT_HELP[a]}`).join('; ');

const squadLine = (f) => {
  const foe = f.foes ? `${f.foes} enemies near, ${f.foeDist ?? '?'} m ${f.foeDir || ''}`.trim() : 'no enemy in sight';
  const obj = f.objective ? `Nearest objective ${f.objective.name} is ${f.objective.owner}, ${f.objective.dist} m away.` : '';
  return `Squad ${f.name} (${f.type}), ${f.alive} of ${f.size} alive, morale ${f.morale}, health ${f.health}, ammo low in ${f.ammoLow}%, fear ${f.fear}%${f.broken ? ', BROKEN' : ''}. ${foe}. ${f.friends} friends within 20 m. Order: ${f.order}. ${obj} Defences nearby: ${f.forts}. Pioneers: ${f.pioneers}. Wood ${f.wood}, scrap ${f.scrap}.`;
};
const soldierLine = (f) => `${f.rank} ${f.name}, a ${f.role}: health ${f.hp}, ammo ${f.ammo}/${f.mags} mags, fear ${f.fear}%, ${f.cover ? 'in cover' : 'in the open'}. ${f.foes ? `${f.foes} enemies and ${f.friends} friends within 14 m, nearest enemy ${f.foeDist} m ${f.foeDir}` : `no enemy near, ${f.friends} friends close`}. Squad morale ${f.squadMorale}. Doing: ${f.task}${f.carrying ? `, carrying ${f.carrying}` : ''}.`;
const generalLine = (f) => `General of side ${f.side + 1}. Tickets ${f.tickets} against ${f.enemyTickets}. Holding ${f.held} of ${f.total} objectives, enemy holds ${f.lost}. Morale ${f.morale}. Posture ${f.posture}. Supply ${f.supply}, wood ${f.wood}, scrap ${f.scrap}, ${f.forts} defences built. Sectors (number, own strength, enemy strength): ${f.lanes.map((l) => `${l[0]}:${l[1]}v${l[2]}`).join(' ')}.`;

// What goes to the model, and the shape of the answer it must give.
export function buildPrompt(req) {
  const short = 'Answer in JSON. "why" is at most eight words.';
  if (req.kind === 'general') {
    const system = `You are the general of one army in a large battle game. Choose a posture (${GENERAL_POSTURES.join(', ')}), one kind of defence to build next (${BUILD_KEYS.join(', ')}, or none) and the sector number that needs attention most. ${short}`;
    const schema = { type: 'object', properties: { posture: { type: 'string', enum: GENERAL_POSTURES }, build: { type: 'string', enum: [...BUILD_KEYS, 'none'] }, focus: { type: 'integer', minimum: 1, maximum: req.allowed.lanes }, why: { type: 'string' } }, required: ['posture', 'build', 'focus', 'why'] };
    return { system, user: generalLine(req.facts), schema };
  }
  if (req.kind === 'soldier') {
    const system = `You control one soldier in a battle game. Choose exactly one action. ${say(SOLDIER_ACTS)}. ${short}`;
    return { system, user: soldierLine(req.facts), schema: { type: 'object', properties: { act: { type: 'string', enum: SOLDIER_ACTS }, why: { type: 'string' } }, required: ['act', 'why'] } };
  }
  const system = `You command one squad of soldiers in a battle game. Choose exactly one action. ${say(SQUAD_ACTS)}. ${short}`;
  return { system, user: squadLine(req.facts), schema: { type: 'object', properties: { act: { type: 'string', enum: SQUAD_ACTS }, why: { type: 'string' } }, required: ['act', 'why'] } };
}

// A rule-based policy that answers the same questions. It is both the offline fallback and the test double.
export function heuristicDecide(req) {
  const f = req.facts;
  if (req.kind === 'general') {
    const ahead = f.held > f.lost, behind = f.tickets < f.enemyTickets - 120;
    const posture = behind && f.lost >= f.held ? 'hold' : ahead && f.morale > 55 ? 'assault' : f.morale < 40 ? 'hold' : 'advance';
    const hot = f.lanes.reduce((a, l) => (l[2] - l[1] > a[1] ? [l[0], l[2] - l[1]] : a), [f.lanes[0]?.[0] || 1, -99])[0];
    const build = f.wood > f.scrap * 1.6 ? 'barricade' : f.scrap > 30 && f.forts < 4 ? 'bunker' : f.forts < 2 ? 'mg_nest' : f.scrap > f.wood * 2 ? 'rampart' : 'none';
    return { posture, build, focus: hot, why: behind ? 'behind on tickets, dig in' : ahead ? 'ahead, keep pressure on' : 'even fight, build and push' };
  }
  if (req.kind === 'soldier') {
    const r = (act, why) => ({ act, why });
    if (f.fear > 70 || f.hp < 25) return r('retreat', 'too hurt to hold');
    if (f.ammo === 0 && f.mags === 0) return r('scavenge', 'out of ammunition');
    if (f.foes > f.friends + 2) return r('take_cover', 'outnumbered here');
    if (f.foeDist !== null && f.foeDist < 9 && f.fear < 40) return r('charge', 'enemy close, press them');
    if (f.foes && !f.cover) return r('take_cover', 'exposed under fire');
    if (f.foes) return r('suppress', 'keep their heads down');
    return r('follow', 'stay with the squad');
  }
  const r = (act, why) => ({ act, why });
  if (f.broken || f.morale < 32) return r('fall_back', 'squad is shaken');
  if (f.foes > f.alive * 1.8) return f.friends > 6 ? r('support', 'outnumbered, need friends') : r('fall_back', 'badly outnumbered');
  if (f.foes && f.foeDist !== null && f.foeDist < 14) return f.type === 'Recon' ? r('ambush', 'let them come close') : r('hold', 'enemy close, use cover');
  if (f.foes && f.alive >= 6 && f.morale > 65) return r(f.foeDir === 'left' ? 'flank_right' : 'flank_left', 'turn their side');
  if (f.ammoLow > 55) return r('fall_back', 'low on ammunition');
  if (f.pioneers && f.forts < 2 && !f.foes) return r('fortify', 'no defences here yet');
  if (f.pioneers && (f.wood < 12 || f.scrap < 10) && !f.foes) return r('gather', 'short of materials');
  if (f.objective && f.objective.owner !== 'ours' && f.morale > 55) return r(f.objective.dist < 60 ? 'assault' : 'advance', 'objective is not ours');
  return r('hold', 'hold the line');
}

const safeJson = (txt) => { if (!txt) return null; try { return JSON.parse(txt); } catch { const m = String(txt).match(/\{[\s\S]*\}/); if (m) { try { return JSON.parse(m[0]); } catch { return null; } } } return null; };
const sanitize = (req, o) => {
  if (!o || typeof o !== 'object') return null; const why = String(o.why ?? '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 14).join(' ').slice(0, 90);
  if (req.kind === 'general') { const res = { posture: GENERAL_POSTURES.includes(o.posture) ? o.posture : null, build: BUILD_KEYS.includes(o.build) ? o.build : null, focus: Number.isInteger(+o.focus) ? +o.focus : null, why }; return res.posture || res.build || res.focus ? res : null; }
  const list = req.kind === 'soldier' ? SOLDIER_ACTS : SQUAD_ACTS; return list.includes(o.act) ? { act: o.act, why } : null;
};

// mode: 'ollama' | 'mock' | 'off'. send(body) -> Promise<response JSON> is injectable for tests.
export function createHub({ mode = 'ollama', model = DEFAULT_MODEL, endpoint = '/llm/chat', concurrency = 2, send = null, timeout = 20000, onUpdate = null } = {}) {
  const stats = { mode, model, sent: 0, done: 0, failed: 0, applied: 0, inflight: 0, totalMs: 0, last: null, error: '' };
  let busy = 0, coolUntil = 0, streak = 0;
  const post = send || (async (body) => { const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeout); try { const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(to); } });
  const ask = async (req) => {
    if (mode === 'mock') return { ...heuristicDecide(req), model: 'rules', ms: 0, mock: true };
    const p = buildPrompt(req), t0 = Date.now();
    const out = await post({ model, stream: false, think: false, keep_alive: '30m', format: p.schema, options: { temperature: 0.35, top_p: 0.9, num_predict: 70, num_ctx: 1024 }, messages: [{ role: 'system', content: p.system }, { role: 'user', content: p.user }] });
    const res = sanitize(req, safeJson(out?.message?.content)); if (!res) throw new Error('unusable answer');
    return { ...res, model, ms: Date.now() - t0 };
  };
  return {
    stats, get mode() { return mode; },
    // Called often. Starts as many requests as there are free slots and hands each answer to the battle when it lands.
    pump(battle) {
      const D = battle.depth; if (!D || !D.llmOn || mode === 'off' || Date.now() < coolUntil) return;
      for (const req of D.poll(Math.max(0, concurrency - busy))) {
        busy++; stats.sent++; stats.inflight = busy;
        ask(req).then((res) => { stats.done++; stats.totalMs += res.ms || 0; stats.last = res; if (D.directive({ kind: req.kind, key: req.key, side: req.side, ...res })) stats.applied++; stats.error = ''; streak = 0; }).catch((e) => { stats.failed++; stats.error = String(e?.message || e); D.fail(req.key); streak++; if (streak >= 3) coolUntil = Date.now() + Math.min(120000, 5000 * 2 ** Math.min(5, streak - 3)); /* back off, never give up: the field adviser stays on for the whole war */ }).finally(() => { busy--; stats.inflight = busy; onUpdate?.(stats); });
      }
    },
  };
}
export { BUILDS };
