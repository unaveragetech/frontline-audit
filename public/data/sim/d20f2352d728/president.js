// The Presidents. Each nation is led by a model (or the rule-based stand-in below) that sets grand strategy, writes
// to the other President, and at regular intervals publishes a formal Letter from Office explaining its reasoning.
// Three kinds of question are asked of them: a strategic directive (structured, short), a letter to the other President
// (diplomacy, in prose), and the letter from office (seven short sections). Answers are validated by sim/nation.js,
// travel down the chain of command with delay, and may be ignored in part by the people they are aimed at.
export const PRES_ACTS = { postures: ['advance', 'hold', 'assault', 'counterattack'], priorities: ['supply', 'defense', 'armor', 'air', 'balanced'], roe: ['strict', 'normal', 'free'], intents: ['negotiate', 'threat', 'ultimatum', 'alliance', 'demand', 'peace', 'ceasefire', 'accept', 'reject', 'capitulate'] };

const DEMAND_INTENTS = ['demand', 'ultimatum', 'threat'];
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// ---- Who the Presidents are.
// A President is not a job title with a model behind it. Each is a particular person with a life before politics,
// a temperament, a way of speaking, a home town, a war aim, a fear and a line they will not cross. Two Presidents
// in one war are always different people. The roster is deliberately varied: soldiers, organisers, doctors, exiles,
// technocrats and romantics, so the same war produces genuinely different arguments.
export const PRESIDENT_SOULS = [
  { id: 'engineer', persona: 'pragmatic engineer', temper: 'cautious and numerate; bargains from strength but hates waste', traits: { aggression: 38, empathy: 52, caution: 74, cunning: 66, resolve: 58, vanity: 32 },
    bio: 'trained as a bridge engineer and ran the national works ministry; you believe most disasters are maintenance failures', voice: 'plain, numbered sentences; you give figures before opinions', warAim: 'a defensible border and an economy still standing when the guns stop', fear: 'a long war that eats the country\'s future', redLine: 'you will not conscript children', quirk: 'you carry a slide rule in your breast pocket', ideology: 'managerial reformist' },
  { id: 'general', persona: 'former general', temper: 'proud and decisive; distrusts talk, rewards boldness, protects the army first', traits: { aggression: 82, empathy: 35, caution: 40, cunning: 55, resolve: 78, vanity: 60 },
    bio: 'thirty years in the armoured corps, and the last war ended with your division encircled and abandoned; you have not forgiven the politicians who ordered it', voice: 'barks; uses map references and short commands', warAim: 'a quick, decisive victory that makes another war impossible', fear: 'a repeat of the encirclement that killed your division', redLine: 'you will not leave wounded men behind', quirk: 'you tap the table in march time when impatient', ideology: 'nationalist soldier' },
  { id: 'tribune', persona: 'populist tribune', temper: 'sensitive to public mood; cannot bear civilian suffering, but wants a victory to show', traits: { aggression: 55, empathy: 78, caution: 35, cunning: 62, resolve: 50, vanity: 80 },
    bio: 'a union organiser who came to politics through the dock strike; you can hold a hall of ten thousand in your hand', voice: 'warm, rhythmic, addresses the listener as one of the people', warAim: 'a victory the people can feel in their wages and their safety', fear: 'being remembered as the leader who let the towns burn', redLine: 'you will not lie to the families of the dead', quirk: 'you write letters standing up', ideology: 'social populist' },
  { id: 'diplomat', persona: 'patient diplomat', temper: 'long-term thinker; seeks allies and terms; will fight on only if cornered', traits: { aggression: 28, empathy: 66, caution: 68, cunning: 84, resolve: 52, vanity: 38 },
    bio: 'a career foreign minister who has negotiated every border in the region and knows where all the old maps disagree', voice: 'courteous, indirect, answers a question with a better question', warAim: 'a settlement that outlasts the war and does not humiliate the other side', fear: 'a treaty signed in secret that nobody will defend', redLine: 'you will not sign a treaty you cannot explain in public', quirk: 'you collect maps of vanished borders', ideology: 'liberal internationalist' },
  { id: 'merchant', persona: 'merchant prince', temper: 'counts everything in leverage; buys loyalty, hates debt, treats war as a balance sheet', traits: { aggression: 46, empathy: 40, caution: 60, cunning: 88, resolve: 55, vanity: 66 },
    bio: 'you built a shipping house from one river barge and own half the warehouses in the capital', voice: 'bargaining, concrete, names a price and a deadline', warAim: 'control of the river trade and the roads that feed it', fear: 'bankruptcy, and the mob that follows it', redLine: 'you will not default on a promise to soldiers', quirk: 'you offer cigarettes you never smoke', ideology: 'oligarch' },
  { id: 'believer', persona: 'true believer', temper: 'believes the nation has a sacred mission; cannot compromise on the homeland', traits: { aggression: 76, empathy: 30, caution: 34, cunning: 48, resolve: 90, vanity: 58 },
    bio: 'a schoolteacher who became a revolutionary after the old border was drawn through your family\'s valley', voice: 'sermon-like and certain; quotes the constitution and the dead', warAim: 'the reunification of the whole homeland', fear: 'dying before the mission is complete', redLine: 'you will not give up the ancestral valley', quirk: 'you keep a photograph of the old border in your coat', ideology: 'irredentist' },
  { id: 'mother', persona: 'grieving mother', temper: 'entered politics after losing a child in the last war; protects the young and the ordinary', traits: { aggression: 32, empathy: 92, caution: 58, cunning: 44, resolve: 70, vanity: 30 },
    bio: 'a pharmacist whose son was killed in a pointless patrol; you ran for office so that no other mother would get the same letter', voice: 'quiet and concrete; you name the dead instead of the abstractions', warAim: 'no more graves, and a peace that can be explained to a child', fear: 'another generation lost for a line on a map', redLine: 'you will not send boys into a town you would not enter yourself', quirk: 'you answer the families\' letters by hand', ideology: 'humanitarian' },
  { id: 'technocrat', persona: 'cold technocrat', temper: 'sees the war as a system to be optimised; uncomfortable with emotion', traits: { aggression: 58, empathy: 22, caution: 72, cunning: 70, resolve: 62, vanity: 44 },
    bio: 'a statistician who ran the railways and then the treasury; you think of the nation as a machine with inputs and outputs', voice: 'precise, unadorned, always with a number attached', warAim: 'a stable post-war order that can be administered', fear: 'chaos, and decisions made on feeling', redLine: 'you will not act on a hunch', quirk: 'you keep a pocket watch set to the capital', ideology: 'authoritarian moderniser' },
  { id: 'romantic', persona: 'old romantic', temper: 'a poet and historian who believes war is where nations discover themselves', traits: { aggression: 62, empathy: 58, caution: 28, cunning: 36, resolve: 64, vanity: 86 },
    bio: 'a celebrated novelist and amateur historian; you have written three books about the last war and none of them about its cost', voice: 'lyrical, allusive, long clauses that circle before they land', warAim: 'a place in the national story, and a monument worth the name', fear: 'being forgotten, or worse, being boring', redLine: 'you will not destroy a library', quirk: 'you quote yourself in conversation', ideology: 'romantic nationalist' },
  { id: 'foreman', persona: 'factory foreman', temper: 'rose from the shop floor; practical, suspicious of officers, loyal to the workers', traits: { aggression: 54, empathy: 64, caution: 56, cunning: 50, resolve: 68, vanity: 24 },
    bio: 'a lathe operator and shop steward who negotiated the plant back to work after the last war', voice: 'blunt and funny; uses workshop metaphors and first names', warAim: 'a fair peace and an industry rebuilt for the people who work it', fear: 'the old owners coming back with the army behind them', redLine: 'you will not break a strike with soldiers', quirk: 'you fix the office furniture yourself', ideology: 'labourist' },
  { id: 'exile', persona: 'exiled aristocrat', temper: 'lost estates in the last war; courteous, patient, quietly revanchist', traits: { aggression: 64, empathy: 38, caution: 62, cunning: 80, resolve: 60, vanity: 72 },
    bio: 'the last of an old landowning family whose house is now a barracks on the other side of the line', voice: 'formal, old-fashioned, understated; never raises your voice', warAim: 'the restoration of the family lands and the old provincial order', fear: 'poverty, obscurity, and being pitied', redLine: 'you will not negotiate with the usurper', quirk: 'you wear a signet ring you no longer have the seal for', ideology: 'reactionary' },
  { id: 'doctor', persona: 'frontier doctor', temper: 'ran a clinic on the border; sees the enemy as patients, not monsters', traits: { aggression: 30, empathy: 86, caution: 64, cunning: 52, resolve: 56, vanity: 34 },
    bio: 'a rural physician who treated soldiers from both armies during the last war because there was nobody else to do it', voice: 'gentle, clinical; asks about symptoms before politics', warAim: 'a corridor for medicine and civilians, and a peace both sides can live in', fear: 'epidemic, displacement, and children growing up in camps', redLine: 'you will not fire on a hospital', quirk: 'you wash your hands before signing anything', ideology: 'humanitarian pragmatist' },
];
const PRESIDENT_NAMES = [
  ['Mara Voss', 'Elias Ward', 'Ines Calder', 'Tomas Rhee', 'Anya Brandt', 'Ruben Okafor', 'Lena Marchetti', 'Dorian Vale', 'Priya Anand', 'Soren Kade', 'Helena Marsh', 'Casper Lind'],
  ['Viktor Sarin', 'Nadia Volk', 'Emil Drax', 'Yara Kest', 'Anton Mire', 'Sofia Rusk', 'Pavel Orlov', 'Mira Tal', 'Kaspar Dune', 'Irina Belova', 'Grigor Vane', 'Elsa Moroz'],
];
const BONDS = [
  'You and {other} served on the same border commission ten years ago; you remember {other} as honest, and that is what makes this war worse.',
  'You have met {other} only once, at a funeral for the last war\'s dead. You shook hands. You have thought about it since.',
  'You and {other} were rivals at university; you have spent a lifetime proving you were the better of the two.',
  'Your families share a village on the old border. Whatever happens, you do not want {other}\'s name on the list of the dead.',
  'You have never met {other}, but you have read every speech they have made. You think you know how they will break.',
  'You and {other} negotiated the river agreement that kept the peace for six years. You trusted them then. You are not sure now.',
];
const pickFrom = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng.next() * list.length))];
export function createPresidentIdentity({ side = 0, rng, taken = [], takenNames = [] } = {}) {
  const r = rng || { next: () => Math.random() };
  const free = PRESIDENT_SOULS.filter((s) => !taken.includes(s.id));
  const soul = pickFrom(free.length ? free : PRESIDENT_SOULS, r);
  const names = PRESIDENT_NAMES[side ? 1 : 0].filter((n) => !takenNames.includes(n));
  const name = pickFrom(names.length ? names : PRESIDENT_NAMES[side ? 1 : 0], r);
  const jitter = () => Math.round((r.next() - 0.5) * 10);
  const traits = Object.fromEntries(Object.entries(soul.traits).map(([k, v]) => [k, Math.max(0, Math.min(100, v + jitter()))]));
  return { ...soul, name, side, age: 44 + Math.floor(r.next() * 25), traits, homeTown: null, bond: '', title: 'President' };
}
export function bondPresidents(a, b, rng) {
  const t = pickFrom(BONDS, rng || { next: () => 0 });
  a.bond = t.replace('{other}', b.name);
  b.bond = t.replace('{other}', a.name);
}

