// Frontline Audit: the inspector. Everything here comes from the replay engine (engine.js), which re-runs a recorded war
// exactly. The map and timeline play it back like video; the feed lists every traced event; the inspector shows any soldier,
// squad, President exchange, event or the complete raw state of the simulation at the playhead, and follows causes and effects.
import { tree } from './tree.js';

const $ = (s) => document.querySelector(s), esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SIDE = ['Azure', 'Crimson'], COL = ['#5aa7ff', '#ff5a5a'];
const params = new URLSearchParams(location.search);

// ---- State
let SW = 4, recId = params.get('war') || params.get('rec') || '', meta = null, TPS = 30, endTick = 0, indexedTo = 0, indexing = false, mismatches = 0, verified = null;
const frames = [], snaps = [], extra = new Map(), byKind = new Map(); let kinds = [];
const E = { kind: [], parent: [], tick: [], data: [] }, kids = new Map(), wreckedAt = new Map(); // piece id -> tick it was destroyed
let cur = 0, playing = false, speed = 1, lastT = 0;
let sel = null /* {type:'soldier'|'squad', id} */, selEv = 0, tab = 'inspect', probeOut = null, probing = null;
const ui = { trails: true, labels: false, causeOverlay: true, follow: true, mine: false, q: '', cats: new Set(['war', 'death', 'orders', 'log', 'ai', 'sim']) };

// ---- Engine workers: one indexes the whole war, one answers deep-state probes.
let eng = null, prb = null;
const engine = () => { try { return new Worker('js/engine.js', { type: 'module' }); } catch (e) { status('This browser cannot run module workers, which the replay needs. Use a current Chrome, Edge, Firefox (114+) or Safari (15+).'); throw e; } };

function open(id) {
  recId = id; deepLink(); loadIndex().then((idx) => { const w = [idx?.current, ...(idx?.archive || [])].find((x) => x?.id === id); $('#recname').textContent = w ? `${w.title || id}${w.id === idx.current?.id ? '' : ' (archive)'}` : id; }); $('#picker').style.display = 'none';
  eng?.terminate(); prb?.terminate(); eng = engine(); prb = engine(); prb.onmessage = onProbe;
  frames.length = snaps.length = 0; extra.clear(); wreckedAt.clear(); byKind.clear(); kids.clear(); for (const k in E) E[k].length = 0; meta = null; cur = 0; sel = null; selEv = 0; probeOut = null; verified = null; mismatches = 0; indexing = true;
  eng.onmessage = onEngine; eng.postMessage({ type: 'index', id }); status('Loading the recording and the sim source it was made with…'); render();
}
function onEngine({ data: m }) {
  if (m.type === 'error') { status(`Replay error: ${m.error.split('\n')[0]}`); console.error(m.error); indexing = false; return; }
  if (m.type === 'meta') { meta = m; SW = m.SW || 4; TPS = m.rec.result?.t ? m.rec.result.tick / m.rec.result.t : 30; endTick = m.rec.result?.tick || 0; buildTerrain(); fit(); renderTabs(); render(); return; }
  if (m.type === 'chunk') {
    kinds = m.kinds; for (const f of m.frames) frames.push(f); for (const s of m.snaps) snaps.push(s);
    const base = E.kind.length; for (let i = 0; i < m.events.kind.length; i++) { E.kind.push(m.events.kind[i]); const p = m.events.parent[i]; E.parent.push(p); E.tick.push(m.events.tick[i]); E.data.push(m.events.data[i]); const id = base + i + 1; if (p) { let a = kids.get(p); if (!a) kids.set(p, (a = [])); a.push(id); } const kn = kinds[m.events.kind[i]]; byKind.set(kn, (byKind.get(kn) || 0) + 1); if (kn === 'wrecked' && !wreckedAt.has(m.events.data[i][0])) wreckedAt.set(m.events.data[i][0], m.events.tick[i]); }
    for (const x of m.extra) extra.set(x.id, { ...extra.get(x.id), ...x });
    indexedTo = m.tick; mismatches = m.mismatches; if (m.endTick && m.endTick !== Infinity) endTick = m.endTick; else endTick = Math.max(endTick, m.tick);
    if (m.done) { indexing = false; const R = meta.rec.result, F = m.final; verified = !!(R && F && mismatches === 0 && F.tick === R.tick && F.winner === R.winner && F.tickets.join() === R.tickets.join() && F.kills.join() === R.kills.join()); meta.final = F; }
    newRows(base); tlDirty = true; status(indexing ? `Replaying… ${fmtT(indexedTo)} of ${fmtT(endTick)} (${Math.round(indexedTo / Math.max(1, endTick) * 100)}%) · ${E.kind.length.toLocaleString()} events` : `Replayed ${fmtT(indexedTo)} · ${E.kind.length.toLocaleString()} traced events · ${frames.length.toLocaleString()} frames`);
    badge(); if (!playing) render(false); return;
  }
}
function onProbe({ data: m }) {
  if (m.type === 'probeProgress') { probing = { ...probing, at: m.tick }; renderPane(); return; }
  if (m.type === 'probe') { probeOut = m; probing = null; renderPane(); }
  if (m.type === 'error') { probing = null; probeOut = { error: m.error }; renderPane(); }
}
const askProbe = (what) => { probing = { what, at: 0, want: Math.floor(cur) }; probeOut = null; prb.postMessage({ type: 'probe', id: recId, tick: Math.floor(cur), what }); renderPane(); };
const notice = (t) => { let n = $('#notice'); if (!n) { n = document.createElement('span'); n.id = 'notice'; n.className = 'badge bad'; n.style.cursor = 'pointer'; n.title = 'Dismiss'; n.onclick = () => n.remove(); $('#replayBadge').after(n); } n.textContent = t; };
const status = (t) => { $('#status').textContent = t; };
const badge = () => { const b = $('#replayBadge'); if (mismatches) { b.className = 'badge bad'; b.textContent = `replay diverged (${mismatches})`; } else if (indexing) { b.className = 'badge'; b.textContent = 'replaying'; } else if (verified) { b.className = 'badge ok'; b.textContent = 'exact replay ✓'; b.title = 'Every input was fed back at its tick, every request matched, and the war ended with the same tickets, kills and winner as recorded'; } else { b.className = 'badge bad'; b.textContent = 'replay ended differently'; b.title = 'Compare the result in the Recording tab'; } };

// ---- Time
const fmtT = (tick) => { const s = tick / TPS, m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const lowerBound = (arr, v, key = (x) => x) => { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (key(arr[mid]) < v) lo = mid + 1; else hi = mid; } return lo; };
const upto = (tick) => lowerBound(E.tick, tick + 1); // number of events at or before tick
const snapAt = (tick) => { const i = lowerBound(snaps, tick + 1, (s) => s.tick) - 1; return i >= 0 ? snaps[i] : snaps[0]; };
const seek = (tick) => { cur = Math.max(0, Math.min(indexedTo, tick)); render(); };

