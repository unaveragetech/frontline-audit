// Replays a published war in Node with causal tracing and draws the charts for the docs (SVG), plus a stats file.
//   node tools/charts.mjs [warId]   ->  docs/img/charts/*.svg, docs/data/<war>.stats.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), DATA = join(ROOT, 'public', 'data'), OUT = join(ROOT, 'docs', 'img', 'charts');
const idx = JSON.parse(readFileSync(join(DATA, 'index.json'), 'utf8')), entry = process.argv[2] ? [idx.current, ...idx.archive].find((w) => w.id === process.argv[2]) : idx.current;
const rec = JSON.parse(gunzipSync(readFileSync(join(DATA, 'wars', entry.file))).toString());
const simUrl = (f) => pathToFileURL(join(DATA, 'sim', entry.sim, f)).href;
const { createBattle, WEAPON_NAMES } = await import(simUrl('battle.js')), { replayer } = await import(simUrl('record.js'));
mkdirSync(OUT, { recursive: true }); mkdirSync(join(ROOT, 'docs', 'data'), { recursive: true });

// ---- Replay with tracing.
const ev = []; const extra = new Map(), reqByKey = new Map();
const cfg = JSON.parse(JSON.stringify(rec.config)); cfg.mods = { ...cfg.mods, trace: (k, d, p, t, tick) => { ev.push({ k, d, p, tick }); return ev.length; } };
const b = createBattle(cfg), TPS = rec.result.tick / rec.result.t;
const P = replayer(rec, { onOp: (op, run) => { if (!run) return null; const [, mod, name, args] = op; const parent = (name === 'apply' || name === 'directive') ? reqByKey.get(args[0]?.key) || 0 : 0; const iid = b.trace('input', [mod, name], parent), pc = b.setCause(iid); let out; try { out = run(); } finally { b.setCause(pc); } if (name === 'poll') for (const r of out || []) reqByKey.set(r.key, b.trace('request', [mod, r.key, r.kind, r.side], iid)); if (name === 'apply' || name === 'directive') { extra.set(iid, { mod, payload: args[0], accepted: !!out, tick: b.tick }); if (name === 'apply' && out && args[0]?.kind === 'pres_directive') b.teams[args[0].side].stratTid = iid; } return out; } });
const series = []; // once a second: tickets, deaths, supply, morale, truce
while (b.tick < rec.result.tick) { P.before(b); if (!b.step()) break; b.takeShots(); if (b.tick % 30 === 0) series.push({ t: b.t, tickets: b.teams.map((T) => T.tickets), deaths: b.teams.map((T) => T.deaths), supply: b.teams.map((T) => Math.round(T.supply)), morale: b.teams.map((T) => Math.round(T.squads.reduce((a, s) => a + s.morale, 0) / T.squads.length)), truce: !!b.nation?.truceOn?.(), approval: b.nation ? b.nation.P.map((p) => p.approval) : [0, 0], will: b.end ? b.end.will() : null }); }
const exact = P.mismatches.length === 0 && b.teams.map((T) => T.tickets).join() === rec.result.tickets.join();
console.log(`replayed ${entry.id}: ${ev.length} events, exact ${exact}`);

