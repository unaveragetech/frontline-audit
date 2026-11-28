// A collapsible JSON tree that renders children only when opened, so a dump of the whole simulation (megabytes) stays fast.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = new Map(); let next = 1;
const leaf = (v) => (v === null ? '<span class="dim">null</span>' : typeof v === 'number' ? `<span class="num">${v}</span>` : typeof v === 'boolean' ? `<span class="bool">${v}</span>` : typeof v === 'string' && v.startsWith('→') ? `<span class="ref">${esc(v)}</span>` : `<span class="str">"${esc(v.length > 600 ? `${v.slice(0, 600)}…` : v)}"</span>`);
const summary = (v) => (Array.isArray(v) ? `[${v.length}]` : v.$map ? `Map(${v.$map.length})` : v.$set ? `Set(${v.$set.length})` : `{${Object.keys(v).length}}`);
const entries = (v) => (Array.isArray(v) ? v.map((x, i) => [i, x]) : v.$map ? v.$map.map(([k, x]) => [k, x]) : v.$set ? v.$set.map((x, i) => [i, x]) : Object.entries(v));
export function tree(v, key = '', open = false) {
  if (v === null || typeof v !== 'object') return `<div class="tree"><div class="leaf"><span class="key">${esc(key)}</span>: ${leaf(v)}</div></div>`;
  const id = next++; store.set(id, v); if (store.size > 20000) store.delete(store.keys().next().value);
  return `<div class="tree"><details data-tree="${id}" ${open ? 'open' : ''}><summary><span class="key">${esc(key)}</span> <span class="dim">${summary(v)}</span></summary>${open ? body(v) : ''}</details></div>`;
}
function body(v) {
  const list = entries(v); let html = '';
  const chunk = list.length > 200 ? 100 : 0;
  if (chunk) { for (let a = 0; a < list.length; a += chunk) { const part = list.slice(a, a + chunk), id = next++; store.set(id, { $group: part }); html += `<details data-tree="${id}"><summary><span class="dim">[${a} … ${Math.min(list.length, a + chunk) - 1}]</span></summary></details>`; } return html; }
  for (const [k, x] of list) html += x !== null && typeof x === 'object' ? (() => { const id = next++; store.set(id, x); return `<details data-tree="${id}"><summary><span class="key">${esc(k)}</span> <span class="dim">${summary(x)}</span></summary></details>`; })() : `<div class="leaf"><span class="key">${esc(k)}</span>: ${leaf(x)}</div>`;
  return html;
}
document.addEventListener('toggle', (e) => {
  const d = e.target; if (!(d instanceof HTMLDetailsElement) || !d.open || !d.dataset.tree || d.dataset.filled) return; const v = store.get(+d.dataset.tree); if (!v) return; d.dataset.filled = '1';
  if (d.querySelector(':scope > summary + *')) return; // already rendered (opened by default)
  d.insertAdjacentHTML('beforeend', v.$group ? v.$group.map(([k, x]) => x !== null && typeof x === 'object' ? (() => { const id = next++; store.set(id, x); return `<details data-tree="${id}"><summary><span class="key">${esc(k)}</span> <span class="dim">${summary(x)}</span></summary></details>`; })() : `<div class="leaf"><span class="key">${esc(k)}</span>: ${leaf(x)}</div>`).join('') : body(v));
}, true);