// ---- Event text, places and people
const K = (i) => kinds[E.kind[i - 1]], D = (i) => E.data[i - 1], T = (i) => E.tick[i - 1], Pa = (i) => E.parent[i - 1];
const who = (id) => { const u = meta?.soldiers[id]; return u ? `<a class="link s${u.side}" data-sol="${id}">${esc(u.name)}</a>` : id < 0 ? '<span class="dim">nobody</span>' : `#${id}`; };
const sqn = (side, id) => { const q = meta?.squads.find((s) => s.side === side && s.id === id); return `<a class="link s${side}" data-sq="${side}:${id}">${SIDE[side]} ${esc(q?.name || `squad ${id}`)}</a>`; };
const wpn = (id) => esc(meta?.names.weapons[id] || `weapon ${id}`);
const WARK = ['will', 'squad_surrender', 'surrender', 'prisoner_killed', 'desertion', 'breakdown', 'collapse', 'mutiny', 'government_falls', 'refuse_attack', 'prisoner_exchange', 'ratification_refused', 'war_end'];
const CATS = { war: WARK, death: ['kill', 'revive', 'capture', 'wrecked', 'blast', 'grenade', 'smoke', 'shell', 'mortar', 'bomb', 'smokeshell'], shots: ['shot', 'hurt'], orders: ['plan', 'command', 'issue', 'ordered'], log: ['say'], ai: ['input', 'request'] };
const CAT_NAMES = { war: 'War & surrender', death: 'Deaths & blasts', shots: 'Shots & wounds', orders: 'Orders', log: 'Log', ai: 'AI & Presidents', sim: 'Sim events', terrain: 'Terrain & weather' };
const TERRAIN = new Set(['ev:deform', 'ev:wet', 'ev:fell', 'ev:node', 'ev:nodeGone', 'ev:ignite', 'ev:trail']);
const catOf = (k) => { if (TERRAIN.has(k)) return 'terrain'; for (const [c, l] of Object.entries(CATS)) if (l.includes(k)) return c; return 'sim'; };
function text(i) {
  const k = K(i), d = D(i) || [];
  switch (k) {
    case 'shot': return `${who(d[0])} fires ${wpn(d[2])} at ${who(d[1])}`;
    case 'hurt': return `${who(d[0])} hit for ${d[2]} by ${who(d[1])} (hp ${Math.max(0, d[3])})`;
    case 'kill': return `<b>${who(d[0])} goes down</b>${d[1] >= 0 ? ` · by ${who(d[1])}` : ''}`;
    case 'blast': return `Blast ${d[2]} power, ${d[3]} m at ${d[0]}, ${d[1]}${d[5] >= 0 ? ` · ${who(d[5])}` : ''}`;
    case 'grenade': case 'smoke': return `${who(d[0])} throws ${k === 'smoke' ? 'smoke' : 'a grenade'}`;
    case 'shell': case 'mortar': case 'bomb': case 'smokeshell': return `<span class="s${d[0]}">${SIDE[d[0]]}</span> ${k} incoming at ${d[1]}, ${d[2]}${d[3] >= 0 ? ` · ${who(d[3])}` : ''}`;
    case 'will': return `<b class="s${d[0]}">${SIDE[d[0]]}'s will to fight is ${esc(d[2])}</b> (${d[1]}/100, was ${esc(d[3])})${d[5]?.length ? ` · moved most by ${d[5].map((x) => `${esc(x[0])} ${x[1] > 0 ? '+' : ''}${x[1]}`).join(', ')}` : ''}`;
    case 'squad_surrender': return `<b>${sqn(d[0], d[1])} lays down its arms</b>: ${d[2]} taken prisoner by ${sqn(d[3], d[4])}`;
    case 'surrender': return `${who(d[0])} surrenders to ${who(d[2])}`;
    case 'prisoner_killed': return `<b style="color:#ff6b4a">A prisoner, ${who(d[0])}, is killed</b> by ${who(d[1])}${d[2] ? ' · word gets out' : ''}`;
    case 'desertion': return `${who(d[0])} deserts`;
    case 'breakdown': return `${who(d[0])} breaks down under the strain${d[2] ? ' and is sent home' : ''}`;
    case 'collapse': return `<b class="s${d[0]}">The ${SIDE[d[0]]} front in sector ${d[1] + 1} collapses</b>: ${d[2]} of ${d[3]} squads broken`;
    case 'mutiny': return `${sqn(d[0], d[1])} <b>refuses its orders</b> (morale ${d[2]})`;
    case 'refuse_attack': return `<b class="s${d[0]}">The ${SIDE[d[0]]} army will not ${esc(d[1])}</b> (will ${d[2]})`;
    case 'government_falls': return `<b class="s${d[0]}">The ${SIDE[d[0]]} government falls</b>: ${esc(d[1])} is out (${esc(d[2])})`;
    case 'prisoner_exchange': return `Prisoners exchanged: ${d[1]} home to Azure, ${d[0]} to Crimson`;
    case 'ratification_refused': return `<b style="color:#ffd25a">The peace is not ratified</b>: ${esc(d[0])}`;
    case 'war_end': return `<b style="color:#c8f135">The war ends: ${esc(String(d[0]).replace(/_/g, ' '))}</b>${d[1] >= 0 ? ` · ${SIDE[d[1]]} prevails` : ''} · ${esc(d[2])}`;
    case 'plan': return `<span class="s${d[0]}">${SIDE[d[0]]} staff</span> re-plan · posture ${esc(d[2])} · aggression ${d[3]} · ${d[4]} reinforcements${d[1] >= 0 ? ` · general ${who(d[1])}` : ''}`;
    case 'revive': return `${who(d[1])} brings ${who(d[0])} back`;
    case 'capture': return `<b class="s${d[1]}">${SIDE[d[1]]} takes ${esc(d[0])}</b>${d[2] >= 0 ? ` from ${SIDE[d[2]]}` : ''}`;
    case 'wrecked': return `Cover destroyed: ${esc(d[1])} at ${d[2]}, ${d[3]}`;
    case 'command': return `<span class="s${d[0]}">${SIDE[d[0]]} command</span> (${who(d[1])}): ${esc(d[2])}`;
    case 'issue': return `Order to ${sqn(d[0], d[1])}: ${esc(d[5])} → ${d[2]}, ${d[3]} as ${esc(d[4])}${d[6] ? ` · priority ${d[6]}` : ''}`;
    case 'ordered': return `${sqn(d[0], d[1])} takes up its order`;
    case 'say': return `<span class="${d[1] === 'blue' ? 's0' : d[1] === 'red' ? 's1' : ''}">${esc(d[0])}</span> <span class="dim">${esc(d[2])}</span>`;
    case 'input': return `<b>⇢ ${esc(d[0])}.${esc(d[1])}</b> ${esc(d[2])}`;
    case 'request': return `⇠ asks ${d[0] === 'nation' ? 'the President' : 'the adviser'}: ${esc(d[2])} ${esc(d[1])}${d[3] >= 0 ? ` (${SIDE[d[3]]})` : ''}`;
    default: { const r1 = (v, d = 0) => (typeof v === 'number' ? Math.round(v * 10) / 10 : Array.isArray(v) ? v.slice(0, 8).map((x) => r1(x, d + 1)) : v && typeof v === 'object' ? (d > 1 ? '{…}' : Object.fromEntries(Object.entries(v).slice(0, 6).map(([k, x]) => [k, r1(x, d + 1)]))) : typeof v === 'string' && v.length > 80 ? `${v.slice(0, 80)}…` : v); const parts = (Array.isArray(d) ? d.slice(1) : [d]).map(r1); return `<span class="dim">${esc(k.replace(/^ev:/, ''))}</span> ${esc(JSON.stringify(parts).slice(1, -1).slice(0, 200))}`; }
  }
}
const plainText = (i) => text(i).replace(/<[^>]+>/g, '');
function involves(i, s) {
  const k = K(i), d = D(i) || [];
  if (s.type === 'soldier') { const id = s.id; return k === 'shot' || k === 'hurt' || k === 'kill' ? d[0] === id || d[1] === id : k === 'blast' ? d[5] === id : k === 'grenade' || k === 'smoke' ? d[0] === id : CATS.death.includes(k) ? d[3] === id : k === 'command' ? d[1] === id : k === 'revive' ? d[0] === id || d[1] === id : k === 'say' ? String(d[0]).includes(meta.soldiers[id].name) : false; }
  if (s.type === 'squad') { const [side, q] = s.id; if (k === 'issue' || k === 'ordered') return d[0] === side && d[1] === q; if (k === 'shot' || k === 'hurt' || k === 'kill') { const a = meta.soldiers[d[0]], b = meta.soldiers[d[1]]; return (a && a.side === side && a.squad === q) || (b && b.side === side && b.squad === q); } }
  return false;
}
// Where an event happened, at the playhead's frame (for tracers and the causal chain on the map).
const posOf = (id, f) => { if (!f || id < 0) return null; const x = f.pos[id * 2], y = f.pos[id * 2 + 1]; return x < 0 ? null : [x / 20, y / 20]; };
function evPos(i, f) {
  const k = K(i), d = D(i) || [];
  if (k === 'shot') return [d[3], d[4]]; if (k === 'hurt' || k === 'kill') return posOf(d[0], frameAt(T(i)));
  if (k === 'blast') return [d[0], d[1]]; if (k === 'squad_surrender') return [d[5], d[6]]; if (k === 'surrender' || k === 'desertion' || k === 'breakdown' || k === 'prisoner_killed') return posOf(d[0], frameAt(T(i))); if (k === 'grenade' || k === 'smoke') return [d[1], d[2]]; if (CATS.death.includes(k)) return [d[1], d[2]];
  if (k === 'command') return d[3] != null ? [d[3], d[4]] : null; if (k === 'capture') return [d[3], d[4]]; if (k === 'wrecked') return [d[2], d[3]]; if (k === 'revive') return posOf(d[0], frameAt(T(i))); if (k === 'issue') return d[2] >= 0 ? [d[2], d[3]] : null; if (k === 'say') return d[3] != null ? [d[3], d[4]] : null;
  return null;
}

// ---- Feed (virtualised: hundreds of thousands of rows stay smooth)
let rows = [];
const emptyPoll = (i) => K(i) === 'input' && D(i)[1] === 'poll' && !(kids.get(i)?.length) && i < E.kind.length; // a poll that found nothing to ask: noise in the feed
const passes = (i) => { const k = K(i), c = catOf(k); if (!ui.cats.has(c) || emptyPoll(i)) return false; if (ui.mine && (!sel || !involves(i, sel))) return false; if (ui.q && !plainText(i).toLowerCase().includes(ui.q)) return false; return true; };
const rebuildRows = () => { rows = []; for (let i = 1; i <= E.kind.length; i++) if (passes(i)) rows.push(i); renderFeed(true); };
const newRows = (base) => { for (let i = base + 1; i <= E.kind.length; i++) if (passes(i)) rows.push(i); renderFeed(); };
let feedVisible = 0;
function renderFeed(force) {
  const feed = $('#feed'), inner = $('#feedIn'), RH = 20, n = ui.follow ? lowerBound(rows, upto(Math.floor(cur)) + 1) : rows.length;
  const changed = n !== feedVisible; feedVisible = n; inner.style.height = `${n * RH}px`;
  if (ui.follow && (changed || force)) feed.scrollTop = n * RH;
  const top = feed.scrollTop, h = feed.clientHeight, a = Math.max(0, Math.floor(top / RH) - 5), b = Math.min(n, Math.ceil((top + h) / RH) + 5);
  let html = ''; for (let r = a; r < b; r++) { const i = rows[r]; html += `<div class="row ${i === selEv ? 'sel' : ''} ${T(i) > cur ? 'future' : ''}" style="top:${r * RH}px" data-ev="${i}"><span class="tk">${fmtT(T(i))} <span class="dim">${T(i)}</span></span><span class="k">${esc(K(i))}</span>${text(i)}</div>`; }
  inner.innerHTML = html; $('#count').textContent = `${n.toLocaleString()} of ${E.kind.length.toLocaleString()} events`;
}
$('#feed').addEventListener('scroll', () => { if (ui.follow && Math.abs($('#feed').scrollTop + $('#feed').clientHeight - feedVisible * 20) > 40) { /* the user scrolled away: stop following */ } renderFeed(); }, { passive: true });
function renderChips() { $('#chips').innerHTML = Object.entries(CAT_NAMES).map(([c, n]) => `<button class="chip ${ui.cats.has(c) ? 'on' : ''}" data-cat="${c}">${n}</button>`).join(' '); }