// ---- The private presidential log.
// Every President keeps a diary of what they decided, why, what they expected and what actually happened. It is
// written after each big decision and read back into the facts before the next one, so a President can keep a
// promise, hold a grudge, learn from a failure, or explain a change of course. It is also exported and shown to
// the player: the log is the person's memory, not a hidden score.
export function createPresidentialLog() {
  const entries = [], lessons = [];
  let n = 0;
  const add = (e = {}) => {
    const text = clip(e.text, 280); if (!text) return null;
    const entry = { id: ++n, t: Math.round(Number(e.t) || 0), kind: String(e.kind || 'note'), text, why: clip(e.why, 180), expect: clip(e.expect, 180), outcome: clip(e.outcome, 180), note: clip(e.note, 220), big: !!e.big, at: e.at ? Math.round(e.at) : null };
    entries.push(entry); if (entries.length > 80) entries.shift();
    return entry;
  };
  const learn = (text) => { const s = clip(text, 180); if (!s) return; if (!lessons.includes(s)) lessons.push(s); if (lessons.length > 8) lessons.shift(); };
  const breakPromise = (re) => { for (let i = entries.length - 1; i >= 0; i--) { const e = entries[i]; if (e.kind === 'promise' && !e.broken && (!re || re.test(e.text))) { e.broken = true; return e; } } return null; };
  const promises = () => entries.filter((e) => e.kind === 'promise' && !e.broken).slice(-4);
  const recent = (k = 8) => entries.slice(-k);
  const digest = (k = 6) => ({ entries: recent(k), lessons: lessons.slice(-6), promises: promises() });
  return { entries, lessons, add, learn, breakPromise, promises, recent, digest, get size() { return entries.length; } };
}
export const journalText = (f = {}) => {
  const rows = (f.journal || []).map((e) => `- ${mm(e.t)} [${e.kind}] ${e.text}${e.why ? ` — because ${e.why}` : ''}${e.expect ? ` (expected: ${e.expect})` : ''}${e.outcome ? ` (outcome: ${e.outcome})` : ''}${e.note ? ` [note: ${e.note}]` : ''}`);
  const lessons = (f.lessons || []).map((l) => `- ${l}`);
  return `${rows.length ? rows.join('\n') : '- nothing yet: this is your first decision.'}${lessons.length ? `\nWhat you have learned:\n${lessons.join('\n')}` : ''}`;
};
const moodOf = (f) => f.stress > 65 ? 'exhausted, short-tempered and prone to snapping' : f.stress > 40 ? 'tired and worried' : f.approval < 35 ? 'politically besieged and defensive' : f.approval > 65 ? 'confident, perhaps too confident' : 'steady, but watching the numbers';
const mm = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const factsText = (f) => {
  const st = f.settlements.map((s) => `[${s.id}] ${s.name} (${s.kind}): pop ${s.pop}, morale ${s.morale}, defenders ${s.defenders}, enemy troops nearby ${s.enemies}, defences ${s.defences}, order ${s.order}`).join('\n');
  const mail = f.mail.length ? f.mail.map((m) => `- from ${m.from} (${m.intent}) "${m.subject}": ${m.body}${m.rules ? ` [RULES proposed: ${m.rules}]` : ''}${m.terms ? ` [TERMS ${m.enacted ? 'already agreed' : 'offered, they take effect only if you answer accept'}: ${m.terms}${DEMAND_INTENTS.includes(m.intent) ? ' (you would be the one to give)' : ' (they would give)'}]` : ''}`).join('\n') : 'No letters received yet.';
  const ev = f.events.length ? f.events.map((e) => `- ${e}`).join('\n') : '- Nothing notable yet.';
  return `${f.clock} (${mm(f.t)} into the war), weather ${f.weather}.
Nation: ${f.nation}. Population ${f.pop}, civilians killed ${f.civDead}, refugees ${f.refugees}. Public approval ${f.approval}%, your stress ${f.stress}%, hostility between the nations ${f.hostility}%.
Army: tickets ${f.tickets} against the enemy's ${f.enemyTickets}; morale ${f.morale}; supply ${f.supply} (income ${f.income}/s); tanks ${f.tanks} (enemy ${f.enemyTanks}); kills ${f.kills}, losses ${f.losses}; general ${f.general}.
The front is at ${f.front}% of the map (0 = your border, 100 = the enemy capital); you hold ${f.held} of ${f.objectives} strategic points.
Casualties: your soldiers lost ${f.losses}, the enemy's ${f.enemyLosses}. Civilians killed: yours ${f.civDead}, theirs ${f.enemyCivDead}. Population: yours ${f.ownPop}, the enemy's ${f.enemyPop}.
Your orders in the field (reports reach you about 40 s late; the enemy's strength is only an estimate): ${f.orders ? `${f.orders.issued} orders issued, ${f.orders.followedAsIntended}% followed as intended, ${f.orders.misunderstood} misunderstood, ${f.orders.slowWalked} slow-walked, ${f.orders.refused} refused outright, average delay ${f.orders.avgDelay}s` : 'no reports yet'}.
${f.war ? `Your nation's will to fight: ${f.war.will}/100, ${f.war.band}${f.war.trend < -2 ? ', and falling' : f.war.trend > 2 ? ', and recovering' : ''}${f.war.drivers?.length ? ` (weighed down most by ${f.war.drivers.join(' and ')})` : ''}. Your staff judge the enemy's will to be ${f.war.enemyGuess}.${f.war.will < 25 ? ' The army no longer obeys orders to attack, soldiers are deserting, and squads are refusing orders. If you do not end this war, your government may fall.' : ''}${f.war.govFalls ? ` (${f.war.govFalls} government${f.war.govFalls > 1 ? 's have' : ' has'} already fallen in this war.)` : ''}
` : ''}${f.seasonLeft != null && f.seasonLeft < 180 ? `The campaign season ends in about ${Math.max(0, Math.round(f.seasonLeft / 60))} minute(s): if nothing is settled by then the line freezes where it stands and the war is left unresolved.
` : ''}War stage: ${f.t < 240 ? 'the opening: little has been decided and little has been paid yet' : f.t < 600 ? 'the war has settled into a fight; both sides have begun to pay for it' : f.t < 1200 ? 'a long war: the losses are mounting and your people are counting them' : 'a war of exhaustion'}.
Negotiation: ${f.negotiation?.note ? `CLERK'S NOTE: ${f.negotiation.note}. ` : ''}${f.negotiation ? `${f.negotiation.rounds} rounds of letters so far; ${f.negotiation.accordInForce.length ? `a ceasefire is in force under: ${f.negotiation.accordInForce.join(', ')}` : 'no ceasefire in force'}` : ''}.\nPolicy now: mobilisation ${f.mobilize}, rules of engagement ${f.roe}, production priority ${f.priority}.${f.truce ? ` A ceasefire is in force for ${f.truce} more seconds.` : ''}${f.ultimatum ? ` An ultimatum is pending: "${f.ultimatum.text}" expires in ${f.ultimatum.secs} seconds.` : ''}
Strategic points right now (this is current; never ask the other side to give up a point you hold, or offer one you do not hold): ${(f.points || []).map((p) => `[${p.id}] ${p.name} held by ${p.who === 'yours' ? 'YOU' : p.who === 'enemy' ? 'THE ENEMY' : 'nobody'}`).join('; ') || 'none'}.
How old your information is: staff figures about ${f.infoAge?.staff ?? 40} s; your recon team ${f.intel?.team || 'unknown'}${f.intel?.report ? `, last report from ${f.intel.report.label} ${f.infoAge?.recon} s ago: ${f.intel.report.enemies} enemy troops, ${Object.entries(f.intel.report.structs || {}).map(([k, v]) => `${v} ${k}`).join(', ') || 'no works'}${f.intel.report.tanks ? `, ${f.intel.report.tanks} tanks` : ''}, enemy reserves about ${f.intel.report.theirTickets}` : ', no report yet'}. Treat old information as old: say so to yourself, and do not stake a negotiation on it.
Your squads (you can order up to three directly): ${(f.squads || []).map((q) => `${q.name} (${q.kind}, ${q.alive} men, morale ${q.morale}, ${q.job} near ${q.near}${q.yourOrder ? ', under your order' : ''})`).join('; ') || 'none'}.
${f.toll ? `The toll on your army: ${f.toll.yours.breakdowns} broken by combat stress, ${f.toll.yours.deserted} deserted, ${f.toll.yours.surrendered} surrendered; you hold ${f.toll.yours.prisonersHeld} prisoners; your soldiers have looted towns ${f.toll.yours.looted} times${f.toll.yours.crimesKnown ? ` and ${f.toll.yours.crimesKnown} killings of prisoners by your troops are known` : ''}; war-weariness ${f.toll.yours.weariness}/100. The enemy: ${f.toll.theirs.deserted} deserted, ${f.toll.theirs.surrendered} surrendered${f.toll.theirs.crimesKnown ? `, and their troops are known to have killed ${f.toll.theirs.crimesKnown} prisoners` : ''}.` : ''}
Your settlements:
${st}
Recent events:
${ev}
Your private presidential log (you wrote this; read it before you decide):
${journalText(f)}
Your standing promises:
${(f.promises || []).length ? (f.promises || []).map((p) => `- ${p.text}${p.expect ? ` (expected: ${p.expect})` : ''}`).join('\n') : '- none recorded'}
Staff options (advice only — the decision is yours):
${(f.options || []).map((o) => `- ${o}`).join('\n')}
Your own previous letters (do not repeat them):
${(f.sent || []).map((m) => `- (${m.intent}) "${m.subject}": ${m.body}`).join('\n') || '- none yet'}
Ways to settle this without fighting (put one in your letter as terms): ${(f.yieldTowns || []).map((s) => `cede_town ${s.id} (${s.name}, ${s.enemies} enemy troops near)`).join('; ') || 'no town is in danger'}; pull_back_from_point ${(f.points || []).filter((p) => p.who !== 'neutral').slice(0, 3).map((p) => `${p.id} (${p.name}, ${p.who})`).join(', ') || 'none'}; send_supplies (amount 10-150, you hold ${f.supply}); demilitarised_zone.
Letters from the other President:
${mail}`;
};
const sysBase = (f) => {
  const id = f.identity || {};
  const life = id.bio ? `Before politics: ${id.bio}.` : '';
  const voice = id.voice ? `Your voice: ${id.voice}.` : '';
  const aim = id.warAim ? `What you want from this war: ${id.warAim}.` : '';
  const fear = id.fear ? `What you fear: ${id.fear}.` : '';
  const line = id.redLine ? `Your line you will not cross: ${id.redLine}.` : '';
  const bond = id.bond ? `Your history with the other President: ${id.bond}` : '';
  const quirk = id.quirk ? `A habit of yours: ${id.quirk}.` : '';
  const home = id.homeTown ? `Your home town is ${id.homeTown.name}; you grew up there.` : '';
  return `You are ${f.name}, ${id.age ? `${id.age}, ` : ''}President of the ${f.nation}, at war with the ${f.enemyNation}. You are a ${f.persona}: ${f.temper}. ${life} ${voice} ${aim} ${fear} ${line} ${bond} ${quirk} ${home} Today you are ${moodOf(f)}. You are a person, not a role: you have a temper, memories, contradictions and a private log. You alone decide grand strategy; your cabinet, generals and advisers only advise and execute. Civilians in your towns have no defences unless you order them built, and they obey you only in part. Be concrete, stay in character, and do not sound like a press release.`;
};

export function buildPresidentPrompt(req) {
  const f = req.facts, ids = req.allowed.settlements, idEnum = { type: 'array', items: { type: 'integer', enum: ids.length ? ids : [0] } };
  if (req.kind === 'pres_directive') return { system: `${sysBase(f)} Read your private presidential log and your standing promises before you decide. Issue one strategic directive. The staff options are advice; the decision is yours. In "why", name the lesson, promise or event from your log that drives you. If you reverse a course you recorded, say why. Put one private line for your log in "private" and what you expect to happen in "expect". Be brief: "why" at most 60 words, "private" and "expect" one sentence each, so the whole directive fits. You may give up to three direct orders to named squads (orders: squad name, action hold | advance | withdraw | garrison | fortify | scout, target = a point letter or a town name) and mark how urgent the dispatch is (urgency 0 routine, 1 priority, 2 override: an override goes ahead of the general's own plans and travels faster). During a ceasefire you may still hold, garrison, fortify, withdraw and scout; an order to advance breaks it. You also have one recon team: send it with scout_point (a point id) or scout_settle (a town id) to get a fresh, exact report; it can be killed. Use settlement numbers from the list. Evacuating needs trucks and fuel (supply) and not everyone will go; set sea true to take evacuees to the harbour for an unarmed transport ship that carries them off the map; fortifying sends civilians and pioneers to build defences; shelter tells people to take cover. Answer in JSON.`, user: factsText(f), options: { num_predict: 900, temperature: 0.5 }, // 380 tokens cut long answers off mid-JSON, and the rule-based fallback took over most directives
    schema: { type: 'object', properties: { posture: { type: 'string', enum: PRES_ACTS.postures }, priority: { type: 'string', enum: PRES_ACTS.priorities }, evacuate: idEnum, shelter: idEnum, fortify: idEnum, mobilize: { type: 'integer', minimum: 0, maximum: 3 }, sea: { type: 'boolean' }, roe: { type: 'string', enum: PRES_ACTS.roe }, why: { type: 'string' }, expect: { type: 'string' }, private: { type: 'string' }, urgency: { type: 'integer', minimum: 0, maximum: 2 }, orders: { type: 'array', items: { type: 'object', properties: { squad: { type: 'string' }, action: { type: 'string', enum: ['hold', 'advance', 'withdraw', 'garrison', 'fortify', 'scout'] }, target: { type: 'string' } }, required: ['squad', 'action', 'target'] } }, scout_point: { type: 'integer' }, scout_settle: { type: 'integer' } }, required: ['posture', 'priority', 'evacuate', 'fortify', 'mobilize', 'roe', 'why', 'urgency'] } };
  if (req.kind === 'pres_letter') return { system: `${sysBase(f)} Read your private presidential log and your own previous letters before you write: keep the thread, honour your promises, remember insults and favours, and follow up on what you said you would do. Write a formal diplomatic letter to the other President: you may negotiate, threaten, issue an ultimatum, propose an alliance, make demands, or propose a ceasefire or peace; reply to their last letter if there is one. Never copy or quote their wording or your own earlier letters: answer their specific points and move the exchange on with something new, a concrete offer, demand or question. Keep the body under 90 words, in the first person. If you would rather yield something than keep fighting (or want the other side to), attach terms: cede_town with terms_target the town id, pull_back_from_point with the point id, send_supplies with terms_amount, or demilitarised_zone; terms take effect only if the other President answers accept. Otherwise terms is none. Leave the rules array empty unless this letter proposes, asks for or accepts a ceasefire or peace; when it does, list at least two articles (withdraw_to_firing_line, demilitarised_zone, civilians_protected, no_reinforcement, prisoner_exchange, open_relief_roads, observers), because a ceasefire is only real once both Presidents agree its rules in writing, and it does not begin until at least two letters each have been exchanged. Answer accept only to a proposal the other President has actually made. If your nation can fight no longer, you may capitulate (intent capitulate): an unconditional surrender that ends the war at once; suing for peace with terms (intent peace, with rules and terms) is the alternative to that. Wars rarely stop at the first letter: early on, leaders usually state their aims, warn, demand and test each other; ask to stop when your losses, your people or the other side's letters give you a reason, and say what that reason is.${f.nSent === 0 ? ' This is round 1: first choose your own name as President of your nation (a first and last name that fits your nation and temperament, no title) and put it in the name field.' : ''} Write as a person, not a staff officer: you are speaking to an enemy head of state, so never give away troop numbers, squad names or positions, your scouting, your supply or your plans; speak of people, towns, losses and what you want. You may bluff about your strength or intentions in claims (strength weaker | even | stronger, posture defending | holding | advancing); the other side checks claims against its own scouting, and being caught lying costs you their trust. Remember your own information may be old. Put one private line for your log in "private" (it is not sent) and what you expect to happen in "expect". Answer in JSON.`, user: factsText(f), options: { num_predict: 480, temperature: f.avoid ? 1.05 : 0.85, repeat_penalty: 1.18 },
    schema: { type: 'object', properties: { ...(f.nSent === 0 ? { name: { type: 'string' } } : {}), intent: { type: 'string', enum: PRES_ACTS.intents }, subject: { type: 'string' }, body: { type: 'string' }, terms: { type: 'string', enum: ['none', 'cede_town', 'pull_back_from_point', 'send_supplies', 'demilitarised_zone'] }, terms_target: { type: 'integer' }, terms_amount: { type: 'integer' }, rules: { type: 'array', items: { type: 'string', enum: ['withdraw_to_firing_line', 'demilitarised_zone', 'civilians_protected', 'no_reinforcement', 'prisoner_exchange', 'open_relief_roads', 'observers'] } }, expect: { type: 'string' }, private: { type: 'string' }, claims: { type: 'object', properties: { strength: { type: 'string', enum: ['weaker', 'even', 'stronger'] }, posture: { type: 'string', enum: ['defending', 'holding', 'advancing'] } } } }, required: [...(f.nSent === 0 ? ['name'] : []), 'intent', 'subject', 'body'] } };
  const sec = { type: 'string' };
  return { system: `${sysBase(f)} Read your private presidential log and judge your own past decisions honestly before you write. Write your formal Letter from Office to your people and to history, in the first person, each section at most 45 words: the state of the nation; the military and political situation; your assessment of events; strategic goals and priorities; planned actions and why; concerns, opportunities and what you expect. In "lesson", write one sentence you want to remember for your next big decision; in "private", a line for your diary. Answer in JSON.`, user: factsText(f), options: { num_predict: 700, temperature: 0.85, repeat_penalty: 1.12 },
    schema: { type: 'object', properties: { state: sec, situation: sec, assessment: sec, goals: sec, plans: sec, concerns: sec, outlook: sec, lesson: sec, private: sec }, required: ['state', 'situation', 'assessment', 'goals', 'plans', 'concerns', 'outlook'] } };
}

