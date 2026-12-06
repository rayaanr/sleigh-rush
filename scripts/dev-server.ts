// Local stand-in for Netlify Server: the same Hub, on Node http + ws.
// npm run dev:server  (Vite proxies /ws and /api here)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer } from 'ws';
import { Hub } from '../src/server/hub.ts';
import { leaderboard } from '../src/server/api.ts';

const PORT = Number(process.env.PORT || 8787);
const staticIdx = process.argv.indexOf('--static');
const staticDir = staticIdx > 0 ? process.argv[staticIdx + 1] : null;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const hub = new Hub();
// SEED_BOARD=1 fills the leaderboard with sample countries for screenshots
if (process.env.SEED_BOARD) for (const [name, flag, place, pts, minsAgo] of [['Jonas', 'DE', 2, 96, 11], ['Priya', 'IN', 3, 75, 4], ['Kasun', 'LK', 1, 112, 0.2]] as const) hub.note({ name, flag, place, pts, at: Date.now() - minsAgo * 60000 });
if (process.env.SEED_BOARD) for (const [c, n, p] of [['LK', 'Sri Lanka', 2480], ['IN', 'India', 2210], ['US', 'United States', 1630], ['DE', 'Germany', 940], ['JP', 'Japan', 720], ['BR', 'Brazil', 410], ['GB', 'United Kingdom', 380]] as const) hub.board.add(c, n, p, true);
setInterval(() => hub.tick(), 1000 / 60);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/api/health') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, ...hub.stats, store: hub.board.kind, board: hub.board.key })); return; }
  if (url.pathname === '/api/leaderboard') {
    await hub.board.ready;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(leaderboard(hub, (url.searchParams.get('cc') || process.env.DEV_COUNTRY || 'LK').toUpperCase())));
    return;
  }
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