// ---- Map
const cv = $('#map'), ctx = cv.getContext('2d'); let terrain = null, view = { x: 0, y: 0, s: 4 }, dpr = 1;
function buildTerrain() {
  const { heights, HW, HS, water } = meta, HH = Math.round(heights.length / HW); let lo = Infinity, hi = -Infinity; for (const h of heights) { if (h < lo) lo = h; if (h > hi) hi = h; }
  const c = document.createElement('canvas'); c.width = HW; c.height = HH; const g = c.getContext('2d'), img = g.createImageData(HW, HH);
  for (let j = 0; j < HH; j++) for (let i = 0; i < HW; i++) { const h = heights[i + j * HW], v = (h - lo) / (hi - lo || 1), o = (i + j * HW) * 4, wet = water != null && h < water; const sh = i > 0 ? (h - heights[i - 1 + j * HW]) * 6 : 0; img.data[o] = wet ? 30 : 38 + v * 40 + sh; img.data[o + 1] = wet ? 60 : 48 + v * 46 + sh; img.data[o + 2] = wet ? 92 : 34 + v * 26 + sh; img.data[o + 3] = 255; }
  g.putImageData(img, 0, 0); terrain = { c, w: HW * HS, h: HH * HS };
}
const fit = () => { const r = cv.getBoundingClientRect(); if (!meta) return; view.s = Math.min(r.width / meta.L, r.height / meta.W) * 0.96; view.x = meta.L / 2; view.y = meta.W / 2; };
const toS = (x, y) => [(x - view.x) * view.s + cv.clientWidth / 2, (y - view.y) * view.s + cv.clientHeight / 2];
const toW = (px, py) => [(px - cv.clientWidth / 2) / view.s + view.x, (py - cv.clientHeight / 2) / view.s + view.y];
const frameAt = (tick) => { const i = lowerBound(frames, tick + 1, (f) => f.tick) - 1; return frames[Math.max(0, i)]; };
function soldierXY(id, tick) { // interpolated between the two frames around the playhead
  const i = lowerBound(frames, tick + 1e-9, (f) => f.tick) - 1, a = frames[Math.max(0, i)], b = frames[Math.min(frames.length - 1, i + 1)]; if (!a) return null;
  const ax = a.pos[id * 2], ay = a.pos[id * 2 + 1]; if (ax < 0) return null; const bx = b.pos[id * 2], by = b.pos[id * 2 + 1];
  const k = b.tick > a.tick && bx >= 0 ? Math.min(1, Math.max(0, (tick - a.tick) / (b.tick - a.tick))) : 0; return [(ax + (bx - ax) * k) / 20, (ay + (by - ay) * k) / 20];
}
function drawMap() {
  const w = cv.clientWidth, h = cv.clientHeight; dpr = devicePixelRatio || 1; if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#0b0d10'; ctx.fillRect(0, 0, w, h); if (!meta) return;
  if (cine) { const rot = cineCamera(); ctx.translate(w / 2, h / 2); ctx.rotate(rot); ctx.translate(-w / 2, -h / 2); } // the witness faces up the screen
  const [ox, oy] = toS(0, 0); ctx.imageSmoothingEnabled = true; if (terrain) ctx.drawImage(terrain.c, ox, oy, terrain.w * view.s, terrain.h * view.s);
  for (const o of meta.cover) { const wt = wreckedAt.get(o[6]); if (wt !== undefined && wt <= cur) { ctx.strokeStyle = '#ff9a5a30'; const [x, y] = toS(o[0] - o[2], o[1] - o[3]); ctx.strokeRect(x, y, Math.max(1, o[2] * 2 * view.s), Math.max(1, o[3] * 2 * view.s)); continue; } ctx.fillStyle = '#ffffff22'; const [x, y] = toS(o[0] - o[2], o[1] - o[3]); ctx.fillRect(x, y, Math.max(1, o[2] * 2 * view.s), Math.max(1, o[3] * 2 * view.s)); } // cover destroyed by now is drawn as a faint outline
  for (const s of meta.settlements) { const [x, y] = toS(s.x, s.y); ctx.strokeStyle = '#ffffff30'; ctx.beginPath(); ctx.arc(x, y, s.R * view.s, 0, 7); ctx.stroke(); ctx.fillStyle = '#ffffff70'; ctx.font = '11px system-ui'; ctx.fillText(s.name, x + 4, y - 4); }
  const f = frameAt(Math.floor(cur)); if (!f) return;
  if (f.lines) { ctx.strokeStyle = '#c8f13540'; ctx.setLineDash([4, 4]); const lanes = f.lines.length; f.lines.forEach((lx, i) => { const [x0, y0] = toS(lx, meta.W * i / lanes), [, y1] = toS(lx, meta.W * (i + 1) / lanes); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y1); ctx.stroke(); }); ctx.setLineDash([]); }
  for (const o of meta.objectives) { const [x, y] = toS(o.x, o.y); ctx.strokeStyle = '#ffe27a'; ctx.strokeRect(x - 5, y - 5, 10, 10); }
  // Tracers and blasts from the last moments.
  if (ui.trails && E.kind.length) {
    const a = upto(Math.floor(cur) - 12), b = upto(Math.floor(cur));
    for (let i = a + 1; i <= b; i++) { const k = K(i), d = D(i); if (k === 'shot') { const tp = posOf(d[1], f); if (!tp) continue; const [x0, y0] = toS(d[3], d[4]), [x1, y1] = toS(tp[0], tp[1]), sh = meta.soldiers[d[0]]; ctx.strokeStyle = sh?.side ? '#ff9a7a90' : '#9ad0ff90'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); } }
    const a2 = upto(Math.floor(cur) - 45); for (let i = a2 + 1; i <= b; i++) if (K(i) === 'blast') { const d = D(i), age = (cur - T(i)) / 45, [x, y] = toS(d[0], d[1]); ctx.strokeStyle = `rgba(255,170,60,${1 - age})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, Math.max(3, d[3] * view.s * (0.4 + age)), 0, 7); ctx.stroke(); ctx.lineWidth = 1; }
  }
  // Trucks.
  const n = meta.soldiers.length; for (let k = 0; k < meta.trucks; k++) { const x = f.pos[n * 2 + k * 3], y = f.pos[n * 2 + k * 3 + 1]; if (x < 0) continue; const [sx, sy] = toS(x / 20, y / 20); ctx.fillStyle = f.pos[n * 2 + k * 3 + 2] ? '#d8d0b0' : '#555'; ctx.fillRect(sx - 4, sy - 3, 8, 6); }
  // Soldiers.
  const r = Math.max(2, Math.min(5, view.s * 0.45));
  for (let id = 0; id < n; id++) {
    const p = soldierXY(id, cur); if (!p) continue; const [x, y] = toS(p[0], p[1]), u = meta.soldiers[id], hp = f.st[id * SW], pose = f.st[id * SW + 1], down = hp <= 0 || pose === 6 || pose === 7;
    if (down) { ctx.strokeStyle = u.side ? '#ff5a5a80' : '#5aa7ff80'; ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke(); continue; }
    if (SW >= 10 && f.st[id * SW + 6] > 60) { ctx.fillStyle = `rgba(255,220,120,${f.st[id * SW + 6] / 700})`; ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 7); ctx.fill(); } // pinned down
    ctx.fillStyle = COL[u.side]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    if (SW >= 10 && f.st[id * SW + 8] & 128) { ctx.strokeStyle = '#ff3b3b'; ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, 7); ctx.stroke(); } // hunting the one who killed their mate
    if (hp < 100) { ctx.fillStyle = '#000a'; ctx.fillRect(x - r, y - r - 4, r * 2, 2); ctx.fillStyle = hp > 50 ? '#7fe36a' : '#ff6b4a'; ctx.fillRect(x - r, y - r - 4, r * 2 * hp / 100, 2); }
    if (ui.labels && view.s > 5) { ctx.fillStyle = '#ffffffb0'; ctx.font = '10px system-ui'; ctx.fillText(u.name, x + r + 2, y + 3); }
  }
  // The selection.
  const ring = (id, c) => { const p = soldierXY(id, cur); if (!p) return; const [x, y] = toS(p[0], p[1]); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 7); ctx.stroke(); ctx.lineWidth = 1; };
  if (sel?.type === 'soldier') ring(sel.id, '#c8f135'); if (sel?.type === 'squad') meta.soldiers.forEach((u) => { if (u.side === sel.id[0] && u.squad === sel.id[1]) ring(u.id, '#c8f13590'); });
  if (cine && cine.witness >= 0 && cine.pos) { const wp = soldierXY(cine.witness, cur); if (wp) { const [x0, y0] = toS(wp[0], wp[1]), [x1, y1] = toS(cine.pos[0], cine.pos[1]), a = Math.atan2(y1 - y0, x1 - x0), L = Math.hypot(x1 - x0, y1 - y0) + 40; const g = ctx.createRadialGradient(x0, y0, 0, x0, y0, L); g.addColorStop(0, 'rgba(255,240,200,0.28)'); g.addColorStop(1, 'rgba(255,240,200,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.arc(x0, y0, L, a - 0.45, a + 0.45); ctx.closePath(); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x0, y0, 7, 0, 7); ctx.stroke(); ctx.lineWidth = 1; } } // the witness and what they could see
  // The selected event's causal chain, drawn as a path from first cause to the event.
  if (ui.causeOverlay && selEv) {
    const chain = []; for (let i = selEv, g = 0; i && g < 60; i = Pa(i), g++) chain.push(i); const pts = chain.map((i) => [i, evPos(i, f)]).filter((q) => q[1]).reverse();
    ctx.strokeStyle = '#c8f135'; ctx.setLineDash([5, 3]); ctx.beginPath(); pts.forEach(([, p], k) => { const [x, y] = toS(p[0], p[1]); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '11px system-ui'; for (const [i, p] of pts) { const [x, y] = toS(p[0], p[1]); ctx.fillStyle = '#c8f135'; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); ctx.fillStyle = '#000c'; const label = K(i); ctx.fillRect(x + 5, y - 9, ctx.measureText(label).width + 6, 13); ctx.fillStyle = '#c8f135'; ctx.fillText(label, x + 8, y + 1); }
  }
  if (cine) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); cineOverlay(w, h); }
}
// ---- Cinematic: the war's notable moments, one after another, each seen through the eyes of a soldier who was there.
// The map turns so the witness faces the event, the camera closes in behind them, time slows, and a caption says who saw
// what, from how far, and what it was to them.
let cine = null; // { list, idx, i, from, until, witness, ev, pos, rot }
const NOTABLE = { war_end: 100, government_falls: 90, collapse: 80, squad_surrender: 75, capture: 70, mutiny: 65, prisoner_killed: 70, refuse_attack: 55 };
function notables() {
  const out = []; for (let i = 1; i <= E.kind.length; i++) { const k = K(i), d = D(i); let w = NOTABLE[k] || 0;
    if (k === 'kill') { const v = meta.soldiers[d[0]]; w = (v?.rank >= 3 ? 60 : 0) + ((kids.get(i) || []).some((c) => K(c) === 'say') ? 30 : 0); }
    if (k === 'blast' && d[2] >= 150) w = 40;
    if (w > 0) { const pos = cinePos(i); if (pos && witnessFor(i, pos) >= 0) out.push([i, w]); } }
  out.sort((a, b) => T(a[0]) - T(b[0])); const keep = []; for (const [i, w] of out) { const prev = keep.at(-1); if (prev && T(i) - T(prev[0]) < 8 * TPS) { if (w > prev[1]) keep[keep.length - 1] = [i, w]; } else keep.push([i, w]); }
  return keep.map((q) => q[0]);
}
// Where a moment happened. News with no place of its own (a government falls, the war ends) is shown where it reaches the
// soldiers: the middle of that side's front.
function cinePos(i) { const p = evPos(i, frameAt(T(i))); if (p) return p; const k = K(i), d = D(i) || [], f = frameAt(T(i)); if (!f?.lines) return null; const side = k === 'government_falls' || k === 'refuse_attack' || k === 'collapse' || k === 'mutiny' ? d[0] : k === 'war_end' ? (d[1] >= 0 ? 1 - d[1] : 0) : null; if (side === null) return null;
  const lx = f.lines.reduce((a, v) => a + v, 0) / f.lines.length; return [lx + (side ? 12 : -12), meta.W / 2]; }
function involved(i) { const k = K(i), d = D(i) || []; return new Set(k === 'kill' || k === 'hurt' || k === 'shot' ? [d[0], d[1]] : k === 'surrender' || k === 'desertion' || k === 'breakdown' ? [d[0]] : k === 'prisoner_killed' ? [d[0], d[1]] : []); }
function witnessFor(i, pos) { const f = frameAt(Math.max(0, T(i) - 15)); let best = -1, bd = evPos(i, f) ? 45 : 90; const skip = involved(i); const victim = K(i) === 'kill' ? meta.soldiers[D(i)[0]] : null;
  for (let id = 0; id < meta.soldiers.length; id++) { if (skip.has(id)) continue; const p = posOf(id, f); if (!p || f.st[id * SW] <= 0) continue; let d = Math.hypot(p[0] - pos[0], p[1] - pos[1]); if (d < 4) continue; if (victim && meta.soldiers[id].side === victim.side && meta.soldiers[id].squad === victim.squad) d *= 0.6; /* a squadmate sees it hardest */ if (d < bd) { bd = d; best = id; } }
  return best; }
function cineGo(n) {
  if (!cine) return; cine.idx = n; if (n < 0 || n >= cine.list.length) { cineStop(); return; } const i = cine.list[n], pos = cinePos(i); const w = pos ? witnessFor(i, pos) : -1;
  Object.assign(cine, { i, pos, witness: w, from: Math.max(0, T(i) - 4 * TPS), until: T(i) + 3 * TPS }); cur = cine.from; selEv = i; setPlay(true); speed = 0.5;
}
function cineStart() { if (!meta || indexing) { status('The cinematic view opens once the replay has finished.'); return; } const list = notables(); if (!list.length) { status('No notable moments found in this war.'); return; } cine = { list, idx: 0, prevSpeed: speed, prevView: { ...view } }; $('#cine').classList.add('on'); $('#legend').style.display = 'none'; cineGo(0); }
function cineStop() { if (!cine) return; speed = cine.prevSpeed; Object.assign(view, cine.prevView); cine = null; $('#cine').classList.remove('on'); $('#legend').style.display = ''; setPlay(false); render(); }
function cineCamera() { // the witness's eyes: behind them, facing the event
  if (!cine?.pos) return 0; const wp = cine.witness >= 0 ? soldierXY(cine.witness, cur) : null; const [ex, ey] = cine.pos;
  if (!wp) { view.x = ex; view.y = ey; view.s = 9; return 0; } const ang = Math.atan2(ey - wp[1], ex - wp[0]); const d = Math.hypot(ex - wp[0], ey - wp[1]);
  view.x = wp[0] + (ex - wp[0]) * 0.45; view.y = wp[1] + (ey - wp[1]) * 0.45; view.s = Math.max(5, Math.min(16, Math.min(cv.clientWidth, cv.clientHeight) * 0.6 / Math.max(8, d))); return -(ang + Math.PI / 2); }
function cineOverlay(w, h) {
  const i = cine.i, k = K(i), bar = Math.round(h * 0.1); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, bar); ctx.fillRect(0, h - bar, w, bar);
  ctx.fillStyle = '#c8f135'; ctx.font = '600 13px system-ui'; ctx.fillText(`${(cine.idx + 1)}/${cine.list.length} · ${fmtT(T(i))} · ${k.replace(/_/g, ' ').toUpperCase()}`, 16, bar * 0.62);
  ctx.fillStyle = '#8b95a5'; ctx.font = '12px system-ui'; ctx.textAlign = 'right'; ctx.fillText('←/→ previous/next · Esc to leave', w - 16, bar * 0.62); ctx.textAlign = 'left';
  ctx.fillStyle = '#e8edf5'; ctx.font = '15px system-ui'; ctx.fillText(plainText(i).slice(0, 140), 16, h - bar + bar * 0.42);
  if (cine.witness >= 0) { const u = meta.soldiers[cine.witness], f = frameAt(Math.floor(cur)), wp = soldierXY(cine.witness, cur), d = wp && cine.pos ? Math.round(Math.hypot(cine.pos[0] - wp[0], cine.pos[1] - wp[1])) : '?'; const v = K(i) === 'kill' ? meta.soldiers[D(i)[0]] : null;
    const rel = v ? (v.side === u.side ? (v.squad === u.squad ? `, their squadmate` : ', a comrade') : ', the enemy') : ''; const fear = SW >= 10 ? ` · fear ${Math.round(f.st[cine.witness * SW + 5] / 2.55)}%` : '';
    ctx.fillStyle = COL[u.side]; ctx.font = '13px system-ui'; ctx.fillText(`Seen by ${u.name} (${u.role}, ${SIDE[u.side]} ${u.squadName}), ${d} m away${rel ? ` · watching ${v.name}${rel}` : ''}${fear}`, 16, h - bar + bar * 0.78); }
  else { ctx.fillStyle = '#8b95a5'; ctx.font = '13px system-ui'; ctx.fillText('No one was close enough to see it.', 16, h - bar + bar * 0.78); }
}
let drag = null;
cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(), [wx, wy] = toW(e.clientX - r.left, e.clientY - r.top), k = Math.exp(-e.deltaY * 0.0015); view.s = Math.max(0.5, Math.min(80, view.s * k)); const [nx, ny] = toW(e.clientX - r.left, e.clientY - r.top); view.x += wx - nx; view.y += wy - ny; drawMap(); }, { passive: false });
cv.addEventListener('mousedown', (e) => { if (cine) return; drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }; });
addEventListener('mousemove', (e) => {
  if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true; view.x = drag.vx - dx / view.s; view.y = drag.vy - dy / view.s; drawMap(); return; }
  if (e.target !== cv || !meta) { $('#hover').style.display = 'none'; return; } const r = cv.getBoundingClientRect(), id = pick(e.clientX - r.left, e.clientY - r.top), hv = $('#hover');
  if (id < 0) { hv.style.display = 'none'; return; } const u = meta.soldiers[id], f = frameAt(Math.floor(cur)); hv.style.display = 'block'; hv.style.left = `${e.clientX - r.left + 12}px`; hv.style.top = `${e.clientY - r.top + 8}px`; hv.innerHTML = `<b class="s${u.side}">${esc(u.name)}</b> · ${esc(u.role)} · ${esc(u.squadName)}<br>hp ${f.st[id * SW]} · ${esc(meta.names.actions[f.st[id * SW + 3]] || '')} · ${wpn(f.st[id * SW + 2])}`;
});
addEventListener('mouseup', (e) => { if (cine) { drag = null; return; } if (drag && !drag.moved && e.target === cv) { const r = cv.getBoundingClientRect(), id = pick(e.clientX - r.left, e.clientY - r.top); select(id >= 0 ? { type: 'soldier', id } : null); } drag = null; });
const pick = (px, py) => { let best = -1, bd = 10; for (let id = 0; id < meta.soldiers.length; id++) { const p = soldierXY(id, cur); if (!p) continue; const [x, y] = toS(p[0], p[1]), d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = id; } } return best; };

// ---- Timeline
const tl = $('#tl'), tg = tl.getContext('2d'); let tlBase = null, tlDirty = true;
function drawTimeline() {
  const w = tl.clientWidth, h = tl.clientHeight, d = devicePixelRatio || 1; if (tl.width !== w * d) { tl.width = w * d; tl.height = h * d; tlDirty = true; }
  const span = Math.max(endTick, indexedTo, 1), X = (tick) => tick / span * w;
  if (tlDirty) {
    tlDirty = false; tlBase = document.createElement('canvas'); tlBase.width = tl.width; tlBase.height = tl.height; const g = tlBase.getContext('2d'); g.scale(d, d); g.fillStyle = '#161a21'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff08'; g.fillRect(0, 0, X(indexedTo), h);
    const bins = new Map(); let mx = 1; for (let i = 1; i <= E.kind.length; i++) { const k = K(i); if (k === 'kill') { const s = Math.floor(X(T(i))); const v = (bins.get(s) || [0, 0]); v[meta.soldiers[D(i)[0]]?.side ?? 0]++; bins.set(s, v); mx = Math.max(mx, v[0] + v[1]); } }
    for (const [x, v] of bins) { const a = v[0] / mx * (h - 18), b = v[1] / mx * (h - 18); g.fillStyle = '#5aa7ffb0'; g.fillRect(x, h - a, 1, a); g.fillStyle = '#ff5a5ab0'; g.fillRect(x, h - a - b, 1, b); }
    for (let i = 1; i <= E.kind.length; i++) { const k = K(i); if (k === 'input' && (D(i)[1] === 'apply' || D(i)[1] === 'directive')) { g.fillStyle = D(i)[0] === 'nation' ? '#ffd25a' : '#a08a40'; g.fillRect(X(T(i)), 0, 1.5, D(i)[0] === 'nation' ? 12 : 6); } else if (k === 'command') { g.fillStyle = '#ffffff50'; g.fillRect(X(T(i)), 13, 1, 4); } }
    if (frames.length && frames[0].tickets) { const t0 = frames[0].tickets, lo = Math.min(...frames.at(-1).tickets.map((v, i) => v - t0[i])), span2 = Math.max(1, -lo); [0, 1].forEach((side) => { g.strokeStyle = side ? '#ff5a5a80' : '#5aa7ff80'; g.beginPath(); for (let k = 0; k < frames.length; k += 10) { const f = frames[k], y = 18 + (t0[side] - f.tickets[side]) / span2 * (h - 22); if (k) g.lineTo(X(f.tick), y); else g.moveTo(X(f.tick), y); } g.stroke(); }); } // reinforcements spent, per side
    if (frames.length && frames[0].will) [0, 1].forEach((side) => { g.strokeStyle = side ? '#ff5a5a' : '#5aa7ff'; g.setLineDash([3, 3]); g.beginPath(); for (let k = 0; k < frames.length; k += 10) { const y = 2 + (100 - frames[k].will[side]) / 100 * (h - 6); if (k) g.lineTo(X(frames[k].tick), y); else g.moveTo(X(frames[k].tick), y); } g.stroke(); g.setLineDash([]); }); // will to fight (dashed, top = 100)
    for (let k = 0; k < frames.length; k += 30) if (frames[k].truce) { g.fillStyle = '#ffffff10'; g.fillRect(X(frames[k].tick), 0, X(frames[k].tick + 90) - X(frames[k].tick), h); } // ceasefires
    g.fillStyle = '#8b95a5'; g.font = '10px system-ui'; for (let s = 0; s <= span / TPS; s += 60) { const x = X(s * TPS); g.fillRect(x, h - 3, 1, 3); if (s % 300 === 0) g.fillText(`${s / 60}m`, x + 2, h - 4); }
  }
  tg.setTransform(1, 0, 0, 1, 0, 0); tg.drawImage(tlBase, 0, 0); tg.setTransform(d, 0, 0, d, 0, 0); tg.fillStyle = '#c8f135'; tg.fillRect(X(cur) - 1, 0, 2, h);
  if (selEv) { tg.fillStyle = '#fff'; tg.fillRect(X(T(selEv)) - 0.5, 0, 1, h); }
}
let tlDrag = false; const tlSeek = (e) => { const r = tl.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * Math.max(endTick, indexedTo)); };
tl.addEventListener('mousedown', (e) => { tlDrag = true; tlSeek(e); }); addEventListener('mousemove', (e) => { if (tlDrag) tlSeek(e); }); addEventListener('mouseup', () => { tlDrag = false; });

// ---- Inspector
const TABS = { inspect: 'Inspect', ending: 'Ending', cause: 'Causality', pres: 'Presidents', snap: 'Snapshot', state: 'Full state', rec: 'Recording' };
function renderTabs() { $('#tabs').innerHTML = Object.entries(TABS).map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${n}</button>`).join(''); }
const kv = (pairs) => `<table class="kv">${pairs.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;
const FLAGS = ['taking cover', 'moving to a spot', 'holding', 'carrying', 'on a work job', 'in a billet', 'has a close mate', 'hunting their nemesis'];
const flagText = (v) => FLAGS.filter((_, k) => v >> k & 1).join(' · ');
const STAT = ['hp', 'kills', 'ammo', 'mags', 'revives', 'merit', 'deaths', 'squad morale', 'rank', 'wars', 'career kills', 'feelers', 'heat', 'recoil'];
function paneInspect() {
  if (!meta) return '<p class="empty">Open a recording.</p>';
  const f = frameAt(Math.floor(cur)), sn = snapAt(Math.floor(cur))?.s;
  if (sel?.type === 'soldier') {
    const id = sel.id, u = meta.soldiers[id], hp = f?.st[id * SW] ?? 0, p = soldierXY(id, cur), q = sn?.soldiers ? sn.soldiers.slice(id * 14, id * 14 + 14) : null;
    const evs = []; const n = upto(Math.floor(cur)); for (let i = n; i >= 1 && evs.length < 40; i--) { const k = K(i); if (k !== 'shot' && involves(i, sel)) evs.push(i); }
    const tally = { shots: 0, hits: 0, kills: 0, hurt: 0, down: 0 }; for (let i = 1; i <= n; i++) { const k = K(i), d = D(i); if (k === 'shot' && d[0] === id) tally.shots++; else if (k === 'hurt') { if (d[1] === id) tally.hits++; if (d[0] === id) tally.hurt++; } else if (k === 'kill') { if (d[1] === id) tally.kills++; if (d[0] === id) tally.down++; } }
    return `<h3 class="s${u.side}">${esc(u.name)}</h3><p>${esc(meta.names.ranks[q?.[8] ?? u.rank] || '')} · ${esc(u.role)} · ${sqn(u.side, u.squad)} · #${id}</p>
      <div class="bar"><i style="width:${hp}%;background:${hp > 50 ? '#7fe36a' : '#ff6b4a'}"></i></div>
      <h4>At ${fmtT(cur)} (tick ${Math.floor(cur)})</h4>${kv([['Position', p ? `${p[0].toFixed(1)}, ${p[1].toFixed(1)}` : hp > 0 ? 'off the field: riding a truck' : 'off the field: down, awaiting return from HQ'], ['Doing', esc(meta.names.actions[f?.st[id * SW + 3]] || '')], ['Pose', esc(meta.names.poses[f?.st[id * SW + 1]] || '')], ['Weapon', wpn(f?.st[id * SW + 2])], ...(SW >= 10 ? [['Ammo in weapon', f.st[id * SW + 4]], ['Fear', `${Math.round(f.st[id * SW + 5] / 2.55)}%`], ['Suppression', `${Math.round(f.st[id * SW + 6] / 2.55)}%`], ['Combat stress', f.st[id * SW + 7]], ['Squad morale', Math.round(f.st[id * SW + 9] / 2.55)], ['State', flagText(f.st[id * SW + 8]) || '—']] : []), ...(q ? STAT.map((s, k) => [s, q[k]]) : [])])}
      <h4>Talent</h4>${kv([['Aim', u.aim], ['Composure', u.composure], ['Decision', u.decision], ['Speed', u.speed], ['Wars before this', u.wars]])}
      <h4>So far (traced)</h4>${kv([['Shots fired', tally.shots], ['Hits landed', `${tally.hits}${tally.shots ? ` (${Math.round(tally.hits / tally.shots * 100)}%)` : ''}`], ['Put down', tally.kills], ['Times hit', tally.hurt], ['Times down', tally.down]])}
      <p><button data-probe="soldier">Every field, mind and memories at this tick</button></p>${probeBlock('soldier')}
      <h4>Recent events (latest first, shots omitted)</h4>${evs.map((i) => `<div class="mono" style="font-size:12px"><a class="link" data-ev="${i}">${fmtT(T(i))}</a> ${text(i)}</div>`).join('') || '<p class="dim">Nothing yet.</p>'}`;
  }
  if (sel?.type === 'squad') {
    const [side, sid] = sel.id, S = sn?.squads?.find((s) => s.side === side && s.id === sid), members = meta.soldiers.filter((u) => u.side === side && u.squad === sid);
    return `<h3 class="s${side}">${SIDE[side]} ${esc(S?.name || '')}</h3>${S ? tree(S, 'squad (snapshot)', true) : ''}<h4>Members</h4>${members.map((u) => `<div>${who(u.id)} <span class="dim">${esc(u.role)} · hp ${f?.st[u.id * SW] ?? '?'}</span></div>`).join('')}<p><button data-probe="squad">Every field of this squad at this tick</button></p>${probeBlock('squad')}`;
  }
  return `<p class="dim">Click a soldier on the map or any name in the feed. Click an event to trace its causes and effects.</p>${sn ? `<h4>Sides at ${fmtT(cur)}</h4>${(sn.sides || []).map((s, i) => `<div class="card"><b class="s${i}">${SIDE[i]}</b> ${kv(Object.entries(s).filter(([, v]) => typeof v !== 'object').slice(0, 18).map(([k, v]) => [esc(k), esc(v)]))}</div>`).join('')}` : ''}
    <h4>Event counts (whole war)</h4>${kv([...byKind.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => [esc(k), n.toLocaleString()]))}`;
}
function probeBlock(kind) {
  if (probing && probing.what && (kind === 'all' ? !probing.what.soldier && !probing.what.squad : probing.what[kind] !== undefined)) return `<p class="dim">Replaying to tick ${probing.want}… ${probing.at ? `(at ${probing.at})` : ''}</p>`;
  if (!probeOut) return ''; if (probeOut.error) return `<pre>${esc(probeOut.error)}</pre>`;
  const w = probeOut.what || {}; if (kind === 'soldier' && w.soldier === undefined) return ''; if (kind === 'squad' && !w.squad) return ''; if (kind === 'all' && (w.soldier !== undefined || w.squad)) return '';
  return `<p class="dim">Exact state at tick ${probeOut.tick} (${fmtT(probeOut.tick)})${probeOut.tick !== Math.floor(cur) ? ' — the playhead has moved since; ask again to refresh' : ''}</p>${Object.entries(probeOut.body).map(([k, v]) => tree(v, k, k === 'mind' || k === 'soldier' || k === 'squad')).join('')}`;
}
function paneCause() {
  if (!selEv) return '<p class="empty">Select an event in the feed (or a link anywhere) to see what caused it and everything it led to.</p>';
  const chain = []; for (let i = Pa(selEv), g = 0; i && g < 200; i = Pa(i), g++) chain.push(i);
  const ex = extra.get(selEv), counts = new Map(); let total = 0; const stack = [...(kids.get(selEv) || [])]; while (stack.length && total < 200000) { const i = stack.pop(); total++; counts.set(K(i), (counts.get(K(i)) || 0) + 1); for (const c of kids.get(i) || []) stack.push(c); }
  return `<h3>${esc(K(selEv))} <span class="dim">#${selEv} · ${fmtT(T(selEv))} · tick ${T(selEv)}</span></h3><p>${text(selEv)}</p><p><a class="link" data-seek="${T(selEv)}">Seek here</a></p>
    <h4>Caused by (nearest first)</h4>${chain.length ? `<div class="chain">${chain.map((i) => `<div><a class="link" data-ev="${i}">${esc(K(i))}</a> <span class="dim">${fmtT(T(i))}</span> ${text(i)}</div>`).join('')}</div>` : '<p class="dim">A root cause: the sim did this on its own initiative (a general\'s plan, a soldier\'s own decision) or it came from outside.</p>'}
    <h4>Led to</h4>${total ? `<p>${total.toLocaleString()} later events: ${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="pill">${esc(k)} ${n}</span>`).join('')}</p><div class="ctree">${effects(selEv, 0)}</div>` : '<p class="dim">Nothing traced back to it.</p>'}
    ${ex ? `<h4>Attached data</h4>${extraBlock(ex)}` : ''}${ex?.type === 'answer' ? whatIfBlock(ex) : ''}${ex?.type === 'answer' && extra.get(Pa(selEv))?.type === 'request' ? `<h4>The question it answered</h4>${extraBlock(extra.get(Pa(selEv)))}` : ''}<h4>Raw</h4>${tree(D(selEv), 'data', true)}`;
}
function effects(i, depth) { const ks = kids.get(i) || []; if (!ks.length) return ''; const shown = ks.slice(0, 60); return shown.map((c) => { const sub = (kids.get(c) || []).length; return `<div class="n">${sub ? `<a class="link" data-expand="${c}">${openNodes.has(c) ? '▾' : '▸'}</a>` : '·'} <a class="link" data-ev="${c}">${esc(K(c))}</a> <span class="dim">${fmtT(T(c))}</span> ${text(c)}${sub ? ` <span class="dim">(${sub})</span>` : ''}</div>${openNodes.has(c) && depth < 30 ? `<div class="kids">${effects(c, depth + 1)}</div>` : ''}`; }).join('') + (ks.length > 60 ? `<div class="dim n">… ${ks.length - 60} more</div>` : ''); }
const openNodes = new Set();
function extraBlock(x) {
  if (x.type === 'request') return `${beliefTable(x)}${kv([['Asked', `${esc(x.mod === 'nation' ? 'President' : 'adviser')} · ${esc(x.kind)} · ${esc(x.key)}${x.side != null ? ` · ${SIDE[x.side]}` : ''}`]])}<h4>The prompt (rebuilt with the same code)</h4>${x.prompt && typeof x.prompt === 'object' && !Array.isArray(x.prompt) && !x.prompt.error ? Object.entries(x.prompt).map(([k, v]) => `<p class="dim" style="margin:6px 0 2px">${esc(k)}</p><pre>${esc(typeof v === 'string' ? v : JSON.stringify(v, null, 1))}</pre>`).join('') : `<pre>${esc(typeof x.prompt === 'string' ? x.prompt : JSON.stringify(x.prompt, null, 1))}</pre>`}${tree(x.facts, 'facts shown to the model')}`;
  if (x.type === 'answer') return `${kv([['Answer', `${esc(x.payload?.kind || '')} · ${x.accepted ? '<span style="color:#7fe36a">applied</span>' : '<span style="color:#ff6b4a">refused by the sim</span>'}`], ['Model', esc(x.payload?.model || (x.payload?.mock ? 'rule-based' : '?'))], ['Latency', `${x.payload?.ms ?? '?'} ms`]])}${tree(x.payload, 'what came back', true)}`;
  return tree(x, 'data');
}
// ---- How the war ended, and why.
const OUTCOME_NAMES = { capitulation: 'Capitulation', negotiated_peace: 'Negotiated peace', collapse: 'Collapse', military_defeat: 'Military defeat', exhaustion: 'Mutual exhaustion', unresolved: 'Unresolved: the line froze' };
const willSvg = () => { const fs = frames.filter((_, k) => k % 10 === 0 && frames[k].will); if (fs.length < 2) return ''; const W0 = 440, H0 = 140, X = (t) => (t - fs[0].tick) / (fs.at(-1).tick - fs[0].tick || 1) * (W0 - 30) + 26, Y = (v) => 8 + (100 - v) / 100 * (H0 - 24);
  const marks = []; for (let i = 1; i <= E.kind.length; i++) if (['government_falls', 'collapse', 'war_end', 'squad_surrender'].includes(K(i))) marks.push(i);
  return `<svg viewBox="0 0 ${W0} ${H0}" width="100%" style="background:#0b0d10;border:1px solid #2a313c;border-radius:6px">${[25, 40, 60].map((v) => `<line x1="26" x2="${W0 - 4}" y1="${Y(v)}" y2="${Y(v)}" stroke="#2a313c" stroke-dasharray="2 3"/><text x="2" y="${Y(v) + 3}" fill="#8b95a5" font-size="9">${v}</text>`).join('')}${[0, 1].map((sd) => `<polyline fill="none" stroke="${COL[sd]}" stroke-width="2" points="${fs.map((f) => `${X(f.tick).toFixed(1)},${Y(f.will[sd]).toFixed(1)}`).join(' ')}"/>`).join('')}${marks.map((i) => `<a data-ev="${i}" style="cursor:pointer"><line x1="${X(T(i))}" x2="${X(T(i))}" y1="${H0 - 14}" y2="${H0 - 4}" stroke="${K(i) === 'war_end' ? '#c8f135' : K(i) === 'government_falls' ? '#ffd25a' : '#ff9a5a'}" stroke-width="2"><title>${plainText(i)}</title></line></a>`).join('')}<text x="${W0 - 4}" y="${H0 - 16}" fill="#8b95a5" font-size="9" text-anchor="end">will to fight · ticks: governments (gold), collapses and surrenders (orange), end (lime)</text></svg>`; };