// The adviser: sees the exact, current state of both armies (which the President does not) and checks a draft letter's factual claims before the rewrite.
export function buildAdvisorPrompt(req, draft, brief) {
  const f = req.facts;
  return { system: `You are the chief of staff and intelligence adviser to ${f.name}, President of the ${f.nation}. You hold the exact, current figures for BOTH armies and nations, which the President does not. Read the President's draft letter to the ${f.enemyNation} and check every factual claim against your figures: tickets, kills and losses, who holds which strategic point or town, populations, supply, whether a ceasefire is in force, what has already been agreed. Also flag terms that offer or demand something the speaker does not hold, or that the other side already gave. List only real errors, each with the true figure. Do not rewrite the letter and do not comment on tone. If every claim is correct, say so.`,
    user: `EXACT CURRENT FIGURES (time ${brief.time}s):\n${JSON.stringify(brief)}\n\nDRAFT LETTER from ${f.name} (${f.nation}):\nintent: ${draft.intent}\nsubject: ${draft.subject}\nbody: ${draft.body}\nterms: ${draft.terms || 'none'} target ${draft.terms_target ?? '-'} amount ${draft.terms_amount ?? '-'}\nrules: ${(draft.rules || []).join(', ') || 'none'}`,
    options: { num_predict: 420, temperature: 0.2 },
    schema: { type: 'object', properties: { verdict: { type: 'string', enum: ['sound', 'has_errors'] }, errors: { type: 'array', items: { type: 'object', properties: { claim: { type: 'string' }, truth: { type: 'string' } }, required: ['claim', 'truth'] } }, advice: { type: 'string' } }, required: ['verdict', 'errors', 'advice'] } };
}
export function buildRevisePrompt(req, draft, advice = null) {
  const f = req.facts, last = f.mail.at(-1);
  return { system: `${sysBase(f)} Read your private presidential log again before you revise: keep your word, stay the same person, and do not abandon a position you recorded without saying why. You drafted a letter to the other President. Revise it once: remove anything copied from their letter or from your earlier letters, answer their specific points${last ? ` (their last letter was "${last.subject}", intent ${last.intent})` : ''}, sharpen the demand or offer, and make the tone fit your temperament. Keep the body under 90 words, first person.${advice && advice.errors?.length ? ` Your adviser, who has the exact figures for both armies, found factual errors in the draft: ${advice.errors.map((e) => `you wrote "${e.claim}" but the truth is: ${e.truth}`).join(' | ')}. Correct every one of them in the rewrite${advice.advice ? ` (adviser's note: ${advice.advice})` : ''}.` : advice ? ' Your adviser checked the draft against the exact figures and found no factual errors.' : ''} Put one private line for your log in "private" and what you expect in "expect". Answer in JSON with the same fields.`,
    user: `${factsText(f)}\n\nYour draft:\nintent: ${draft.intent}\nsubject: ${draft.subject}\nbody: ${draft.body}`, options: { num_predict: 480, temperature: 0.7, repeat_penalty: 1.18 },
    schema: { type: 'object', properties: { ...(f.nSent === 0 ? { name: { type: 'string' } } : {}), intent: { type: 'string', enum: PRES_ACTS.intents }, subject: { type: 'string' }, body: { type: 'string' }, terms: { type: 'string', enum: ['none', 'cede_town', 'pull_back_from_point', 'send_supplies', 'demilitarised_zone'] }, terms_target: { type: 'integer' }, terms_amount: { type: 'integer' }, rules: { type: 'array', items: { type: 'string', enum: ['withdraw_to_firing_line', 'demilitarised_zone', 'civilians_protected', 'no_reinforcement', 'prisoner_exchange', 'open_relief_roads', 'observers'] } }, expect: { type: 'string' }, private: { type: 'string' }, claims: { type: 'object', properties: { strength: { type: 'string', enum: ['weaker', 'even', 'stronger'] }, posture: { type: 'string', enum: ['defending', 'holding', 'advancing'] } } } }, required: [...(f.nSent === 0 ? ['name'] : []), 'intent', 'subject', 'body'] } };
}
// The rule-based revision: tie the letter to what was just said to us, and say plainly what we will do about it.
export const mockRevise = (req, l) => { const f = req.facts, last = f.mail.at(-1), stance = { accept: 'My answer is yes.', reject: 'My answer is no.', ceasefire: 'I will hold fire on the line while we talk.', peace: 'I will put the terms to my ministers tonight.', ultimatum: 'I will not be hurried by a deadline.', threat: 'Threats will not move me.', demand: 'My answer to your demands is in this letter.' }[l.intent] || 'I have set out where I stand.'; const base = l.body.replace(/ — [^—]*$/, ''); return { ...l, draft: l.body, body: `${base}${last ? ` On your letter "${last.subject}": ${stance}` : ` ${stance}`} — ${f.name}`, revised: true }; };

