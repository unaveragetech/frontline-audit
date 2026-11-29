// Writes the war on show's real numbers into README.md (<!-- STATS -->) and docs/WHITEPAPER.md (<!-- RESULTS -->).
//   node tools/fill-docs.mjs   (after tools/charts.mjs)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), idx = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'index.json'), 'utf8')), W = idx.current;
const S = JSON.parse(readFileSync(join(ROOT, 'docs', 'data', `${W.id}.stats.json`), 'utf8')), SIDE = ['Azure', 'Crimson'];
const by = (side, k) => S.pressure.filter((p) => p.side === side && (!k || p.kind === k));
const lat = Object.entries(S.latency).filter(([m, v]) => v.n).map(([m, v]) => `| ${m} | ${v.n} | ${(v.median / 1000).toFixed(1)} s | ${(v.p90 / 1000).toFixed(1)} s |`).join('\n');
const roots = Object.entries(S.roots).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n} (${Math.round(n / S.deaths * 100)}%)`).join(', ');
const postures = [0, 1].map((s) => { const c = {}; for (const p of by(s, 'pres_directive')) if (p.posture) c[p.posture] = (c[p.posture] || 0) + 1; return Object.entries(c).map(([k, n]) => `${k} ×${n}`).join(', '); });
const intents = [0, 1].map((s) => { const c = {}; for (const p of by(s, 'pres_letter')) if (p.intent) c[p.intent] = (c[p.intent] || 0) + 1; return Object.entries(c).map(([k, n]) => `${k} ×${n}`).join(', ') || 'none recorded'; });
const td = S.topDirective;
const table = `| | ${SIDE[0]} | ${SIDE[1]} |
|---|---|---|
| President | ${W.presidents[0]?.name} | ${W.presidents[1]?.name} |
| Model | ${W.presidents[0]?.model} | ${W.presidents[1]?.model} |
| Answers from the model | ${by(0).filter((p) => !p.mock).length} | ${by(1).filter((p) => !p.mock).length} |
| Directives (rule-based fallbacks) | ${by(0, 'pres_directive').length} (${by(0, 'pres_directive').filter((p) => p.mock).length}) | ${by(1, 'pres_directive').length} (${by(1, 'pres_directive').filter((p) => p.mock).length}) |
| Letters | ${by(0, 'pres_letter').length} | ${by(1, 'pres_letter').length} |
| Addresses to the nation | ${by(0, 'pres_office').length} | ${by(1, 'pres_office').length} |
| Postures chosen | ${postures[0]} | ${postures[1]} |
| Letter intents | ${intents[0]} | ${intents[1]} |
| Reinforcements at the end | ${S.final.tickets[0]} | ${S.final.tickets[1]} |
| Enemies put down | ${S.final.kills[0]} | ${S.final.kills[1]} |`;
const stats = `### ${W.title}: ${W.duration}, ${W.winnerText}${W.endText ? ` (${W.endText})` : ''}

${table}

- **${S.events.toLocaleString()} traced events** in ${W.duration}, from a ${(W.bytes / 1024).toFixed(0)} KB recording, replayed ${S.exact ? 'exactly' : '(NOT exactly)'} in Node and in the browser.
- **${S.deaths} times a soldier went down.** Each was traced to its first cause: ${roots}.
- **The directive with the most consequences:** ${SIDE[td.side]}'s at ${Math.floor(td.t / 60)}:${String(td.t % 60).padStart(2, '0')}, a **${td.directive.posture}** with ROE *${td.directive.roe}*. It led to **${td.events.toLocaleString()} later events and ${td.kills} deaths**. The President's own reason, as written:
  > ${String(td.directive.why || '').replace(/\s+/g, ' ').slice(0, 420)}${String(td.directive.why || '').length > 420 ? '…' : ''}

**How long the models took** (each President's letters also pass through the adviser and a revision):

| Model | Answers | Median | 90th percentile |
|---|---|---|---|
${lat}`;
let r = readFileSync(join(ROOT, 'README.md'), 'utf8'); r = r.replace(/<!-- STATS -->[\s\S]*?<!-- \/STATS -->|<!-- STATS -->/, `<!-- STATS -->\n${stats}\n<!-- /STATS -->`); writeFileSync(join(ROOT, 'README.md'), r);
const results = `<!-- RESULTS -->
The war on show is **${W.title}**: ${W.duration} with ${W.squads} squads a side, seed \`${W.seed}\`. It was recorded headlessly with
Ollama on one 8 GB GPU and ended ${W.winnerText}. Both Presidents and the presidential adviser ran on ${W.presidents[0]?.model},
and the field adviser on ${W.fieldAdviser}.

${table}

**The pressure.** Each President's decisions are plotted against how many of their own soldiers had fallen by then.

![Deciding under mounting pressure](img/charts/pressure.svg)

**What the deaths go back to.** ${roots}. "President directive" means the chain from the death leads, through the
wound, the shot, the squad's order, the general's command and the staff plan, to a directive a President issued.
"Soldier initiative" means the chain ends at a soldier or squad acting without a traced order.

![Where each death began](img/charts/roots.svg)

**The single most consequential decision.** ${SIDE[td.side]}'s directive at ${Math.floor(td.t / 60)}:${String(td.t % 60).padStart(2, '0')},
a ${td.directive.posture} with rules of engagement *${td.directive.roe}*, led to ${td.events.toLocaleString()} traced events and ${td.kills}
deaths.

**Time to think.**

| Model | Answers | Median | 90th percentile |
|---|---|---|---|
${lat}

![Thinking time under fire](img/charts/latency.svg)

**What this shows, and what it does not.** One war is an anecdote, not a study. What it does show is that every one
of these numbers can be traced: any entry in the tables can be opened in the inspector, from the decision down to the
soldier. The [investigations](INVESTIGATIONS.md) describe what that kind of tracing has already found.
<!-- /RESULTS -->`;
let w = readFileSync(join(ROOT, 'docs', 'WHITEPAPER.md'), 'utf8'); w = w.replace(/<!-- RESULTS -->[\s\S]*?<!-- \/RESULTS -->|<!-- RESULTS -->/, results); writeFileSync(join(ROOT, 'docs', 'WHITEPAPER.md'), w);
console.log('filled README and WHITEPAPER');