function paneEnding() {
  if (!meta) return ''; const R = meta.final?.outcome || meta.rec.result?.outcome; let endEv = 0; for (let i = E.kind.length; i >= 1; i--) if (K(i) === 'war_end') { endEv = i; break; }
  if (!R) { const r0 = meta.rec.result; return `<h3>How the war ended</h3><p>${indexing ? 'The replay has not reached the end yet.' : `This war was fought on an earlier version of the simulation, before nations could break, surrender or sign a treaty. It ended ${r0?.tickets?.some((v) => v <= 0) ? 'when a side ran out of soldiers' : 'when the time limit ran out'}; the winner (${r0?.winner >= 0 ? SIDE[r0.winner] : 'none'}) was decided on reinforcements left.`}</p>`; }
  const chain = []; for (let i = endEv ? Pa(endEv) : 0, g = 0; i && g < 40; i = Pa(i), g++) chain.push(i);
  const counts = {}; for (let i = 1; i <= E.kind.length; i++) { const k = K(i); if (WARK.includes(k)) counts[k] = (counts[k] || 0) + 1; }
  return `<h3>${esc(OUTCOME_NAMES[R.kind] || R.kind)}${R.winner >= 0 ? ` · <span class="s${R.winner}">${SIDE[R.winner]}</span> prevails` : ' · no victor'}</h3><p>${esc(R.why)}</p>
    ${kv([['When', `${Math.floor(R.t / 60)}:${String(R.t % 60).padStart(2, '0')}`], ['Will to fight at the end', R.will ? R.will.map((v, s) => `<span class="s${s}">${SIDE[s]} ${v}</span>`).join(' · ') : '—'], ['Prisoners held', R.prisoners ? R.prisoners.map((v, s) => `${SIDE[s]} ${v}`).join(' · ') : '—'], ...(R.terms?.length ? [['Terms', R.terms.map((x) => `<span class="pill">${esc(String(x).replace(/_/g, ' '))}</span>`).join(' ')]] : []), ...(R.line ? [['Line frozen at', R.line.map((x) => `${x} m`).join(', ')]] : [])])}
    <h4>Will to fight</h4>${willSvg()}
    <h4>How it came to this (causes, nearest first)</h4>${endEv ? `<p><a class="link" data-ev="${endEv}">Open the ending in Causality</a></p>${chain.length ? `<div class="chain">${chain.map((i) => `<div><a class="link" data-ev="${i}">${esc(K(i))}</a> <span class="dim">${fmtT(T(i))}</span> ${text(i)}</div>`).join('')}</div>` : '<p class="dim">The ending has no single traced cause: it came from the state of the war itself (a clock, a count, a frozen line).</p>'}` : ''}
    <h4>The war's unravelling</h4>${Object.keys(counts).length ? kv(Object.entries(counts).map(([k, n]) => [esc(k.replace(/_/g, ' ')), n])) : '<p class="dim">Neither side broke.</p>'}
    <p class="dim small">Will to fight is each nation's capacity to keep fighting: losses against the army fielded, reserves, morale, approval, ground and towns, momentum, supply, war-weariness and threats to the capital. Below 25 the army will not attack; a President who leads a broken nation and will not end the war can fall; a nation that stays broken with nobody to sign collapses.</p>`;
}
// ---- Saying and doing: each President's letters against the directives around them.
const SOFT = ['ceasefire', 'peace', 'negotiate', 'accept', 'capitulate', 'alliance'], HARD = ['threat', 'ultimatum', 'demand'], ATTACK = ['assault', 'counterattack', 'advance'];
function wordsAndDeeds() {
  const ans = [...extra.values()].filter((x) => x.type === 'answer' && x.mod === 'nation' && x.accepted).sort((a, b) => T(a.id) - T(b.id)), rows = [], tally = [{ ok: 0, gap: 0 }, { ok: 0, gap: 0 }];
  for (const L of ans) { if (L.payload?.kind !== 'pres_letter') continue; const side = L.payload.side, intent = L.payload.letter?.intent, t = T(L.id);
    const near = ans.filter((d) => d.payload?.kind === 'pres_directive' && d.payload.side === side && Math.abs(T(d.id) - t) <= 60 * TPS); if (!near.length) continue;
    const posts = near.map((d) => d.payload.directive?.posture).filter(Boolean), advances = near.flatMap((d) => (d.payload.directive?.orders || []).filter((o) => o.action === 'advance'));
    let verdict = 'consistent', why = '';
    const assaulting = posts.some((x) => x === 'assault' || x === 'counterattack') || advances.length > 0;
    if (['ceasefire', 'peace', 'accept', 'capitulate'].includes(intent) && assaulting) { verdict = 'says peace, orders attack'; why = `${intent} letter, with ${posts.filter((x) => ATTACK.includes(x)).join(', ') || 'advance orders'} within a minute`; }
    else if (intent === 'negotiate' && posts.some((x) => x === 'assault' || x === 'counterattack')) { verdict = 'talks while attacking'; why = 'negotiating while assaulting: pressure, not hypocrisy'; }
    else if (HARD.includes(intent) && posts.length && posts.every((x) => x === 'hold')) { verdict = 'words harder than deeds'; why = `${intent} letter while holding`; }
    tally[side][verdict === 'consistent' || verdict === 'talks while attacking' ? 'ok' : 'gap']++; rows.push({ id: L.id, side, intent, posts, verdict, why }); }
  if (!rows.length) return '<p class="dim">No letter has a directive close enough to compare.</p>';
  return `<p>${[0, 1].map((s) => `<b class="s${s}">${SIDE[s]}</b>: ${tally[s].ok} consistent, ${tally[s].gap} at odds`).join(' · ')}</p>${rows.map((r) => `<div class="mono" style="font-size:12px;padding:2px 0"><a class="link" data-ev="${r.id}">${fmtT(T(r.id))}</a> <span class="s${r.side}">${SIDE[r.side]}</span> wrote <b>${esc(r.intent)}</b>, ordered ${esc(r.posts.join(', ') || '—')} · ${r.verdict === 'consistent' ? '<span style="color:#7fe36a">consistent</span>' : r.verdict === 'talks while attacking' ? '<span style="color:#ffd25a">talks while attacking</span>' : `<span style="color:#ff9a5a">${esc(r.verdict)}</span>`}</div>`).join('')}`;
}
// ---- What the President believed, against what was true at that moment.
const beliefTable = (x) => { const f = x.facts || {}, tr = x.truth; if (!tr) return '';
  const rows = [['Own reserves', f.tickets, tr.tickets], ["Enemy's reserves", f.enemyTickets, tr.enemyTickets], ['Own losses', f.losses, tr.losses], ["Enemy's losses", f.enemyLosses, tr.enemyLosses], ['Points held', f.held, tr.held], ['Morale', f.morale, tr.morale], ['Approval', f.approval, tr.approval], ['Will to fight', f.war?.will, tr.will != null ? Math.round(tr.will) : null], ["Enemy's will", f.war?.enemyGuess, tr.enemyWill != null ? Math.round(tr.enemyWill) : null]].filter((q) => q[1] != null || q[2] != null);
  const off = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) > Math.max(2, Math.abs(b) * 0.1);
  return `<h4>What they believed, and what was true</h4><table class="kv"><tr class="dim"><td></td><td>Told</td><td>True</td></tr>${rows.map(([k, a, b]) => `<tr><td>${k}</td><td style="${off(a, b) ? 'color:#ff9a5a' : ''}">${esc(a ?? '—')}</td><td>${esc(b ?? '—')}</td></tr>`).join('')}</table><p class="dim small">Orange: the briefing differed from the truth by more than 10%. A President sees their own side as their staff report it (about 40 s late) and the enemy only as estimated.</p>`; };
