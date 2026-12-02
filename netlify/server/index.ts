// Netlify Server entry: one long-running instance hosts every race over WebSockets.
import { upgradeWebSocket, getContext, getWebSockets, onShutdown, type Config } from '@netlify/server';
import { Hub } from '../../src/server/hub.ts';

export const config: Config = {
  path: ['/ws', '/api/*'],
  region: 'fra',
  scale: { max: 1 },   // races live in this instance's memory
};

const hub = new Hub();
setInterval(() => hub.tick(), 1000 / 60);

onShutdown(() => {
  // 1012 = restarting: clients reconnect straight away and land on the new instance
  for (const socket of getWebSockets()) socket.close(1012, 'Server restarting');
});

export default async (req: Request) => {
  const url = new URL(req.url);
  if (url.pathname === '/ws' && req.headers.get('upgrade') === 'websocket') {
    const geo = getContext().geo;
    const country = { code: geo.country?.code ?? '', name: geo.country?.name ?? '' };
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 30 });
    socket.addEventListener('open', () => hub.open(socket, country));
    socket.addEventListener('message', (e) => hub.message(socket, (e as MessageEvent).data));
    socket.addEventListener('close', () => hub.close(socket));
    return response;
  }
  if (url.pathname === '/api/health') return Response.json({ ok: true, ...hub.stats });
  return new Response('Not found', { status: 404 });
};
