// Local stand-in for Netlify Server: the same Hub, on Node http + ws.
// npm run dev:server  (Vite proxies /ws and /api here)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer } from 'ws';
import { Hub } from '../src/server/hub.ts';

const PORT = Number(process.env.PORT || 8787);
const staticIdx = process.argv.indexOf('--static');
const staticDir = staticIdx > 0 ? process.argv[staticIdx + 1] : null;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const hub = new Hub();
setInterval(() => hub.tick(), 1000 / 60);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/api/health') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, ...hub.stats })); return; }
  if (staticDir) {
    const p = normalize(join(staticDir, url.pathname === '/' ? 'index.html' : url.pathname));
    if (p.startsWith(normalize(staticDir))) {
      try { const body = await readFile(p); res.setHeader('content-type', TYPES[extname(p)] || 'application/octet-stream'); res.end(body); return; } catch { /* 404 */ }
    }
  }
  res.statusCode = 404; res.end('Not found');
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  // no geo locally: pretend, or take ?cc=XX for testing
  const cc = new URL(req.url || '/', 'http://x').searchParams.get('cc')?.toUpperCase().slice(0, 2);
  const conn = { send: (d: string) => ws.send(d), close: (c?: number, r?: string) => ws.close(c, r) };
  hub.open(conn, { code: cc || process.env.DEV_COUNTRY || 'LK', name: cc ? cc : 'Sri Lanka' });
  ws.on('message', (d) => hub.message(conn, d.toString()));
  ws.on('close', () => hub.close(conn));
});

server.listen(PORT, () => console.log(`game server on http://localhost:${PORT}${staticDir ? ` (serving ${staticDir})` : ''}`));
