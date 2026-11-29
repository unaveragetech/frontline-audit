// Takes the documentation screenshots by driving headless Edge/Chrome over the DevTools protocol.
//   node tools/shoot.mjs [baseUrl=http://127.0.0.1:8820]  -> docs/img/*.png
// Each shot opens a view of the inspector, waits for the replay, sets the scene through window.__audit, and captures.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = join(ROOT, 'docs', 'img'), BASE = process.argv[2] || 'http://127.0.0.1:8820';
const BROWSERS = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
const exe = BROWSERS.find((b) => existsSync(b)); if (!exe) { console.error('No Edge or Chrome found (set BROWSER).'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
const port = 9333, proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'fwshot-'))}`, '--window-size=1600,1000', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws = null, nextId = 1; const pending = new Map();
for (let k = 0; k < 40 && !ws; k++) { await sleep(250); try { const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()); const page = list.find((p) => p.type === 'page'); if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); } } catch { /* not up yet */ } }
if (!ws) { console.error('Could not reach the browser.'); proc.kill(); process.exit(1); }
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const cdp = (method, params = {}) => new Promise((r) => { const id = nextId++; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
// Helpers available to the scene scripts.
const H = `const A = window.__audit, desc = (i) => { let n = 0, kills = 0; const st = [...(A.kids.get(i) || [])]; while (st.length) { const j = st.pop(); n++; if (A.K(j) === 'kill') kills++; st.push(...(A.kids.get(j) || [])); } return { n, kills }; }, depth = (i) => { let n = 0; for (let j = A.Pa(i); j; j = A.Pa(j)) n++; return n; }; const click = (sel) => document.querySelector(sel)?.click();`;
const run = async (js) => { const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${H} ${js} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'script failed'); return r.result?.result?.value; };
const size = (w, h, mobile = false) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
const go = async (q) => { await cdp('Page.navigate', { url: `${BASE}/${q}` }); await sleep(1500); };
const ready = (minTick = 0) => run(`for (let k = 0; k < 600; k++) { const s = document.querySelector('#replayBadge')?.textContent || ''; if (/exact|diverged|differently/.test(s) && (window.__audit?.frames.length || 0) * 3 >= ${minTick}) return s; await new Promise((r) => setTimeout(r, 500)); } return 'timeout';`);
const shot = async (name) => { await sleep(700); const r = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64')); console.log(`  ${name}.png`); };
await cdp('Page.enable'); await cdp('Runtime.enable');

await size(1600, 1000);
await go(''); const badge = await ready(); console.log(`replay: ${badge}`);
const mid = await run(`return Math.floor(window.__audit.frames.at(-1).tick * 0.55);`);

// 1. The whole inspector, mid-battle.
await run(`A.seek(${mid}); click('[data-tab="inspect"]');`); await shot('01-overview');
// 2. A death traced back to the President, chain drawn on the map.
await run(`let best = 0, bd = 0; for (let i = 1; i <= A.E.kind.length; i++) if (A.K(i) === 'kill') { const d = depth(i); if (d > bd) { bd = d; best = i; } } A.selectEvent(best);`); await shot('02-causal-chain');
// 3. A President's letter: the prompt and what came back.
await run(`const x = [...A.extra.values()].find((e) => e.type === 'answer' && e.mod === 'nation' && e.payload?.kind === 'pres_letter' && !e.payload?.mock) || [...A.extra.values()].find((e) => e.type === 'answer' && e.mod === 'nation'); A.selectEvent(x.id); document.querySelector('#pane').scrollTop = 0;`); await shot('03-president-letter');
await run(`document.querySelector('#pane').scrollTop = 900;`); await shot('04-president-prompt');
// 4. The directive with the most consequences, effects tree open.
await run(`let best = null, bn = -1; for (const e of A.extra.values()) if (e.type === 'answer' && e.mod === 'nation' && e.payload?.kind === 'pres_directive') { const d = desc(e.id); if (d.n > bn) { bn = d.n; best = e; } } if (best) { A.selectEvent(best.id); await new Promise((r) => setTimeout(r, 300)); document.querySelectorAll('[data-expand]').forEach((a, k) => { if (k < 3) a.click(); }); } document.querySelector('#pane').scrollTop = 0;`); await shot('05-directive-effects');
// 5. Presidents tab.
await run(`click('[data-tab="pres"]');`); await shot('06-presidents');
// 6. A soldier, with every field and their mind.
await run(`const kc = new Map(); for (let i = 1; i <= A.E.kind.length; i++) if (A.K(i) === 'kill' && A.T(i) <= ${mid}) kc.set(A.D(i)[1], (kc.get(A.D(i)[1]) || 0) + 1); const f0 = A.frames.find((q) => q.tick >= ${mid}); let best = 0, bk = -1; for (const [id, k] of kc) if (id >= 0 && k > bk && f0.pos[id * 2] >= 0) { bk = k; best = id; } A.seek(${mid}); A.select({ type: 'soldier', id: best }); await new Promise((r) => setTimeout(r, 300)); click('[data-probe="soldier"]'); for (let k = 0; k < 120 && !document.querySelector('#pane').innerText.includes('Exact state'); k++) await new Promise((r) => setTimeout(r, 500)); const m = [...document.querySelectorAll('#pane details > summary')].find((x) => /^mind/.test(x.textContent)); if (m) { m.click(); await new Promise((r) => setTimeout(r, 300)); const mem = [...m.parentElement.querySelectorAll('summary')].find((x) => /^memories/.test(x.textContent)); mem?.click(); m.scrollIntoView({ block: 'start' }); }`); await shot('07-soldier');
// 7. The complete raw state.
await run(`click('[data-tab="state"]'); await new Promise((r) => setTimeout(r, 200)); click('[data-probe="all"]'); for (let k = 0; k < 120 && !document.querySelector('#pane').innerText.includes('Exact state'); k++) await new Promise((r) => setTimeout(r, 500)); const s = [...document.querySelectorAll('#pane details > summary')].find((x) => /^nation/.test(x.textContent)); s?.click();`); await shot('08-full-state');
// 8. The feed narrowed to the AI and the Presidents.
await run(`A.select(null); ['death', 'orders', 'log', 'sim'].forEach((c) => click('[data-cat="' + c + '"]')); A.seek(${mid}); click('[data-tab="snap"]');`); await shot('09-feed-ai');
await run(`['death', 'orders', 'log', 'sim'].forEach((c) => document.querySelector('[data-cat="' + c + '"]')?.click());`);
// 9. Zoomed into the fight with names and tracers.
await run(`const f = A.frames.find((q) => q.tick >= ${mid}); let sx = 0, sy = 0, n = 0; for (let i = 0; i < A.meta.soldiers.length; i++) { const x = f.pos[i * 2]; if (x >= 0) { sx += x / 20; sy += f.pos[i * 2 + 1] / 20; n++; } } click('#labels'); const cv = document.querySelector('#map'), r = cv.getBoundingClientRect(); for (let k = 0; k < 6; k++) cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true })); click('[data-tab="inspect"]');`); await shot('10-map-zoom');
// 10b. How the war ended.
await run(`A.select(null); click('[data-tab="ending"]'); document.querySelector('#pane').scrollTop = 0;`); await shot('13-ending');
// 10c. Words and deeds.
await run(`click('[data-tab="pres"]'); await new Promise((r) => setTimeout(r, 200)); const h = [...document.querySelectorAll('#pane h4')].find((x) => /Words and deeds/i.test(x.textContent)); h?.scrollIntoView({ block: 'start' });`); await shot('14-words-deeds');
// 10d. A what-if: the directive with the most consequences, fought again with the opposite posture.
await run(`let best = null, bn = -1; for (const e of A.extra.values()) if (e.type === 'answer' && e.mod === 'nation' && e.payload?.kind === 'pres_directive') { const d = desc(e.id); if (d.n > bn) { bn = d.n; best = e; } } A.selectEvent(best.id); await new Promise((r) => setTimeout(r, 300)); const p = best.payload.directive?.posture; document.querySelector('[data-forkset="directive.posture=' + (p === 'hold' ? 'assault' : 'hold') + '"]')?.click(); document.querySelector('[data-fork]').click(); for (let k = 0; k < 400 && !/What if	/.test(document.querySelector('#pane').innerText); k++) await new Promise((r) => setTimeout(r, 500)); const h = [...document.querySelectorAll('#pane h4')].find((x) => /What if/i.test(x.textContent)); h?.scrollIntoView({ block: 'start' });`); await shot('15-what-if');
// 10e. The cinematic view, a few moments in.
await run(`click('[data-tab="inspect"]'); click('#cine'); await new Promise((r) => setTimeout(r, 4500));`); await shot('16-cinematic');
await run(`const ev = new KeyboardEvent('keydown', { key: 'ArrowRight' }); for (let k = 0; k < 3; k++) { dispatchEvent(ev); await new Promise((r) => setTimeout(r, 300)); } await new Promise((r) => setTimeout(r, 4000));`); await shot('17-cinematic-2');
await run(`dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`);
// 10. The war list and archive.
await run(`document.querySelector('#open').click();`); await shot('11-archive');
// 11. On a phone.
await size(420, 900, true); await go(''); await ready(); await shot('12-mobile');
ws.close(); proc.kill(); console.log('done');
