import { describe, it, expect, vi } from 'vitest';
import { Hub, wireRacer, wireBall } from '../src/server/hub.ts';
import { RaceSim, makeRacer } from '../src/shared/sim.ts';
import { PROTOCOL, type ServerMsg } from '../src/shared/protocol.ts';
import { Board, pointsFor } from '../src/server/board.ts';

/** a headless player: its own sim, own sleigh on autopilot, everyone else from the server */
class FakeClient {
  inbox: ServerMsg[] = [];
  sim: RaceSim | null = null;
  you = -1; startAt = 0; results: any = null; hitsTaken = 0; closed = false;
  conn = { send: (d: string) => this.inbox.push(JSON.parse(d)), close: () => { this.closed = true; } };
  constructor(public hub: Hub, public name: string) {}
  say(m: object) { this.hub.message(this.conn, JSON.stringify(m)); }
  pump(now: number, dt: number) {
    for (const m of this.inbox.splice(0)) {
      if (m.t === 'start') {
        this.you = m.you; this.startAt = m.at;
        this.sim = new RaceSim();
        this.sim.racers = m.racers.map((i) => makeRacer(i.k, i.name, i.flag, i.k === m.you ? 'ai' : 'remote', i.human));
        this.sim.reset();
      } else if (m.t === 'snap' && this.sim) {
        for (const w of m.r) if (w[0] !== this.you) Object.assign(this.sim.racers[w[0]], { s: w[1], u: w[2], vs: w[3], vu: w[4], y: w[5], vy: w[6], psi: w[7], air: w[9] > 0 });
      } else if (m.t === 'throw' && this.sim) this.sim.addBall(m.b, this.sim.racers[m.k]);
      else if (m.t === 'results') this.results = m.list;
    }
    const sim = this.sim;
    if (!sim || this.results) return;
    if (now >= this.startAt) sim.phase = 'race';
    const me = sim.racers[this.you];
    const wasDone = me.finished;
    sim.step(dt);
    for (const e of sim.drain()) {
      if (e.t === 'throw' && e.r === me) this.say({ t: 'throw', b: wireBall(e.ball) });
      if (e.t === 'hit' && e.target === me) { this.hitsTaken++; this.say({ t: 'hit', id: e.ball.id, by: e.by.k }); }
    }
    if (!wasDone && me.finished) this.say({ t: 'fin', time: me.finishTime });
    this.say({ t: 'st', r: wireRacer(me) });
  }
}

describe('hub: quick race with 2 players + 6 bots', () => {
  it('matches, races, and sends results', () => {
    vi.useFakeTimers();
    let now = 1000;
    const hub = new Hub(() => now);
    const a = new FakeClient(hub, 'Rayaan'), b = new FakeClient(hub, 'Dev<script>');
    for (const c of [a, b]) { hub.open(c.conn, c === a ? { code: 'LK', name: 'Sri Lanka' } : { code: 'IN', name: 'India' }); c.say({ t: 'hello', v: PROTOCOL, name: c.name }); c.say({ t: 'quick' }); }
    const lobby = b.inbox.filter((m) => m.t === 'lobby').pop() as any;
    expect(lobby.players.map((p: any) => p.name)).toEqual(['Rayaan', 'Devscript']);
    expect(lobby.mode).toBe('quick');

    // the lobby waits 12s, then everyone races
    const dt = 1 / 60;
    let steps = 0, msgsMax = 0;
    while (!(a.results && b.results) && steps < 60 * 220) {
      now += dt * 1000; vi.advanceTimersByTime(dt * 1000);
      hub.tick();
      a.pump(now, dt); b.pump(now, dt);
      steps++;
      msgsMax = Math.max(msgsMax, a.inbox.length);
    }
    expect(a.you).not.toBe(b.you);
    expect(a.results).toBeTruthy();
    expect(a.results).toEqual(b.results);
    expect(a.results).toHaveLength(8);
    const humans = a.results.filter((r: any) => r.k === a.you || r.k === b.you);
    for (const h of humans) { expect(h.est).toBe(false); expect(h.time).toBeGreaterThan(50); }
    expect(a.closed || b.closed).toBe(false);
    expect(hub.stats.rooms).toBe(0);
    // both humans finished, so both scored, and their countries got the points
    const board = hub.board.top();
    expect(board.map((r) => r.code).sort()).toEqual(['IN', 'LK']);
    const placeA = a.results.findIndex((r: any) => r.k === a.you) + 1;
    expect(hub.board.top().find((r) => r.code === 'LK')!.points).toBeGreaterThanOrEqual(pointsFor(placeA, 0));
    console.log('race secs', (steps / 60 - 12).toFixed(1), 'results', a.results.map((r: any) => `${r.k}:${r.time.toFixed(1)}${r.est ? '~' : ''}`).join(' '), 'hits taken', a.hitsTaken, b.hitsTaken);
    vi.useRealTimers();
  });

  it('private rooms: code join, host start, bad codes', () => {
    let now = 0;
    const hub = new Hub(() => now);
    const host = new FakeClient(hub, 'Host'), guest = new FakeClient(hub, 'Guest'), lost = new FakeClient(hub, 'Lost');
    for (const c of [host, guest, lost]) { hub.open(c.conn, { code: 'LK', name: '' }); c.say({ t: 'hello', v: PROTOCOL, name: c.name }); }
    host.say({ t: 'create' });
    const code = (host.inbox.find((m) => m.t === 'lobby') as any).code;
    expect(code).toMatch(/^[A-Z]{4}$/);
    guest.say({ t: 'join', code: code.toLowerCase() });
    lost.say({ t: 'join', code: 'ZZZZ' });
    expect(lost.inbox.some((m) => m.t === 'error')).toBe(true);
    guest.say({ t: 'go' });                      // only the host can start
    expect(guest.inbox.some((m) => m.t === 'start')).toBe(false);
    host.say({ t: 'go' });
    expect(guest.inbox.some((m) => m.t === 'start')).toBe(true);
    lost.say({ t: 'join', code });
    expect((lost.inbox.filter((m) => m.t === 'error').pop() as any).msg).toMatch(/started/);
  });

  it('drops floods and old clients', () => {
    const hub = new Hub(() => 0);
    const c = new FakeClient(hub, 'x');
    hub.open(c.conn, { code: '', name: '' });
    c.say({ t: 'hello', v: 999, name: 'x' });
    expect(c.inbox.some((m) => m.t === 'error')).toBe(true);
    for (let i = 0; i < 100; i++) c.say({ t: 'ping', c: i });
    expect(c.closed).toBe(true);
  });
});

describe('board', () => {
  it('sums by country, ranks, ignores junk, saves', async () => {
    const saved: any[] = [];
    const b = new Board({ kind: 'test', load: async () => [{ code: 'US', name: 'United States', points: 50, races: 1, wins: 0 }], save: async (r) => { saved.push(r); } });
    await b.ready;
    b.add('LK', 'Sri Lanka', 100, true); b.add('LK', 'Sri Lanka', 30, false); b.add('xx', 'bad', 10, false); b.add('IN', 'India', 0, false);
    expect(b.top().map((r) => [r.code, r.points, r.races, r.wins])).toEqual([['LK', 130, 2, 1], ['US', 50, 1, 0]]);
    expect(b.rankOf('US')).toBe(2);
    await b.flush();
    expect(saved.at(-1)[0].code).toBe('LK');
  });
});
