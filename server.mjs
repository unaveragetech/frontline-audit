// Frontline Audit, locally: serves public/ exactly as GitHub Pages does (static files only; recordings stay gzipped and are
// inflated in the browser).   node server.mjs [port]   ->  http://127.0.0.1:8820
// Publish wars into public/data first with:   node tools/publish.mjs
import { createServer } from 'node:http';
import { existsSync, statSync, createReadStream } from 'node:fs';
import { join, normalize, extname, dirname, sep, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.SITE ? resolve(process.env.SITE) : join(dirname(fileURLToPath(import.meta.url)), 'public'), PORT = Number(process.argv[2] || process.env.PORT || 8820), HOST = process.env.HOST || '127.0.0.1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.gz': 'application/gzip' };
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), file = normalize(join(ROOT, path.endsWith('/') ? `${path}index.html` : path));
  const send = (f, code = 200) => { res.writeHead(code, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); createReadStream(f).pipe(res); };
  if (!file.startsWith(ROOT + sep) && file !== ROOT) { res.writeHead(403); return res.end(); }
  if (existsSync(file) && statSync(file).isFile()) return send(file);
  send(join(ROOT, '404.html'), 404);
}).listen(PORT, HOST, () => console.log(`Frontline Audit on http://${HOST}:${PORT}`));