// ---- Measures.
const kids = new Map(); ev.forEach((e, i) => { if (e.p) { const a = kids.get(e.p) || []; a.push(i + 1); kids.set(e.p, a); } });
const E = (i) => ev[i - 1], root = (i) => { let j = i, last = i; while (j) { last = j; j = E(j).p; } return last; };
const kills = ev.map((e, i) => [e, i + 1]).filter(([e]) => e.k === 'kill');
const rootKind = (i) => { const r = E(root(i)); if (r.k === 'input') { const x = extra.get(root(i)); if (r.d[0] === 'nation') return 'President directive'; if (r.d[0] === 'depth') return 'Field adviser'; return 'Outside input'; } let j = i; while (j) { const e = E(j); if (e.k === 'input' && e.d[0] === 'nation') return 'President directive'; if (e.k === 'input' && e.d[0] === 'depth') return 'Field adviser'; if (e.k === 'plan') return 'Staff plan'; j = e.p; } return r.k === 'issue' || r.k === 'ordered' ? 'Standing order' : r.k === 'request' ? 'Model request' : 'Soldier initiative'; };
const roots = {}; for (const [, i] of kills) { const k = rootKind(i); roots[k] = (roots[k] || 0) + 1; }
const weaponKills = {}; for (const [, i] of kills) { let j = E(i).p, w = 'other'; while (j) { const e = E(j); if (e.k === 'shot') { w = WEAPON_NAMES[e.d[2]] || 'weapon'; break; } if (e.k === 'blast') { const pe = e.p ? E(e.p) : null; w = pe ? ({ grenade: 'Grenade', mortar: 'Mortar', shell: 'Artillery', bomb: 'Air bomb' }[pe.k] || 'Explosion') : 'Explosion'; break; } j = e.p; } weaponKills[w] = (weaponKills[w] || 0) + 1; }
const descend = (i) => { let n = 0, k = 0; const st = [...(kids.get(i) || [])]; while (st.length) { const j = st.pop(); n++; if (E(j).k === 'kill') k++; for (const c of kids.get(j) || []) st.push(c); } return { n, k }; };
const answers = [...extra.entries()].map(([id, x]) => ({ id, ...x, t: x.tick / TPS, ...descend(id) }));
const presAns = answers.filter((a) => a.mod === 'nation'), advAns = answers.filter((a) => a.mod === 'depth');
const at = (t) => series[Math.max(0, Math.min(series.length - 1, Math.round(t) - 1))];
const pressure = presAns.map((a) => { const s = at(a.t), side = a.payload.side, lost = s ? s.deaths[side] : 0, mine = s ? 1600 - s.tickets[side] : 0; return { t: a.t, side, kind: a.payload.kind, posture: a.payload.directive?.posture || null, intent: a.payload.letter?.intent || null, ms: a.payload.ms || 0, model: a.payload.model, mock: !!a.payload.mock, lost, morale: s?.morale[side] ?? 0, supply: s?.supply[side] ?? 0, n: a.n, k: a.k, accepted: a.accepted }; });
const stats = { war: entry.id, title: entry.title, exact, seconds: Math.round(b.t), events: ev.length, kinds: ev.reduce((m, e) => ((m[e.k] = (m[e.k] || 0) + 1), m), {}), deaths: kills.length, roots, weaponKills, presidents: presAns.length, presidentsBySide: [0, 1].map((s) => presAns.filter((a) => a.payload.side === s).length), refused: presAns.filter((a) => !a.accepted).length, fallbacks: presAns.filter((a) => a.payload.mock).length, adviser: advAns.length, adviserRefused: advAns.filter((a) => !a.accepted).length, letters: presAns.filter((a) => a.payload.kind === 'pres_letter').length, directives: presAns.filter((a) => a.payload.kind === 'pres_directive').length, latency: Object.fromEntries([...new Set(answers.map((a) => a.payload.model))].map((m) => { const v = answers.filter((a) => a.payload.model === m && a.payload.ms).map((a) => a.payload.ms).sort((x, y) => x - y); return [m, { n: v.length, median: v[Math.floor(v.length / 2)] || 0, p90: v[Math.floor(v.length * 0.9)] || 0 }]; })), topDirective: presAns.filter((a) => a.payload.kind === 'pres_directive').sort((x, y) => y.n - x.n)[0] ? (() => { const a = presAns.filter((q) => q.payload.kind === 'pres_directive').sort((x, y) => y.n - x.n)[0]; return { t: Math.round(a.t), side: a.payload.side, events: a.n, kills: a.k, directive: a.payload.directive }; })() : null, pressure, final: { tickets: b.teams.map((T) => T.tickets), kills: b.teams.map((T) => T.kills), winner: b.winner } };
writeFileSync(join(ROOT, 'docs', 'data', `${entry.id}.stats.json`), JSON.stringify(stats, null, 1));