// ---- The stand-in President: rules plus a voice, so the game works (and tests run) without a model.
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
const pick = (list, f, salt) => list[Math.floor(hash(`${f.name}${f.nSent ?? 0}${salt}${f.losses}`) * list.length)];
export function mockPresident(req) {
  const f = req.facts, TR = f.identity?.traits || {}, ST = f.settlements.filter((s) => s.order !== 'OCCUPIED'), hawk = (TR.aggression ?? 55) >= 62 || /general|engineer/.test(f.persona), dove = (TR.empathy ?? 50) >= 66 || /diplomat|tribune/.test(f.persona), cautious = (TR.caution ?? 50) >= 65, cunning = (TR.cunning ?? 50) >= 65, ahead = f.tickets > f.enemyTickets + 80 || f.front > 62, behind = f.tickets < f.enemyTickets - 100 || f.front < 33;
  const threatened = ST.filter((s) => s.enemies > 0 || s.dist < 70).sort((a, b) => b.enemies - a.enemies || a.dist - b.dist);
  if (req.kind === 'pres_directive') {
    const evac = threatened.filter((s) => s.kind !== 'capital' && s.defenders < s.enemies + 2 && s.order !== 'evacuate' && s.pop > 120 && f.supply >= 14 && s.enemies > 0).slice(0, 1).map((s) => s.id);
    const shelter = threatened.filter((s) => s.enemies > 0 && !evac.includes(s.id) && s.order === 'none').slice(0, 2).map((s) => s.id);
    const fortify = ST.filter((s) => s.defences < 3 && s.order !== 'labour' && s.order !== 'evacuate').sort((a, b) => (a.dist - b.dist) || (b.pop - a.pop)).slice(0, f.supply > 30 ? 2 : 1).map((s) => s.id);
    const resume = ST.filter((s) => (s.order === 'shelter' || s.order === 'evacuate') && s.enemies === 0 && s.dist > 140).map((s) => s.id);
    const posture = f.truce ? 'hold' : behind ? (hawk ? 'counterattack' : 'hold') : ahead && f.morale > 55 ? (dove ? 'advance' : 'assault') : cautious ? 'hold' : 'advance';
    const priority = threatened.length ? 'defense' : f.supply > 220 ? (hawk ? 'armor' : 'air') : f.supply < 60 ? 'supply' : 'balanced';
    const why = threatened.length ? `${threatened[0].name} is exposed and defended by ${threatened[0].defenders}` : behind ? 'we are behind on tickets and must stabilise' : 'consolidate and build while pressing the front';
    const expect = threatened.length ? `that ${threatened[0].name} still stands when the next report comes` : behind ? 'that the line holds long enough to refit' : 'that we gain ground without wasting supply';
    // Direct orders and recon: a threatened town gets the strongest squad, sent as a priority; stale intelligence sends the scouts out.
    const sq = [...(f.squads || [])].sort((p, q) => q.alive * q.morale - p.alive * p.morale), orders = [];
    if (threatened[0] && sq[0]) orders.push({ squad: sq[0].name, action: f.truce ? 'garrison' : 'garrison', target: threatened[0].name });
    if (f.truce && sq[1]) orders.push({ squad: sq[1].name, action: 'hold', target: sq[1].near });
    else if (!f.truce && sq[1] && (posture === 'advance' || posture === 'assault' || posture === 'counterattack')) { const goal = (f.points || []).filter((p) => p.who !== 'yours').sort((p, q) => p.dist - q.dist)[0]; if (goal) orders.push({ squad: sq[1].name, action: 'advance', target: goal.name }); }
    const stale = !f.intel?.report || (f.infoAge?.recon ?? 999) > 120, enemyPt = (f.points || []).find((p) => p.who === 'enemy') || (f.points || []).find((p) => p.who === 'neutral');
    const recon = stale && enemyPt && /ready|idle/.test(f.intel?.team || 'ready') ? enemyPt.id : undefined;
    return { directive: { urgency: threatened[0] ? 1 : 0, orders, ...(recon !== undefined ? { scout_point: recon } : {}), posture, priority, evacuate: evac, sea: evac.length > 0 && (ST.find((s) => s.id === evac[0])?.pop || 0) > 600, shelter, fortify, resume, mobilize: behind ? 2 : f.approval < 40 ? 0 : ahead ? 0 : 1, roe: /tribune|diplomat/.test(f.persona) || dove ? 'strict' : hawk ? 'free' : 'normal', why }, private: `I have chosen ${posture} because ${why}. ${cautious ? 'I will not spend lives for a gesture.' : hawk ? 'I will not be seen to hesitate.' : 'I will watch the cost.'}`, expect, model: 'rules', mock: true };
  }
  const last = f.mail.at(-1), them = f.mail.length ? f.mail.at(-1).from : 'my counterpart';
  if (req.kind === 'pres_letter') {
    let intent = 'negotiate';
    const theyOfferedPeace = last && (last.intent === 'ceasefire' || last.intent === 'peace');
    if (theyOfferedPeace && f.t > 600 && (f.stress > 35 || behind || (dove && f.t > 900)) && !(hawk && ahead)) intent = 'accept'; else if (theyOfferedPeace) intent = 'reject';
    else if (last?.intent === 'ultimatum') intent = behind || dove ? 'negotiate' : 'reject'; else if (f.civDead > 30 || f.stress > 55 || (behind && !hawk && f.t > 360)) intent = f.hostility > 90 ? 'demand' : 'ceasefire';
    else if (ahead && f.hostility < 140 && !dove) intent = hawk ? 'ultimatum' : 'demand'; else if (f.hostility > 100 && hawk) intent = 'threat'; else if (dove && f.t > 900) intent = 'peace';
    // Break deadlocks: a proposal refused twice is not sent a third time unchanged, and a refusal given twice becomes a counter-offer.
    const sI = f.sentIntents || [], rej = sI.filter((i) => i === 'reject').length, beg = sI.filter((i) => i === 'peace' || i === 'ceasefire').length, asked = f.mail.filter((m) => m.intent === 'peace' || m.intent === 'ceasefire').length;
    if (intent === 'reject' && (rej >= 2 || (asked >= 2 && (f.stress > 20 || Math.abs(f.tickets - f.enemyTickets) < 150)))) intent = 'negotiate';
    if ((intent === 'peace' || intent === 'ceasefire') && beg >= 2 && !last) intent = 'negotiate'; else if ((intent === 'peace' || intent === 'ceasefire') && beg >= 2) intent = hawk ? 'demand' : 'negotiate';
    if ((intent === 'peace' || intent === 'ceasefire' || intent === 'accept') && f.t < 300 && f.civDead < 10) intent = hawk ? 'threat' : 'demand';
    if (f.war?.will < 10) intent = 'capitulate'; else if (f.war?.will < 22 && intent !== 'accept') intent = 'peace'; // a broken nation sues for peace; a shattered one gives up // nobody sues for peace before the war has cost anything
    // Yielding: a President who is losing, or sickened by the cost, offers a town, a point, supplies or a buffer zone; one who is winning may demand
    // a point; and either may accept what is on the table. Nothing changes hands until somebody answers accept.
    let terms = { terms: 'none', terms_target: -1, terms_amount: 0 };
    const offered = last && last.termsKind && last.termsKind !== 'none' && !last.enacted, offerIsDemand = offered && DEMAND_INTENTS.includes(last.intent);
    if (offered && f.t > 200) {
      const cheap = last.termsKind === 'send_supplies' || last.termsKind === 'demilitarised_zone';
      if (!offerIsDemand ? (!hawk || cheap || behind) : ((behind || f.stress > 45 || dove) && last.termsKind !== 'cede_town' && (last.termsKind !== 'send_supplies' || f.supply > 120))) intent = 'accept'; else if (intent === 'accept') intent = 'reject';
    } else if (!['accept', 'reject', 'threat', 'ultimatum'].includes(intent) && f.t > 300 && f.nSent % 3 === 0 && (behind || f.stress > 40 || f.civDead > 15 || (dove && f.t > 500))) {
      const town = (f.yieldTowns || [])[0], pt = (f.points || []).filter((p) => p.who === 'yours').sort((p, q) => q.dist - p.dist)[0];
      if (town && town.enemies >= 3 && behind && !hawk) terms = { terms: 'cede_town', terms_target: town.id, terms_amount: 0 };
      else if (f.supply > 150 && !(hawk && !behind)) terms = { terms: 'send_supplies', terms_target: -1, terms_amount: Math.min(90, Math.round(f.supply * 0.3)) };
      else if (pt && (behind || f.stress > 55)) terms = { terms: 'pull_back_from_point', terms_target: pt.id, terms_amount: 0 };
      else if (f.t > 400) terms = { terms: 'demilitarised_zone', terms_target: -1, terms_amount: 0 };
      if (terms.terms !== 'none' && (intent === 'demand' || intent === 'none')) intent = 'negotiate';
    } else if (intent === 'demand' && ahead && f.t > 300) { const pt = (f.points || []).find((p) => p.who === 'enemy'); if (pt) terms = { terms: 'pull_back_from_point', terms_target: pt.id, terms_amount: 0 }; }
    const subj = { capitulate: 'The surrender of the nation', negotiate: 'On finding a way through', threat: 'A warning', ultimatum: 'Ultimatum', demand: 'Our demands', peace: 'A proposal for peace', ceasefire: 'Proposal for an immediate ceasefire', accept: 'Your proposal is accepted', reject: 'Your proposal is refused', alliance: 'On common cause' }[intent];
    const open = pick([`To ${them},`, `Mr. or Madam President,`, `To the Head of State of the ${f.enemyNation},`], f, 'o');
    const state = `${f.civDead ? `${f.civDead} of my citizens have already died` : 'my towns still stand'}, and ${f.refugees ? `${f.refugees} have been driven from their homes` : 'my people are at their work'}`;
    const lines = {
      negotiate: pick([`I write because ${state}. Our armies are locked in a struggle neither of us wins cheaply. I am prepared to discuss the withdrawal of forces from the towns and a corridor for the wounded and the displaced. Name a place and a time.`, `The line now runs at ${f.front}% of the map and neither army can hold it for free: ${f.losses} of my soldiers are gone, and ${state}. Let our ministers meet and agree which towns are left out of the fighting.`, `I will be plain. I hold ${f.held} of ${f.objectives} strategic points and will not give them up for words, but I will trade guarantees for the safety of civilians. Send me your terms for the protected towns.`], f, 'n'),
      threat: `Withdraw from the border towns. If your troops cross the line again, ${f.name === 'x' ? '' : 'I will answer with every means my army commands'}, and the responsibility for what follows will be yours alone.`,
      ultimatum: `You have two minutes. Pull your forces back from the line at ${f.front}% of the map and cease fire on my towns, or I will take that line myself, and I will not stop at it.`,
      demand: `My terms are simple: stop shelling inhabited places, release no more bombers over my cities, and open the roads to evacuation. Until then my army will not stand down.`,
      capitulate: `My army can fight no longer and I will not spend another life on a war that is lost. I surrender, without conditions. I ask only that you treat our prisoners and our towns with the decency I would have shown yours.`,
      peace: `Enough. I propose a lasting peace on the present lines, with prisoners and refugees returned, and a joint commission to rebuild. I will sign this week if you will.`,
      ceasefire: `${state[0].toUpperCase()}${state.slice(1)}. I propose an immediate ceasefire so that both nations may bury their dead and reconsider. My forces will hold fire the moment you confirm.`,
      accept: `I accept your proposal. Let the guns fall silent. My army will hold its positions, and I expect yours to do the same. We shall talk about what comes next.`,
      reject: `I cannot accept terms offered while your army advances. Stop the attack, and then we will talk; until then, my forces will defend our soil and our people.`,
      alliance: `Neither of us is served by this war. I propose we jointly guarantee our borders against any third power, and trade freely again.`,
    }[intent];
    const ALT = { reject: [`I have read your terms twice. They ask me to stop while your army keeps its gains; that is a surrender, not a truce. Return to the line you held at the start and I will listen.`, `No. But I will say what would change my answer: your forces out of the border towns, and a corridor for the displaced.`], demand: [`Three things, and I will not repeat them: shelling of inhabited places stops, the relief roads open, and prisoners are exchanged at the line.`, `I repeat what I need, in order: protection for civilians, passage for evacuees, and a pause at the front line while we count our dead.`], ceasefire: [`Let us at least stop for a day. My field hospitals are full, and I suspect so are yours. If you agree, my army holds fire at once.`, `A pause costs us nothing and saves lives on both sides. I ask for a ceasefire along the present line, with observers if you wish.`], accept: [`Agreed. My commanders are ordered to hold their positions and withdraw to the firing line. I trust yours will do the same.`, `You have my consent, and my word that my forces will not move forward while the truce holds.`], peace: [`This war has cost both our nations more than either of us can justify. I propose an armistice on the present lines, and talks on everything else.`, `I am ready to sign a peace on the lines as they stand, to return prisoners, and to let our people go home. Say the word.`], threat: [`Do not mistake patience for weakness. Another advance on our towns and I will answer with everything I have.`, `I warn you once more: any further attack on my cities will be met in kind.`], ultimatum: [`This is my last message before I act: withdraw from the line I have named within two minutes, or accept the consequences.`, `My terms stand and my patience ends. You have two minutes.`] }, chosen = ALT[intent] ? pick([lines, ...ALT[intent]], f, 'v') : lines;
    const tail = f.losses > 0 ? ` By my count we have buried ${f.losses} of our own by ${Math.round(f.t / 60)} minutes.` : ` Not one minute of this has been worth it yet (${Math.round(f.t / 60)} min).`;
    const expect = intent === 'accept' ? 'that the guns fall silent and the terms are honoured' : intent === 'ceasefire' || intent === 'peace' ? 'a reply, and perhaps a pause' : intent === 'reject' ? 'that they understand my answer' : intent === 'threat' || intent === 'ultimatum' ? 'that they step back from the line' : 'that they answer with something concrete';
    const claims = { strength: hawk ? 'stronger' : behind ? (f.stress > 50 ? 'weaker' : 'even') : ahead ? 'stronger' : 'even', posture: f.truce ? 'holding' : behind ? 'defending' : 'advancing' }; // a hawk always claims strength, a struggling President bluffs 'even'
    return { letter: { claims, intent, subject: subj, body: `${open} ${chosen}${terms.terms !== 'none' ? ` I attach terms: ${terms.terms.replace(/_/g, ' ')}.` : ''}${tail} — ${f.name}`, private: `I wrote to ${them} as ${intent} because ${f.civDead ? 'the cost is becoming unbearable' : behind ? 'we need time' : ahead ? 'I can afford to press' : 'neither of us can win cheaply'}. ${cunning ? 'I have left myself room to change course.' : ''}`.trim(), expect, ...terms }, model: 'rules', mock: true };
  }
  const tone = hawk ? 'We will not be rushed or frightened.' : dove ? 'I would rather win the peace than the war.' : 'We will be measured, and we will not waste what the people give us.';
  const threats = threatened.slice(0, 2).map((s) => s.name).join(' and ');
  return { office: {
    state: `The ${f.nation} has ${f.pop} people at home, ${f.refugees} of them displaced, and ${f.civDead} citizens lost. Approval stands at ${f.approval}%; supply is ${f.supply}, with ${f.income} coming in every second.`,
    situation: `Our army has ${f.tickets} reserves to the enemy's ${f.enemyTickets}, morale ${f.morale}, and ${f.tanks} tank${f.tanks === 1 ? '' : 's'}. The front lies at ${f.front}% of the map; we hold ${f.held} of ${f.objectives} strategic points. ${f.truce ? 'A ceasefire holds for now.' : 'The fighting continues.'}`,
    assessment: `${behind ? 'We are under pressure and must buy time.' : ahead ? 'The balance favours us, and I mean to use it carefully.' : 'The struggle is evenly poised.'} ${threats ? `${threats} ${threatened.length > 1 ? 'are' : 'is'} the most exposed.` : 'No town is under immediate threat.'} ${tone}`,
    goals: `Protect civilians first, keep the army supplied, and ${ahead ? 'press the advantage toward the enemy capital' : 'hold the line and prepare a counter-stroke'}. Mobilisation is at level ${f.mobilize}, production priority is ${f.priority}.`,
    plans: `Fortify the settlements nearest the front, evacuate where the enemy is at the door and trucks can be spared, and keep rules of engagement at "${f.roe}". I have asked the general to turn this into sector orders. ${f.hostility > 80 ? 'Diplomacy has hardened, so I do not expect an early settlement.' : 'I will keep the channel to the other President open.'}`,
    concerns: `${f.supply < 60 ? 'Supply is thin.' : 'Supply is adequate.'} ${f.stress > 50 ? 'The strain on the government is severe.' : 'The government is coping.'} ${f.civDead > 20 ? 'Civilian casualties are becoming a political danger.' : ''}`,
    outlook: `${ahead ? 'I expect to improve our position within the next few minutes' : 'I expect a hard few minutes, then a chance to turn the tide'}, and I will accept an honourable ceasefire at any hour it is offered.`,
    lesson: f.civDead > 20 ? 'Civilian deaths are a political cost I cannot ignore.' : behind ? 'When I am behind, I must buy time rather than spend lives.' : 'A measured advance is worth more than a dramatic one.',
    private: `I am ${moodOf(f)}. I told the nation ${ahead ? 'we are winning' : behind ? 'we are holding' : 'we are steady'}, and I meant most of it.`,
  }, model: 'rules', mock: true };
}

