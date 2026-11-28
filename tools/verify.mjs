// Checks the published archive before it is deployed (CI runs this; so can you).
//   node tools/verify.mjs [--replay]
// Every war listed in public/data/index.json must exist, inflate, name a sim version that is present with every file it
// imports, meet the rule (Presidents and advisers on both sides), and match its index entry. With --replay each war is
// also replayed in full and must end exactly as recorded.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { problems } from './publish-rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), DATA = join(ROOT, 'public', 'data'), fail = [];
const idxFile = join(DATA, 'index.json');
if (!existsSync(idxFile)) { console.log('No wars published yet (public/data/index.json is missing): the site will say so.'); process.exit(0); }
let idx; try { idx = JSON.parse(readFileSync(idxFile, 'utf8')); } catch (e) { console.error(`index.json does not parse: ${e.message}`); process.exit(1); }
if (!idx.current) fail.push('index.json has no current war');
const wars = [idx.current, ...(idx.archive || [])].filter(Boolean), ids = new Set();
for (const w of wars) {
  const tag = `${w.id}:`; if (ids.has(w.id)) fail.push(`${tag} listed twice`); ids.add(w.id);
  const f = join(DATA, 'wars', w.file || ''); if (!w.file || !existsSync(f)) { fail.push(`${tag} recording ${w.file} is missing`); continue; }
  let rec; try { rec = JSON.parse(gunzipSync(readFileSync(f)).toString()); } catch (e) { fail.push(`${tag} recording does not inflate: ${e.message}`); continue; }
  const dir = join(DATA, 'sim', w.sim || ''); if (!w.sim || !existsSync(join(dir, 'battle.js'))) { fail.push(`${tag} sim version ${w.sim} is missing`); continue; }
  for (const n of Object.keys(rec.sim || {})) if (!existsSync(join(dir, n))) fail.push(`${tag} sim file ${n} is missing from ${w.sim}`);
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.js'))) for (const m of readFileSync(join(dir, n), 'utf8').matchAll(/from '\.\/([\w.-]+)'/g)) if (!existsSync(join(dir, m[1]))) fail.push(`${tag} ${n} imports ./${m[1]}, which is missing`);
  for (const p of problems(rec)) fail.push(`${tag} ${p}`);
  if (rec.result?.tick && w.seconds != null && Math.abs(Math.round(rec.result.t) - w.seconds) > 1) fail.push(`${tag} index says ${w.seconds}s, recording ${Math.round(rec.result.t)}s`);
  if (process.argv.includes('--replay')) {
    const { createBattle } = await import(pathToFileURL(join(dir, 'battle.js')).href), { replayer } = await import(pathToFileURL(join(dir, 'record.js')).href);
    const b = createBattle(JSON.parse(JSON.stringify(rec.config))), P = replayer(rec); while (b.tick < rec.result.tick) { P.before(b); if (!b.step()) break; }
    const ok = P.mismatches.length === 0 && b.tick === rec.result.tick && b.winner === rec.result.winner && b.teams.map((T) => T.tickets).join() === rec.result.tickets.join() && b.teams.map((T) => T.kills).join() === rec.result.kills.join();
    if (!ok) fail.push(`${tag} replay did not end as recorded`); else console.log(`${tag} replays exactly`);
  }
}
if (fail.length) { console.error(`Archive check failed:\n  ${fail.join('\n  ')}`); process.exit(1); }
console.log(`Archive OK: ${wars.length} war(s), current ${idx.current.id}`);