// ---- SVG drawing (a dark card that reads on GitHub's light and dark themes).
const W = 900, Hh = 360, M = { l: 64, r: 24, t: 78, b: 46 }, BLUE = '#5aa7ff', RED = '#ff5a5a', GOLD = '#ffd25a', DIM = '#8b95a5', LINE = '#2a313c';
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const card = (title, sub, body, h = Hh) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" font-family="Segoe UI, system-ui, sans-serif"><rect width="${W}" height="${h}" rx="12" fill="#12161c"/><text x="${M.l}" y="28" fill="#e8edf5" font-size="17" font-weight="600">${esc(title)}</text><text x="${M.l}" y="45" fill="${DIM}" font-size="12">${esc(sub)}</text>${body}</svg>`;
const nice = (v) => { const p = 10 ** Math.floor(Math.log10(Math.max(1e-9, v))), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
const axes = (x0, x1, y0, y1, fx, fy, xl, yl, h = Hh) => { if (y1 - y0 > 0) { const st = nice((y1 - y0) / 5); y0 = Math.floor(y0 / st) * st; y1 = y0 + st * 5 < y1 ? Math.ceil(y1 / st) * st : y0 + st * 5; } const X = (v) => M.l + (v - x0) / (x1 - x0 || 1) * (W - M.l - M.r), Y = (v) => h - M.b - (v - y0) / (y1 - y0 || 1) * (h - M.t - M.b); let s = ''; const ny = Math.max(1, Math.round((y1 - y0) / nice((y1 - y0) / 5))); for (let k = 0; k <= ny; k++) { const v = y0 + (y1 - y0) * k / ny, y = Y(v); s += `<line x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}" stroke="${LINE}"/><text x="${M.l - 8}" y="${y + 4}" fill="${DIM}" font-size="11" text-anchor="end">${fy(v)}</text>`; } for (let k = 0; k <= 6; k++) { const v = x0 + (x1 - x0) * k / 6, x = X(v); s += `<text x="${x}" y="${h - M.b + 18}" fill="${DIM}" font-size="11" text-anchor="middle">${fx(v)}</text>`; } s += `<text x="${W - M.r}" y="${h - 8}" fill="${DIM}" font-size="11" text-anchor="end">${esc(xl)}</text><text x="${M.l}" y="${M.t - 14}" fill="${DIM}" font-size="11" font-style="italic">↑ ${esc(yl)}</text>`; return { X, Y, s }; };
const legend = (items, y = 28) => items.map(([c, n], k) => `<rect x="${W - M.r - 170 * (items.length - k)}" y="${y - 9}" width="10" height="10" rx="2" fill="${c}"/><text x="${W - M.r - 170 * (items.length - k) + 15}" y="${y}" fill="#c9d1dc" font-size="12">${esc(n)}</text>`).join('');
const mm = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const T1 = series.at(-1).t, P0 = entry.presidents;
const save = (n, svg) => { writeFileSync(join(OUT, `${n}.svg`), svg); console.log(`  ${n}.svg`); };

{ // Reinforcements over time, with ceasefires and every presidential decision.
  const lo = Math.min(...series.flatMap((s) => s.tickets)), hi = Math.max(...series.flatMap((s) => s.tickets)), a = axes(0, T1, lo - 5, hi + 5, mm, (v) => Math.round(v), 'time', 'reinforcements left');
  let body = a.s; for (const s of series) if (s.truce) body += `<rect x="${a.X(s.t - 1)}" y="${M.t}" width="${Math.max(1, a.X(1) - a.X(0))}" height="${Hh - M.t - M.b}" fill="#ffffff10"/>`;
  [0, 1].forEach((side) => { body += `<polyline fill="none" stroke="${side ? RED : BLUE}" stroke-width="2.2" points="${series.map((s) => `${a.X(s.t).toFixed(1)},${a.Y(s.tickets[side]).toFixed(1)}`).join(' ')}"/>`; });
  for (const p of pressure) body += `<line x1="${a.X(p.t)}" x2="${a.X(p.t)}" y1="${Hh - M.b}" y2="${Hh - M.b - (p.kind === 'pres_letter' ? 14 : 8)}" stroke="${p.side ? RED : BLUE}" stroke-width="1.5" opacity="0.8"/>`;
  save('tickets', card('Reinforcements spent over the war', `${entry.title} · ticks at the bottom: each President's decisions (tall = letters) · shaded: ceasefires`, body + legend([[BLUE, `Azure · ${P0[0]?.model || ''}`], [RED, `Crimson · ${P0[1]?.model || ''}`]].map(([c, n]) => [c, n.slice(0, 24)]))));
}
{ // Deaths per minute.
  const mins = Math.ceil(T1 / 60), bins = [0, 1].map(() => new Array(mins).fill(0)); for (const [e] of kills) { const side = b.soldiers[e.d[0]]?.side ?? 0; bins[side][Math.min(mins - 1, Math.floor(e.tick / TPS / 60))]++; }
  const hi = Math.max(1, ...bins[0].map((v, i) => v + bins[1][i])), a = axes(0, mins, 0, hi, (v) => `${Math.round(v)}m`, (v) => Math.round(v), 'minute', 'soldiers down'); let body = a.s; const bw = (a.X(1) - a.X(0)) * 0.8;
  for (let m = 0; m < mins; m++) { const x = a.X(m) + (a.X(1) - a.X(0)) * 0.1; body += `<rect x="${x}" y="${a.Y(bins[0][m])}" width="${bw}" height="${a.Y(0) - a.Y(bins[0][m])}" fill="${BLUE}"/><rect x="${x}" y="${a.Y(bins[0][m] + bins[1][m])}" width="${bw}" height="${a.Y(0) - a.Y(bins[1][m])}" fill="${RED}"/>`; }
  save('deaths', card('Soldiers put down, minute by minute', `${kills.length} times in ${mm(T1)} · every one traced to the shot or blast that caused it`, body + legend([[BLUE, 'Azure down'], [RED, 'Crimson down']])));
}
{ // What each death goes back to.
  const list = Object.entries(roots).sort((x, y) => y[1] - x[1]), tot = kills.length || 1, h = 90 + list.length * 38; let body = '';
  list.forEach(([k, n], i) => { const y = 70 + i * 38, w = (W - 300) * n / tot; body += `<text x="${M.l}" y="${y + 15}" fill="#c9d1dc" font-size="13">${esc(k)}</text><rect x="230" y="${y}" width="${Math.max(2, w)}" height="22" rx="4" fill="${k.startsWith('President') ? GOLD : k === 'Field adviser' ? '#c58cff' : k === 'Staff plan' ? '#7fe36a' : '#6b7787'}"/><text x="${236 + w}" y="${y + 15}" fill="${DIM}" font-size="12">${n} (${Math.round(n / tot * 100)}%)</text>`; });
  save('roots', card('Where each death began', 'Following every death back through wound, shot, order and plan to the first cause the trace records', body, h));
}
{ // How long the models took, as the war went on.
  const models = [...new Set(answers.filter((x) => x.payload.ms).map((x) => x.payload.model))], cols = ['#ffd25a', '#5ad1c4', '#c58cff', '#ff9a5a'], hi = Math.max(1000, ...answers.map((x) => x.payload.ms || 0)) / 1000;
  const a = axes(0, T1, 0, hi, mm, (v) => `${v.toFixed(0)}s`, 'time of answer', 'seconds to answer'); let body = a.s;
  answers.forEach((x) => { if (!x.payload.ms) return; const c = cols[models.indexOf(x.payload.model) % cols.length]; body += x.mod === 'nation' ? `<rect x="${a.X(x.t) - 4}" y="${a.Y(x.payload.ms / 1000) - 4}" width="8" height="8" fill="${c}" opacity="0.9" transform="rotate(45 ${a.X(x.t)} ${a.Y(x.payload.ms / 1000)})"/>` : `<circle cx="${a.X(x.t)}" cy="${a.Y(x.payload.ms / 1000)}" r="2.2" fill="${c}" opacity="0.5"/>`; });
  save('latency', card('Thinking time under fire', 'Diamonds: a President (with their adviser reviewing the draft) · dots: the field adviser answering a squad', body + legend(models.slice(0, 4).map((m, i) => [cols[i], m.split('/').pop().slice(0, 22)]))));
}
{ // Decisions against the pressure each President was under.
  const hi = Math.max(5, ...pressure.map((p) => p.lost)), a = axes(0, T1, 0, hi, mm, (v) => Math.round(v), 'time', 'their own soldiers lost so far'); let body = a.s;
  const shape = (p, x, y) => p.kind === 'pres_letter' ? `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2" fill="none" stroke="${p.side ? RED : BLUE}" stroke-width="2"/>` : `<circle cx="${x}" cy="${y}" r="${4 + Math.min(10, p.k)}" fill="${p.side ? RED : BLUE}" opacity="${p.mock ? 0.25 : 0.75}"/>`;
  for (const p of pressure) { const x = a.X(p.t), y = a.Y(p.lost); body += shape(p, x, y); if (p.posture && p.kind === 'pres_directive') body += `<text x="${x + 8}" y="${y - 6}" fill="#c9d1dc" font-size="10">${esc(p.posture)}</text>`; }
  save('pressure', card('Deciding under mounting pressure', 'Each President decision placed by how many of their own soldiers had fallen · circles: directives (size = deaths they led to) · squares: letters', body));
}
{ // Kills by weapon.
  const list = Object.entries(weaponKills).sort((x, y) => y[1] - x[1]).slice(0, 10), hi = Math.max(1, ...list.map((x) => x[1])), h = 80 + list.length * 30; let body = '';
  list.forEach(([k, n], i) => { const y = 62 + i * 30, w = (W - 320) * n / hi; body += `<text x="${M.l}" y="${y + 14}" fill="#c9d1dc" font-size="13">${esc(k)}</text><rect x="220" y="${y}" width="${Math.max(2, w)}" height="18" rx="3" fill="#ff9a5a"/><text x="${226 + w}" y="${y + 14}" fill="${DIM}" font-size="12">${n}</text>`; });
  save('weapons', card('What put them down', 'The weapon at the end of each traced chain', body, h));
}
{ // Morale and approval.
  const a = axes(0, T1, 0, 100, mm, (v) => `${Math.round(v)}`, 'time', 'average squad morale / approval %'); let body = a.s;
  [0, 1].forEach((side) => { body += `<polyline fill="none" stroke="${side ? RED : BLUE}" stroke-width="2" points="${series.map((s) => `${a.X(s.t).toFixed(1)},${a.Y(s.morale[side]).toFixed(1)}`).join(' ')}"/><polyline fill="none" stroke="${side ? RED : BLUE}" stroke-width="1.5" stroke-dasharray="5 4" points="${series.map((s) => `${a.X(s.t).toFixed(1)},${a.Y((s.approval[side] || 0) * 100).toFixed(1)}`).join(' ')}"/>`; });
  save('morale', card('Morale at the front, approval at home', 'Solid: average squad morale · dashed: the President\'s approval', body + legend([[BLUE, 'Azure'], [RED, 'Crimson']])));
}
if (series[0].will) { // Will to fight, with the moments that moved it.
  const a = axes(0, T1, 0, 100, mm, (v) => `${Math.round(v)}`, 'time', 'will to fight (0–100)'); let body = a.s;
  for (const [lo, name] of [[60, 'resolute'], [40, 'strained'], [25, 'faltering'], [12, 'breaking']]) body += `<text x="${W - M.r - 4}" y="${a.Y(lo) - 3}" fill="${DIM}" font-size="10" text-anchor="end">${name} ↑</text>`;
  [0, 1].forEach((side) => { body += `<polyline fill="none" stroke="${side ? RED : BLUE}" stroke-width="2.4" points="${series.map((s) => `${a.X(s.t).toFixed(1)},${a.Y(s.will[side]).toFixed(1)}`).join(' ')}"/>`; });
  for (const e of ev) { const c = { government_falls: GOLD, collapse: '#ff9a5a', squad_surrender: '#c58cff', war_end: '#c8f135', ratification_refused: '#ffffff', mutiny: '#ff5a5a' }[e.k]; if (!c) continue; const x = a.X(e.tick / TPS); body += `<line x1="${x}" x2="${x}" y1="${M.t}" y2="${Hh - M.b}" stroke="${c}" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.8"/>`; }
  save('will', card('The will to fight', 'Each nation’s capacity to keep fighting · dashed: governments falling (gold), fronts collapsing (orange), squads surrendering (violet), a peace not ratified (white), the end (lime)', body + legend([[BLUE, 'Azure'], [RED, 'Crimson']])));
}
{ // The ceasefire experiment (docs/data/ceasefire-probe.json; see docs/INVESTIGATIONS.md).
  const X = JSON.parse(readFileSync(join(ROOT, 'docs', 'data', 'ceasefire-probe.json'), 'utf8')), rows = [...X.before.flatMap((m) => ['A', 'B', 'C'].map((v) => [m.model, v, m[v][0] / m[v][1], `${m[v][0]}/${m[v][1]}`])), [X.after.model, 'fixed', X.after.ceasefire[0] / X.after.ceasefire[1], `${X.after.ceasefire[0]}/${X.after.ceasefire[1]}`]];
  const h = 90 + rows.length * 26, lab = { A: 'prompt as sent', B: 'rules optional', C: 'no war aim / history', fixed: 'corrected prompt' }; let body = '';
  rows.forEach(([m, v, f, t], i) => { const y = 66 + i * 26, w = (W - 420) * f, first = i % 3 === 0 && v !== 'fixed'; body += `${first || v === 'fixed' ? `<text x="${M.l - 40}" y="${y + 13}" fill="#e8edf5" font-size="12" font-weight="600">${esc(m)}</text>` : ''}<text x="300" y="${y + 13}" fill="${DIM}" font-size="12" text-anchor="end">${esc(lab[v])}</text><rect x="310" y="${y}" width="${Math.max(2, w)}" height="18" rx="3" fill="${v === 'fixed' ? '#7fe36a' : v === 'A' ? GOLD : '#6b7787'}"/><text x="${316 + w}" y="${y + 13}" fill="#c9d1dc" font-size="12">${t}</text>`; if (i % 3 === 2 && v !== 'fixed') body += `<line x1="${M.l - 40}" x2="${W - M.r}" y1="${y + 23}" y2="${y + 23}" stroke="${LINE}"/>`; });
  save('ceasefire-experiment', card('Ceasefire at hello: who is to blame?', 'Share of FIRST letters that propose a ceasefire or peace, from the same real briefing · the model matters most; the prompt doubled it', body, h));
}
console.log(JSON.stringify({ exact: stats.exact, deaths: stats.deaths, roots, presidents: stats.presidentsBySide, letters: stats.letters, directives: stats.directives, fallbacks: stats.fallbacks, latency: stats.latency }, null, 1));