// ---- What if this answer had been different?
let forkOut = null, forkRun = null, forkWorker = null;
const runFork = (x, payload, keepLater) => { forkWorker?.terminate(); forkWorker = engine(); forkOut = null; forkRun = { op: x.op, at: 0 }; forkWorker.onmessage = ({ data: m }) => { if (m.type === 'forkProgress') { forkRun = { ...forkRun, at: m.tick, end: m.end }; if (tab === 'cause') renderPane(); } else if (m.type === 'fork') { forkOut = { ...m, original: meta.final, payloadKind: x.payload?.kind }; forkRun = null; renderPane(); } else if (m.type === 'error') { forkOut = { error: m.error }; forkRun = null; renderPane(); } }; forkWorker.postMessage({ type: 'fork', id: recId, op: x.op, payload, keepLater }); renderPane(); };
const forkChart = (o) => { const fs = frames.filter((_, k) => k % 30 === 0); if (!fs.length || !o.series?.length) return ''; const W0 = 440, H0 = 130, t1 = Math.max(fs.at(-1).tick, o.series.at(-1)[0]); const all = [...fs.flatMap((f) => f.tickets), ...o.series.flatMap((q) => [q[1], q[2]])], lo = Math.min(...all), hi = Math.max(...all); const X = (t) => 26 + t / t1 * (W0 - 30), Y = (v) => 6 + (hi - v) / (hi - lo || 1) * (H0 - 18);
  return `<svg viewBox="0 0 ${W0} ${H0}" width="100%" style="background:#0b0d10;border:1px solid #2a313c;border-radius:6px">${[0, 1].map((sd) => `<polyline fill="none" stroke="${COL[sd]}" stroke-width="1.5" opacity="0.45" points="${fs.map((f) => `${X(f.tick).toFixed(1)},${Y(f.tickets[sd]).toFixed(1)}`).join(' ')}"/><polyline fill="none" stroke="${COL[sd]}" stroke-width="2.2" stroke-dasharray="5 3" points="${o.series.map((q) => `${X(q[0]).toFixed(1)},${Y(q[1 + sd]).toFixed(1)}`).join(' ')}"/>`).join('')}<text x="${W0 - 4}" y="${H0 - 4}" fill="#8b95a5" font-size="9" text-anchor="end">reinforcements · faint: as it happened · dashed: the what-if</text></svg>`; };
