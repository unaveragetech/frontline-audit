// Publishes recorded wars into public/data for the inspector (and GitHub Pages).
//   node tools/publish.mjs [--war <id>] [--from <recordings dir>] [--allow-mock] [--check]
//
// One war is on show at a time: the newest valid recording (or --war) becomes the current war, and the war it replaces
// moves to the archive, where it stays loadable. Recordings are tiny, so the archive keeps them all.
//
// The rule: every published war had a President on each side and each President had an adviser, all answering from
// language models, plus the squads' field adviser, and both Presidents actually answered during the war. Recordings that
// do not meet it are refused (--allow-mock lifts this, for local testing only).
//
// Each war names the sim source it ran on; that source is unpacked once per version into public/data/sim/<version>/.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, copyFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problems } from './publish-rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : join(ROOT, 'public', 'data'); // --out: publish somewhere else (a test copy of the site)
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; }, flag = (k) => process.argv.includes(`--${k}`);
const FROM = resolve(arg('from', process.env.FW_RECORDINGS || join(ROOT, '..', 'frontline-war', 'data', 'recordings'))), allowMock = flag('allow-mock'), checkOnly = flag('check');
const SIDE = ['Azure', 'Crimson'];

const fmtDur = (t) => `${Math.floor(t / 60)} min ${String(Math.round(t % 60)).padStart(2, '0')} s`;
function summary(id, rec, bytes, ver) {
  const R = rec.result || {}, P = rec.meta?.presidents || [], letters = rec.ops.filter((o) => o[2] === 'apply' && o[3]?.[0]?.kind === 'pres_letter').length;
  const directives = rec.ops.filter((o) => o[2] === 'apply' && o[3]?.[0]?.kind === 'pres_directive').length, advice = rec.ops.filter((o) => o[2] === 'directive').length;
  const winnerText = R.winner === 0 || R.winner === 1 ? `${SIDE[R.winner]} won` : R.winner === -1 ? 'a draw' : 'undecided';
  const out = (R.tickets || []).findIndex((t) => t <= 0), limit = rec.config?.mods?.maxSeconds;
  const OC = { capitulation: 'capitulation', negotiated_peace: 'a negotiated peace', collapse: 'collapse', military_defeat: 'military defeat', exhaustion: 'mutual exhaustion', unresolved: 'unresolved: the line froze' }, oc = R.outcome;
  const endText = oc ? `${OC[oc.kind] || oc.kind}: ${oc.why}` : out >= 0 ? `${SIDE[out]} ran out of soldiers (old rules)` : limit && R.t >= limit - 1 ? `time ran out after ${fmtDur(R.t)} (old rules: decided on reinforcements left)` : R.winner === -1 ? 'ended in a truce' : 'a capital fell';
  return { id, file: `${id}.fwrec.gz`, sim: ver, title: `${P[0]?.name || 'Azure'} vs ${P[1]?.name || 'Crimson'}`, recorded: rec.started, duration: fmtDur(R.t || 0), seconds: Math.round(R.t || 0), winner: R.winner, winnerText: oc && oc.winner < 0 ? 'no victor' : winnerText, endText, outcome: oc ? oc.kind : null, reserves: rec.config?.tickets ?? 1600, tickets: R.tickets, kills: R.kills, presidents: P.map((p) => ({ name: p.name, nation: p.nation, model: p.model, adviser: p.adviser })), fieldAdviser: rec.meta?.llm?.model || '', squads: rec.config?.squads, seed: rec.config?.seed, theme: rec.config?.theme || null, inputs: rec.ops.length, letters, directives, advice, bytes };
}

const files = existsSync(FROM) ? readdirSync(FROM).filter((f) => f.endsWith('.fwrec.gz')) : [];
if (!files.length) { console.error(`No recordings in ${FROM}.`); process.exit(1); }
const idxFile = join(OUT, 'index.json'), idx = existsSync(idxFile) ? JSON.parse(readFileSync(idxFile, 'utf8')) : { current: null, archive: [] };
const known = new Map([idx.current, ...(idx.archive || [])].filter(Boolean).map((w) => [w.id, w]));
const candidates = [];
for (const f of files.sort((a, b) => statSync(join(FROM, a)).mtimeMs - statSync(join(FROM, b)).mtimeMs)) {
  const id = f.slice(0, -9); let rec; try { rec = JSON.parse(gunzipSync(readFileSync(join(FROM, f))).toString()); } catch (e) { console.log(`skip ${id}: unreadable (${e.message})`); continue; }
  const bad = problems(rec); if (bad.length && !allowMock) { console.log(`refuse ${id}: ${bad.join('; ')}`); continue; }
  candidates.push({ id, f, rec });
}
if (checkOnly) { console.log(`${candidates.length} publishable of ${files.length}`); process.exit(0); }
const pick = arg('war') ? candidates.find((c) => c.id === arg('war')) : candidates.at(-1);
if (!pick) { console.error(arg('war') ? `War ${arg('war')} is not publishable.` : 'No recording meets the rule (Presidents and advisers on both sides).'); process.exit(1); }
mkdirSync(join(OUT, 'wars'), { recursive: true });
const publish = ({ id, f, rec }) => {
  const names = Object.keys(rec.sim).sort(), ver = createHash('sha1').update(names.map((n) => `${n}:${rec.sim[n]}`).join('\n')).digest('hex').slice(0, 12), dir = join(OUT, 'sim', ver);
  if (!existsSync(join(dir, 'battle.js'))) { mkdirSync(dir, { recursive: true }); for (const n of names) { const src = join(FROM, 'sim', `${rec.sim[n]}.js.gz`); if (!existsSync(src)) throw new Error(`${id}: sim source ${n} (${rec.sim[n]}) is missing from ${FROM}/sim`); writeFileSync(join(dir, n), gunzipSync(readFileSync(src))); } }
  copyFileSync(join(FROM, f), join(OUT, 'wars', f)); return summary(id, rec, statSync(join(FROM, f)).size, ver);
};
const current = publish(pick);
// Everything else that was published stays, in the archive; the war that was on show joins it.
const archive = [...known.values()].filter((w) => w.id !== current.id).map((w) => { try { const rec = JSON.parse(gunzipSync(readFileSync(join(OUT, 'wars', w.file))).toString()); return { ...summary(w.id, rec, statSync(join(OUT, 'wars', w.file)).size, w.sim) }; } catch { return w; } }); // refreshed from the published recording
for (const c of candidates) if (c.id !== current.id && !archive.some((w) => w.id === c.id) && known.has(c.id)) archive.push(publish(c));
if (flag('all')) for (const c of candidates) if (c.id !== current.id && !archive.some((w) => w.id === c.id)) archive.push(publish(c));
archive.sort((a, b) => String(b.recorded).localeCompare(String(a.recorded)));
writeFileSync(idxFile, JSON.stringify({ published: new Date().toISOString(), current, archive }, null, 1));
// Sim versions no published war uses any more are removed.
{ const used = new Set([current, ...archive].map((w) => w.sim)); for (const d of readdirSync(join(OUT, 'sim'))) if (!used.has(d)) rmSync(join(OUT, 'sim', d), { recursive: true, force: true }); }
console.log(`current war: ${current.id} (${current.title}, ${current.duration}, ${current.winnerText}) · archive: ${archive.length}`);