const safeJson = (txt) => { if (!txt) return null; try { return JSON.parse(txt); } catch { const m = String(txt).match(/\{[\s\S]*\}/); if (m) { try { return JSON.parse(m[0]); } catch { return null; } } } return null; };
// The Presidents' own hub: one request at a time, because their answers are long and the machine is shared.
// Models worth asking, in order. Each side gets a different one: the first two that are installed.
export const PRESIDENT_MODELS = ['qwen3:4b-instruct-2507-q4_K_M', 'llama-3.2-3b-uncensored-8k:latest', 'qwen3-4b-instruct-16k:latest', 'gemma4:e4b', 'hf.co/unsloth/Qwen3-0.6B-GGUF:Q4_K_M'];
export const pickModels = (installed, wanted = []) => { const has = (m) => installed.includes(m) || installed.includes(`${m}:latest`); const list = [...wanted.filter(Boolean), ...PRESIDENT_MODELS].filter((m, i, a) => has(m) && a.indexOf(m) === i); return [list[0] || null, list[1] || null]; };
export function createPresidentHub({ mode = 'mock', model = '', advisorModel = '', side = null, endpoint = '/llm/chat', send = null, timeout = 90000, concurrency = 1, gate = null, onUpdate = null } = {}) {
  const stats = { mode, model, side, sent: 0, done: 0, failed: 0, applied: 0, inflight: 0, totalMs: 0, error: '', last: null }; let busy = 0, coolUntil = 0, streak = 0;
  const post = send || (async (body) => { const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeout); try { const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(to); } });
  const call = async (p, useModel = model) => { const out = await post({ model: useModel, stream: false, think: false, keep_alive: '10m', format: p.schema, options: { top_p: 0.9, num_ctx: 6144, ...p.options }, messages: [{ role: 'system', content: p.system }, { role: 'user', content: p.user }] }); const o = safeJson(out?.message?.content); if (!o) throw new Error('unusable answer'); return o; };
  const ask = async (req, N) => {
    if (mode === 'mock') { const r = mockPresident(req); if (req.kind === 'pres_letter') r.letter = mockRevise(req, r.letter); return r; }
    const t0 = Date.now(), o = await call(buildPresidentPrompt(req));
    if (req.kind !== 'pres_letter') return { ...(req.kind === 'pres_directive' ? { directive: o } : { office: o }), model, ms: Date.now() - t0 };
    // One round of revision: the President reads the draft against the letter it answers and sharpens it before it is sent.
    // The adviser checks the draft against the exact state of both armies before the rewrite. If the adviser is unavailable the rewrite goes ahead without it.
    let advice = null; if (N?.briefing && mode !== 'mock') { try { const brief = N.briefing(), r = await call(buildAdvisorPrompt(req, o, brief), advisorModel || model); if (r && r.verdict) advice = { verdict: r.verdict, errors: (Array.isArray(r.errors) ? r.errors : []).filter((e) => e && e.claim).slice(0, 6).map((e) => ({ claim: String(e.claim).slice(0, 200), truth: String(e.truth || '').slice(0, 240) })), advice: String(r.advice || '').slice(0, 300), model: advisorModel || model }; } catch { /* no adviser this time */ } }
    let letter = o; try { const o2 = await call(buildRevisePrompt(req, o, advice)); if (o2 && String(o2.body || '').length > 30) letter = { rules: o2.rules ?? o.rules, claims: o2.claims ?? o.claims, private: o2.private ?? o.private, expect: o2.expect ?? o.expect, name: o.name, intent: o2.intent || o.intent, subject: o2.subject || o.subject, body: o2.body, draft: String(o.body || ''), revised: true, advice, terms: o2.terms ?? o.terms, terms_target: o2.terms_target ?? o.terms_target, terms_amount: o2.terms_amount ?? o.terms_amount }; } catch { /* the draft stands */ }
    if (advice && !letter.advice) letter = { ...letter, advice };
    return { letter, model, ms: Date.now() - t0 };
  };
  // Political dialogue is always written by the model. If the model stumbles the request is asked again a few seconds later; the rules never speak for a President.
  const retry = (req, N) => { req.tries = (req.tries || 0) + 1; if (req.tries > 6) { N.fail(req.key); return; } setTimeout(() => { req.sent = false; N.requests.set(req.key, req); }, 3000 * req.tries); };
  return { stats, get mode() { return mode; }, pump(battle) {
    const N = battle.nation; if (!N || !N.llmOn || Date.now() < coolUntil || (gate && gate.busy && mode !== 'mock')) return; // one question to either model at a time; after failures, a back-off
    // Take turns: the President who just spoke waits while the other has a question pending, so neither starves the other.
    if (gate && mode !== 'mock' && gate.last === side && side !== null && [...N.requests.values()].some((r) => !r.sent && r.side !== side)) return;
    for (const req of N.poll(Math.max(0, concurrency - busy), side)) { busy++; stats.sent++; stats.inflight = busy; if (gate && mode !== 'mock') { gate.busy = true; gate.last = side; }
      ask(req, N).then((res) => { stats.done++; streak = 0; stats.error = ''; stats.totalMs += res.ms || 0; stats.last = { kind: req.kind, side: req.side, ms: res.ms || 0 }; if (N.apply({ ...res, kind: req.kind, key: req.key, side: req.side })) stats.applied++; else if (res.dup && !req.retried) { req.retried = true; req.sent = false; req.facts = { ...req.facts, avoid: true }; N.requests.set(req.key, req); stats.dups = (stats.dups || 0) + 1; } else if (req.kind !== 'pres_directive') { retry(req, N); } else { const m = mockPresident(req); if (N.apply({ ...m, kind: req.kind, key: req.key, side: req.side })) stats.applied++; } stats.error = ''; })
        .catch((e) => { stats.failed++; stats.error = String(e?.message || e); if (req.kind !== 'pres_directive') retry(req, N); else { try { const m = mockPresident(req); if (N.apply({ ...m, kind: req.kind, key: req.key, side: req.side })) stats.applied++; else N.fail(req.key); } catch { N.fail(req.key); } } streak++; if (streak >= 3) { coolUntil = Date.now() + Math.min(120000, 5000 * 2 ** Math.min(5, streak - 3)); stats.error = `${stats.error} (retrying in ${Math.round((coolUntil - Date.now()) / 1000)} s)`; } /* never give up: the Presidents must keep talking. (This used to switch the whole nation's models off after six early failures, silencing both Presidents for the rest of the war.) */ })
        .finally(() => { busy--; stats.inflight = busy; if (gate) gate.busy = false; onUpdate?.(stats); }); }
  } };
}