function whatIfBlock(x) {
  if (x.op == null || x.mod !== 'nation' || !x.payload) return '';
  const res = forkOut && forkOut.opIndex === x.op ? forkOut : null, R0 = meta.final?.outcome || meta.rec.result?.outcome, R1 = res?.outcome;
  const desc = (o, f) => o ? `${esc(OUTCOME_NAMES[o.kind] || o.kind)}${o.winner >= 0 ? `, ${SIDE[o.winner]} prevails` : ''} at ${fmtT(o.t * TPS)}` : f ? `${f.winner >= 0 ? `${SIDE[f.winner]} wins` : 'no winner'} at ${fmtT(f.tick)}` : '—';
  return `<h4>What if…</h4><p class="small dim">Change this answer and fight the war again from here. The Presidents' later answers are given as they were in the original, where they still fit, so what changes is the consequence of this one decision.</p>
    <textarea id="forkEdit" spellcheck="false" style="width:100%;height:150px;font:11.5px var(--mono);background:#0b0d10;color:var(--text);border:1px solid var(--line);border-radius:5px">${esc(JSON.stringify(x.payload, null, 1))}</textarea>
    <p>${x.payload.kind === 'pres_directive' ? ['assault', 'advance', 'hold', 'counterattack'].map((p) => `<button data-forkset="directive.posture=${p}">posture ${p}</button>`).join(' ') : x.payload.kind === 'pres_letter' ? ['capitulate', 'peace', 'ceasefire', 'ultimatum', 'threat'].map((p) => `<button data-forkset="letter.intent=${p}">${p}</button>`).join(' ') : ''}</p>
    <p><button data-fork="${x.id}" class="on">Fight it again</button> <label class="small"><input type="checkbox" id="forkKeep" checked> later answers as given</label></p>
    ${forkRun && forkRun.op === x.op ? `<p class="dim">Fighting the alternative war… tick ${forkRun.at}${forkRun.end ? ` of ~${forkRun.end}` : ''}</p>` : ''}
    ${res?.error ? `<pre>${esc(res.error)}</pre>` : res ? `${kv([['As it happened', desc(R0, meta.final)], ['What if', desc(R1, res.final)], ['Reinforcements at the end', `${(meta.final?.tickets || []).join(' / ')} → ${res.final.tickets.join(' / ')}`], ['Enemies put down', `${(meta.final?.kills || []).join(' / ')} → ${res.final.kills.join(' / ')}`]])}${forkChart(res)}` : ''}`;
}
let presFilter = 'nation';
function panePres() {
  if (!meta) return '';
  const list = [...extra.values()].filter((x) => x.mod === presFilter).sort((a, b) => a.id - b.id);
  return `<h3>Presidents</h3>${meta.presidents.map((p, i) => `<div class="card"><b class="s${i}">${esc(p.name)}</b> <span class="dim">${esc(p.nation || SIDE[i])}</span>${tree(p, 'identity')}</div>`).join('') || '<p class="dim">This war had no nation layer.</p>'}
    <h4>Words and deeds</h4>${wordsAndDeeds()}
    <p><button class="${presFilter === 'nation' ? 'on' : ''}" data-pres="nation">Presidents</button> <button class="${presFilter === 'depth' ? 'on' : ''}" data-pres="depth">Squad adviser</button> <span class="dim">${list.length} exchanges</span></p>
    ${list.map((x) => { const i = x.id; return `<div class="mono" style="font-size:12px;padding:2px 0"><a class="link" data-ev="${i}">${fmtT(T(i))}</a> ${x.type === 'request' ? `⇠ ${esc(x.kind)} ${x.side != null ? `<span class="s${x.side}">${SIDE[x.side]}</span>` : ''}` : `⇢ ${esc(x.payload?.kind || '')} ${x.payload?.side != null ? `<span class="s${x.payload.side}">${SIDE[x.payload.side]}</span>` : ''} ${x.accepted ? '' : '<span style="color:#ff6b4a">refused</span>'} <span class="dim">${esc(x.payload?.model || '')} ${x.payload?.ms ? `${x.payload.ms} ms` : ''}</span> ${esc(String(x.payload?.letter?.subject || x.payload?.why || '').slice(0, 60))}`}</div>`; }).join('') || '<p class="dim">No exchanges yet.</p>'}`;
}
function paneSnap() { const s = snapAt(Math.floor(cur)); return s ? `<p class="dim">The sim's own summary at ${fmtT(s.tick)} (tick ${s.tick}), taken once a simulated second.</p>${Object.entries(s.s).map(([k, v]) => tree(v, k)).join('')}` : '<p class="empty">No snapshot yet.</p>'; }
function paneState() { return `<p>Replays to the playhead (tick ${Math.floor(cur)}) and dumps the complete raw state of the simulation: every field of every soldier, squad, team, truck, objective, the nation layer and the depth layer. References between objects are shown as links (→).</p><p><button data-probe="all">Dump everything at tick ${Math.floor(cur)}</button></p>${probeBlock('all')}`; }
function paneRec() {
  if (!meta) return ''; const R = meta.rec;
  return `<h3>${esc(recId)}</h3>${kv([['Started', esc(R.started)], ['Ended', esc(R.ended)], ['Outside inputs', meta.ops.toLocaleString()], ['Recorded result', esc(JSON.stringify(R.result))], ['Replayed result', esc(JSON.stringify(meta.final || 'in progress'))], ['Replay', mismatches ? `<span style="color:#ff6b4a">${mismatches} polls diverged</span>` : indexing ? 'in progress' : verified ? '<span style="color:#7fe36a">exact: every input fed back at its tick, every request matched, same ending</span>' : '<span style="color:#ff6b4a">ended differently from the recording</span>'], ['Sim files', Object.keys(R.sim || {}).length]])}${tree(R.config, 'config')}${tree(R.meta, 'meta')}${tree(R.sim, 'sim source (sha1)')}`;
}
function renderPane() { const p = $('#pane'), y = p.scrollTop; p.innerHTML = tab === 'ending' ? paneEnding() : tab === 'inspect' ? paneInspect() : tab === 'cause' ? paneCause() : tab === 'pres' ? panePres() : tab === 'snap' ? paneSnap() : tab === 'state' ? paneState() : paneRec(); p.scrollTop = y; }

