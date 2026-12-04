// Browser side of the connection: reconnects, keeps a clock in sync with the server,
// and hands messages to the game. The game never has to care if the socket blips.
import { PROTOCOL, type ClientMsg, type ServerMsg } from '../shared/protocol.ts';

export type NetStatus = 'connecting' | 'waking' | 'online' | 'offline';

export class Net {
  status: NetStatus = 'connecting';
  country = { code: '', name: '' };
  /** serverClock - performance.now(), from the best (lowest round-trip) ping */
  offset = 0;
  rtt = 999;
  onMsg: (m: ServerMsg) => void = () => {};
  onStatus: (s: NetStatus) => void = () => {};
  private ws: WebSocket | null = null;
  private name = 'Rider';
  private tries = 0;
  private pingTimer = 0;
  private firstOk = false;
  private openedAt = 0;

  constructor(private url = defaultUrl()) {}

  connect(name: string) {
    this.name = name;
    this.open();
  }
  setName(name: string) {
    this.name = name;
    this.send({ t: 'hello', v: PROTOCOL, name });
  }
  get online() { return this.status === 'online'; }
  /** seconds this connection has been open */
  age() { return this.online ? (performance.now() - this.openedAt) / 1000 : 0; }
  /** swap to a fresh connection (used while idle, before the platform's connection time limit) */
  refresh() { this.openedAt = performance.now(); this.ws?.close(4000, 'refresh'); }
  /** server clock now (ms) */
  serverNow() { return performance.now() + this.offset; }
  send(m: ClientMsg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private set(s: NetStatus) { if (s !== this.status) { this.status = s; this.onStatus(s); } }

  private open() {
    // a server that's been idle takes a few seconds to start: say so instead of looking broken
    const slow = window.setTimeout(() => { if (this.status === 'connecting') this.set('waking'); }, 1500);
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.retry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      clearTimeout(slow);
      this.tries = 0;
      this.rtt = 999;
      ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: this.name }));
      this.ping();
      clearInterval(this.pingTimer);
      // a burst of pings to sync the clock, then one every few seconds
      let n = 0;
      this.pingTimer = window.setInterval(() => { this.ping(); if (++n === 6) { clearInterval(this.pingTimer); this.pingTimer = window.setInterval(() => this.ping(), 4000); } }, 250);
      this.firstOk = true;
      this.openedAt = performance.now();
      this.set('online');
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') {
        const now = performance.now(), rtt = now - m.c;
        // keep the estimate from the quickest round trip (least queueing noise); let it age slowly
        if (rtt < this.rtt * 1.2) { this.rtt = rtt; this.offset = m.s + rtt / 2 - now; }
        else this.rtt *= 1.02;
        return;
      }
      if (m.t === 'welcome') this.country = m.country;
      this.onMsg(m);
    };
    ws.onclose = () => {
      clearTimeout(slow);
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.ws = null;
      this.retry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private retry() {
    this.tries++;
    // keep trying quietly; after a few misses tell the player they can practise offline
    if (this.tries >= 3 || !this.firstOk) this.set(this.tries >= 4 ? 'offline' : 'waking');
    else this.set('connecting');
    const wait = this.tries === 1 ? 250 : Math.min(6000, 300 * 2 ** Math.min(this.tries, 5));
    window.setTimeout(() => this.open(), wait);
  }

  private ping() { this.send({ t: 'ping', c: performance.now() }); }
}

function defaultUrl() {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
