import { describe, it, expect, vi } from 'vitest';
import { Hub, wireRacer, wireBall } from '../src/server/hub.ts';
import { RaceSim, makeRacer } from '../src/shared/sim.ts';
import { PROTOCOL, type ServerMsg } from '../src/shared/protocol.ts';
import { Board, pointsFor, boardKey } from '../src/server/board.ts';

/** a headless player: its own sim, own sleigh on autopilot, everyone else from the server */
class FakeClient {
  inbox: ServerMsg[] = [];
  sim: RaceSim | null = null;
  you = -1; startAt = 0; race = ''; course: any = null; resumed = 0; errors: string[] = []; results: any = null; hitsTaken = 0; closed = false;
  conn = { send: (d: string) => this.inbox.push(JSON.parse(d)), close: () => { this.closed = true; } };
  constructor(public hub: Hub, public name: string) {}
  say(m: object) { this.hub.message(this.conn, JSON.stringify(m)); }
  /** connection dropped: come back on a new socket (optionally to a replacement server) and rejoin the race */
  reconnect(hub: Hub, country: { code: string; name: string }) {
    this.hub.close(this.conn);
    this.hub = hub;
    this.conn = { send: (d: string) => this.inbox.push(JSON.parse(d)), close: () => { this.closed = true; } };
    hub.open(this.conn, country);
    this.say({ t: 'hello', v: PROTOCOL, name: this.name });
    const sim = this.sim!;
    this.say({ t: 'resume', race: this.race, k: this.you, startAt: this.startAt, course: this.course, roster: sim.racers.map((r) => ({ k: r.k, name: r.name, flag: r.flag, human: r.human, g: r.g })), states: sim.racers.map(wireRacer), fin: sim.racers.filter((r) => r.finished).map((r) => [r.k, r.finishTime]), hits: 0 });
  }
  pump(now: number, dt: number) {
    for (const m of this.inbox.splice(0)) {
      if (m.t === 'start') {
        this.you = m.you; this.startAt = m.at; this.race = m.race;
        this.course = m.course;
        this.sim = new RaceSim(m.course);
        this.sim.racers = m.racers.map((i) => makeRacer(i.k, i.name, i.flag, i.k === m.you ? 'ai' : 'remote', i.human, i.g));
        this.sim.reset();
      } else if (m.t === 'snap' && this.sim) {
        for (const w of m.r) if (w[0] !== this.you) Object.assign(this.sim.racers[w[0]], { s: w[1], u: w[2], vs: w[3], vu: w[4], y: w[5], vy: w[6], psi: w[7], air: w[9] > 0 });
      } else if (m.t === 'throw' && this.sim) this.sim.addBall(m.b, this.sim.racers[m.k]);
      else if (m.t === 'results') { this.results = m.list; (this as any).lastResults = m; }
      else if (m.t === 'resumed') this.resumed++;
      else if (m.t === 'error') this.errors.push(m.msg);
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
    // results carry the breakdown, style is capped, and the finish shows up in the live feed
    const res = (a as any).lastResults as { awards: any[] };
    expect(res.awards).toHaveLength(2);
    for (const w of res.awards) { expect(w.style).toBeGreaterThanOrEqual(0); expect(w.style).toBeLessThanOrEqual(20); expect(w.pts).toBe(pointsFor(w.place, w.hits, w.style)); }
    expect(res.awards.some((w) => w.style > 0)).toBe(true);
    expect(hub.live.recent.map((x) => x.name).sort()).toEqual(['Devscript', 'Rayaan']);
    const placeA = a.results.findIndex((r: any) => r.k === a.you) + 1;
    expect(hub.board.top().find((r) => r.code === 'LK')!.points).toBeGreaterThanOrEqual(pointsFor(placeA, 0, 0));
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
  it('keeps preview and production boards apart', () => {
    expect(boardKey('production')).toBe('countries-2026-v2');
    expect(boardKey()).toBe(boardKey('production'));
    expect(boardKey('deploy-preview')).toBe('countries-2026-v2-deploy-preview');
    expect(boardKey('branch-deploy')).not.toBe(boardKey('production'));
  });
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

describe('dropped connections and server restarts', () => {
  const LK = { code: 'LK', name: 'Sri Lanka' }, IN = { code: 'IN', name: 'India' };
  function start(now: { t: number }) {
    const hub = new Hub(() => now.t);
    const a = new FakeClient(hub, 'Rayaan'), b = new FakeClient(hub, 'Kasun');
    hub.open(a.conn, LK); hub.open(b.conn, IN);
    for (const c of [a, b]) { c.say({ t: 'hello', v: PROTOCOL, name: c.name }); c.say({ t: 'quick' }); }
    return { hub, a, b };
  }
  function run(now: { t: number }, hubRef: { hub: Hub }, cs: FakeClient[], until: () => boolean, maxSecs: number) {
    const dt = 1 / 60;
    for (let i = 0; i < maxSecs * 60 && !until(); i++) { now.t += dt * 1000; vi.advanceTimersByTime(dt * 1000); hubRef.hub.tick(); for (const c of cs) c.pump(now.t, dt); }
  }

  it('a player whose connection blips rejoins the same race and still scores', () => {
    vi.useFakeTimers();
    const now = { t: 5_000_000 }, { hub, a, b } = start(now), ref = { hub };
    run(now, ref, [a, b], () => !!a.sim && a.sim.time > 20, 60);
    hub.close(a.conn);                                   // gone for two seconds
    run(now, ref, [b], () => false, 2);
    a.reconnect(hub, LK);
    run(now, ref, [a, b], () => !!(a.results && b.results), 200);
    expect(a.resumed).toBe(1);
    expect(a.errors).toEqual([]);
    expect(a.results).toEqual(b.results);
    expect(a.results.find((r: any) => r.k === a.you).est).toBe(false);
    expect(hub.board.top().map((r) => r.code).sort()).toEqual(['IN', 'LK']);
    vi.useRealTimers();
  });

  it('a race carries on when the server instance is replaced mid-race', () => {
    vi.useFakeTimers();
    const now = { t: 9_000_000 }, { hub, a, b } = start(now), ref = { hub };
    run(now, ref, [a, b], () => !!a.sim && a.sim.time > 25, 60);
    const before = a.sim!.racers.map((r) => r.s);
    const hub2 = new Hub(() => now.t);                   // brand new instance: knows nothing
    ref.hub = hub2;
    a.reconnect(hub2, LK); b.reconnect(hub2, IN);
    expect(hub2.stats.races).toBe(1);                    // both landed in one rebuilt race
    run(now, ref, [a, b], () => !!(a.results && b.results), 200);
    expect(a.resumed + b.resumed).toBe(2);
    expect(a.errors.concat(b.errors)).toEqual([]);
    expect(a.results).toEqual(b.results);
    expect(a.results).toHaveLength(8);
    for (const k of [a.you, b.you]) expect(a.results.find((r: any) => r.k === k).est).toBe(false);
    // bots kept their places instead of restarting from the grid
    for (const r of a.sim!.racers) expect(r.s).toBeGreaterThan(before[r.k] - 5);
    expect(hub2.board.top().map((r) => r.code).sort()).toEqual(['IN', 'LK']);
    vi.useRealTimers();
  });

  it('rejects made-up races and other players\' seats', () => {
    const now = { t: 1000 }, hub = new Hub(() => now.t), c = new FakeClient(hub, 'x');
    hub.open(c.conn, LK); c.say({ t: 'hello', v: PROTOCOL, name: 'x' });
    c.say({ t: 'resume', race: 'ABCDEFGH', k: 0, startAt: now.t - 999_999, roster: [], states: [], fin: [], hits: 0 });
    c.say({ t: 'resume', race: 'nope', k: 0, startAt: now.t, roster: [], states: [], fin: [], hits: 0 });
    expect(c.inbox.filter((m) => m.t === 'error')).toHaveLength(2);
    expect(hub.stats.rooms).toBe(0);
  });

  it('a private lobby can be re-opened with its old code after a restart', () => {
    const hub = new Hub(() => 0), h = new FakeClient(hub, 'Host'), g = new FakeClient(hub, 'Guest');
    for (const c of [h, g]) { hub.open(c.conn, LK); c.say({ t: 'hello', v: PROTOCOL, name: c.name }); c.say({ t: 'create', code: 'KUHS' }); }
    const lobby = g.inbox.filter((m) => m.t === 'lobby').pop() as any;
    expect(lobby.code).toBe('KUHS');
    expect(lobby.players).toHaveLength(2);
  });

  it('reports live stats', () => {
    const hub = new Hub(() => 0), c = new FakeClient(hub, 'x');
    hub.open(c.conn, LK);
    expect((c.inbox[0] as any).stats).toEqual({ online: 1, racing: 0, races: 0, recent: [] });
  });
});

describe('tracks, laps and friends-only races', () => {
  const open = (hub: Hub, name: string, code = 'LK') => { const c = new FakeClient(hub, name); hub.open(c.conn, { code, name: code }, name); c.say({ t: 'hello', v: PROTOCOL, name }); return c; };
  const last = (c: FakeClient, t: string) => c.inbox.filter((m) => m.t === t).pop() as any;
  const run = (hub: Hub, cs: FakeClient[], clock: { now: number }, maxSecs: number) => {
    const dt = 1 / 60; let steps = 0;
    while (!cs.every((c) => c.results) && steps++ < 60 * maxSecs) { clock.now += dt * 1000; vi.advanceTimersByTime(dt * 1000); hub.tick(); for (const c of cs) c.pump(clock.now, dt); }
  };

  it('a friends race has no bots unless the host adds them; only the host sets the course', () => {
    vi.useFakeTimers();
    const clock = { now: 1000 }, board = new Board();
    const hub = new Hub(() => clock.now, board);
    const a = open(hub, 'Ann', 'LK'), b = open(hub, 'Ben', 'IN');
    a.say({ t: 'create' });
    const l0 = last(a, 'lobby');
    expect([l0.bots, l0.track, l0.laps]).toEqual([false, 'reindeer', 1]);
    b.say({ t: 'join', code: l0.code });
    b.say({ t: 'set', track: 'glacier', laps: 3, bots: true });            // not the host: ignored
    expect(last(b, 'lobby').track).toBe('reindeer');
    a.say({ t: 'set', track: 'nowhere', laps: 9 });                         // junk: ignored
    a.say({ t: 'set', track: 'pinecone', laps: 2 });
    const l1 = last(b, 'lobby');
    expect([l1.track, l1.laps, l1.bots]).toEqual(['pinecone', 2, false]);
    a.say({ t: 'go' });
    const st = last(a, 'start');
    expect(st.racers.length).toBe(2);
    expect(st.racers.every((r: any) => r.human)).toBe(true);
    expect(st.course.track).toBe('pinecone'); expect(st.course.laps).toBe(2); expect(st.course.seed).toBeGreaterThan(0);
    expect(new Set(st.racers.map((r: any) => r.g)).size).toBe(2);           // two different front boxes
    run(hub, [a, b], clock, 200);
    const res = (a as any).lastResults;
    expect(res.list.length).toBe(2);
    expect(res.awards.length).toBe(2);
    expect(res.awards.map((x: any) => x.place).sort()).toEqual([1, 2]);
    // two laps of the short track take about twice one lap
    expect(res.list[0].time).toBeGreaterThan(55); expect(res.list[0].time).toBeLessThan(95);
    expect(board.top(5).reduce((n, r) => n + r.points, 0)).toBeGreaterThan(150);
  });

  it('riding alone with no bots is a time trial: it finishes but scores nothing', () => {
    vi.useFakeTimers();
    const clock = { now: 1000 }, board = new Board();
    const hub = new Hub(() => clock.now, board);
    const a = open(hub, 'Solo');
    a.say({ t: 'create' }); a.say({ t: 'set', track: 'pinecone' }); a.say({ t: 'go' });
    expect(last(a, 'start').racers.length).toBe(1);
    run(hub, [a], clock, 120);
    const res = (a as any).lastResults;
    expect(res.list.length).toBe(1); expect(res.list[0].est).toBe(false);
    expect(res.awards[0].pts).toBe(0);
    expect(board.top(5).length).toBe(0);
  });

  it('the host can add bots back', () => {
    const hub = new Hub(() => 1000);
    const a = open(hub, 'Ann');
    a.say({ t: 'create' }); a.say({ t: 'set', bots: true }); a.say({ t: 'go' });
    const st = last(a, 'start');
    expect(st.racers.length).toBe(8); expect(st.racers.filter((r: any) => r.human).length).toBe(1);
  });

  it('a lapped friends race survives a server restart', () => {
    vi.useFakeTimers();
    const clock = { now: 1000 };
    const hub1 = new Hub(() => clock.now), hub2 = new Hub(() => clock.now, new Board());
    const a = open(hub1, 'Ann'), b = open(hub1, 'Ben', 'IN');
    a.say({ t: 'create' }); b.say({ t: 'join', code: last(a, 'lobby').code });
    a.say({ t: 'set', track: 'pinecone', laps: 2 }); a.say({ t: 'go' });
    const dt = 1 / 60;
    for (let i = 0; i < 60 * 25; i++) { clock.now += dt * 1000; hub1.tick(); a.pump(clock.now, dt); b.pump(clock.now, dt); }
    a.reconnect(hub2, { code: 'LK', name: 'LK' }); b.reconnect(hub2, { code: 'IN', name: 'IN' });
    let steps = 0;
    while (!(a.results && b.results) && steps++ < 60 * 150) { clock.now += dt * 1000; vi.advanceTimersByTime(dt * 1000); hub2.tick(); a.pump(clock.now, dt); b.pump(clock.now, dt); }
    expect(a.resumed + b.resumed).toBe(2);
    expect((a as any).lastResults.list.length).toBe(2);
    expect((a as any).lastResults.awards.length).toBe(2);
  });
});