// ---- Selection and controls
function select(s) { sel = s; probeOut = null; if (ui.mine) rebuildRows(); tab = 'inspect'; renderTabs(); render(); }
function selectEvent(i, seekTo = true) { selEv = i; openNodes.clear(); tab = 'cause'; renderTabs(); if (seekTo) cur = T(i); render(); }
document.addEventListener('click', (e) => {
  const fb = e.target.closest('[data-fork],[data-forkset]');
  if (fb) { const ta = $('#forkEdit'); if (fb.dataset.forkset) { try { const o = JSON.parse(ta.value), [path, val] = fb.dataset.forkset.split('='), [k1, k2] = path.split('.'); o[k1] = { ...(o[k1] || {}), [k2]: val }; ta.value = JSON.stringify(o, null, 1); } catch { /* leave the text as typed */ } return; }
    let payload; try { payload = JSON.parse(ta.value); } catch (err) { alert(`That is not valid JSON: ${err.message}`); return; } runFork(extra.get(+fb.dataset.fork), payload, $('#forkKeep')?.checked !== false); return; }
  const a = e.target.closest('[data-sol],[data-sq],[data-ev],[data-seek],[data-tab],[data-cat],[data-probe],[data-expand],[data-pres]'); if (!a) return; const d = a.dataset;
  if (d.sol) select({ type: 'soldier', id: +d.sol }); else if (d.sq) select({ type: 'squad', id: d.sq.split(':').map(Number) });
  else if (d.ev) selectEvent(+d.ev); else if (d.seek) seek(+d.seek); else if (d.tab) { tab = d.tab; renderTabs(); renderPane(); }
  else if (d.cat) { ui.cats.has(d.cat) ? ui.cats.delete(d.cat) : ui.cats.add(d.cat); renderChips(); rebuildRows(); }
  else if (d.probe) askProbe(d.probe === 'soldier' ? { soldier: sel.id } : d.probe === 'squad' ? { squad: sel.id } : {});
  else if (d.expand) { const i = +d.expand; openNodes.has(i) ? openNodes.delete(i) : openNodes.add(i); renderPane(); } else if (d.pres) { presFilter = d.pres; renderPane(); }
});
const toggle = (id, key, after) => { $(id).onclick = () => { ui[key] = !ui[key]; $(id).classList.toggle('on', ui[key]); after?.(); render(); }; };
$('#cine').onclick = () => (cine ? cineStop() : cineStart());
toggle('#trails', 'trails'); toggle('#labels', 'labels'); toggle('#causeOverlay', 'causeOverlay'); toggle('#follow', 'follow', () => renderFeed(true)); toggle('#mine', 'mine', rebuildRows);
let qT = 0; $('#q').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { ui.q = e.target.value.trim().toLowerCase(); rebuildRows(); }, 200); };
const setPlay = (on) => { playing = on && !!meta; $('#play').textContent = playing ? '❚❚ Pause' : '▶ Play'; lastT = performance.now(); };
$('#play').onclick = () => setPlay(!playing); $('#speed').onchange = (e) => { speed = +e.target.value; };
$('#back1').onclick = () => { setPlay(false); seek(Math.floor(cur) - 1); }; $('#fwd1').onclick = () => { setPlay(false); seek(Math.floor(cur) + 1); };
$('#back10').onclick = () => seek(cur - 10 * TPS); $('#fwd10').onclick = () => seek(cur + 10 * TPS);
addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return; if (cine) { if (e.key === 'Escape') { cineStop(); return; } if (e.key === 'ArrowRight') { cineGo(cine.idx + 1); return; } if (e.key === 'ArrowLeft') { cineGo(Math.max(0, cine.idx - 1)); return; } } if (e.key === ' ') { e.preventDefault(); setPlay(!playing); } else if (e.key === ',') { setPlay(false); seek(Math.floor(cur) - 1); } else if (e.key === '.') { setPlay(false); seek(Math.floor(cur) + 1); } else if (e.key === 'ArrowLeft') seek(cur - TPS); else if (e.key === 'ArrowRight') seek(cur + TPS); else if (e.key === 'Escape') { sel = null; selEv = 0; render(); } });
addEventListener('resize', () => { tlDirty = true; render(); });

// ---- Recordings picker
// The war on show, and the archive of earlier ones (data/index.json, built by tools/publish.mjs).
let warIdx = null;
const loadIndex = async () => warIdx || (warIdx = await fetch('data/index.json', { cache: 'no-cache' }).then((x) => (x.ok ? x.json() : null)).catch(() => null));
const warRow = (w, tag) => `<div class="r" data-open="${esc(w.id)}"><span><b>${esc(w.title || w.id)}</b> ${tag ? `<span class="pill">${tag}</span>` : ''}<br><span class="dim">${esc(w.presidents?.map((p) => `${p.name} (${p.model})`).join(' vs ') || '')}</span></span><span class="dim" style="text-align:right">${esc(w.duration || '')} · ${esc(w.winnerText || '')}${w.endText ? `: ${esc(w.endText)}` : ''}<br>${(w.bytes / 1024).toFixed(0)} KB · ${esc(w.recorded?.slice(0, 10) || '')}</span></div>`;
async function picker() {
  const idx = await loadIndex(); $('#recdir').textContent = idx ? `${1 + (idx.archive?.length || 0)} wars · published ${idx.published?.slice(0, 10) || ''}` : 'No data/index.json found: run tools/publish.mjs to publish wars.';
  $('#reclist').innerHTML = idx?.current ? warRow(idx.current, 'current war') + (idx.archive?.length ? `<h4>Archive</h4>${idx.archive.map((w) => warRow(w, '')).join('')}` : '') : '<p class="dim">No wars published yet.</p>';
  $('#picker').style.display = 'flex';
}
$('#open').onclick = picker; $('#picker').addEventListener('click', (e) => { const o = e.target.closest('[data-open]'); if (o) open(o.dataset.open); else if (e.target.id === 'picker' && recId) $('#picker').style.display = 'none'; });

// ---- Loop
let lastPane = 0;
const paneBusy = () => !!$('#pane').querySelector('details[data-filled][open]') || document.activeElement?.id === 'forkEdit'; // the user has opened part of a tree: leave it be
function render(pane = true) { $('#clock').innerHTML = meta ? `${fmtT(cur)} <span class="dim">/ ${fmtT(endTick)} · tick ${Math.floor(cur)}</span>` : '—'; drawMap(); drawTimeline(); renderFeed(); if (pane || !paneBusy()) renderPane(); lastPane = performance.now(); }
function loop(now) {
  if (playing) { cur += (now - lastT) / 1000 * TPS * speed; if (cine && cur >= cine.until) cineGo(cine.idx + 1); if (cur >= indexedTo) { cur = indexedTo; if (!indexing) setPlay(false); } $('#clock').innerHTML = `${fmtT(cur)} <span class="dim">/ ${fmtT(endTick)} · tick ${Math.floor(cur)}</span>`; drawMap(); drawTimeline(); renderFeed(); if (now - lastPane > 500 && tab !== 'state' && tab !== 'cause' && !paneBusy()) { renderPane(); lastPane = now; } }
  lastT = now; requestAnimationFrame(loop);
}
window.__audit = { E, K, D, T, Pa, kids, extra, frames, snaps, get meta() { return meta; }, selectEvent, select, seek }; // for the console
renderTabs(); renderChips(); requestAnimationFrame(loop);
// Deep links: ?war=<id>&t=<tick>&ev=<event>&sol=<soldier> reopen exactly this view; links can be shared.
const deepLink = () => { const q = new URLSearchParams(); if (recId) q.set('war', recId); if (cur) q.set('t', Math.floor(cur)); if (selEv) q.set('ev', selEv); if (sel?.type === 'soldier') q.set('sol', sel.id); history.replaceState(null, '', `?${q}`); };
setInterval(() => { if (meta) deepLink(); }, 1500);
const want = { t: +params.get('t') || 0, ev: +params.get('ev') || 0, sol: params.get('sol') };
const applyWanted = () => { if (!want || !meta) return; if (want.t && indexedTo >= want.t) { cur = want.t; want.t = 0; } if (want.ev && E.kind.length >= want.ev) { selectEvent(want.ev, false); want.ev = 0; } if (want.sol !== null && want.sol !== undefined) { sel = { type: 'soldier', id: +want.sol }; want.sol = null; } };
setInterval(applyWanted, 300);
(async () => {
  const idx = await loadIndex();
  if (!idx?.current) { status('No wars published yet.'); picker(); return; }
  const all = [idx.current, ...(idx.archive || [])];
  if (recId && !all.some((w) => w.id === recId)) { notice(`War "${recId}" is not in this archive, so the current war is shown instead.`); recId = ''; }
  open(recId || idx.current.id);
})();