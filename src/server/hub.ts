// Rooms, matchmaking and race hosting. Knows nothing about the transport: the
// Netlify Server entry and the local dev server both feed it the same events.
import { RaceSim, makeRacer, stylePoints, START_DELAY, type Racer } from '../shared/sim.ts';
import { WALL, TRACKS, DEFAULT_TRACK, MAX_LAPS, isTrack } from '../shared/track.ts';
import { clamp } from '../shared/math.ts';
import { wireRacer, wireBall } from '../shared/wire.ts';
import { Board, pointsFor } from './board.ts';
export { wireRacer, wireBall };
import {
  PROTOCOL, SNAP_HZ, MAX_RACERS, QUICK_LOBBY_SECS, FINISH_GRACE_SECS, RACE_MAX_SECS, ROOM_CODE_CHARS, RESUME_GRACE_SECS,
  cleanName, raceLimits, type CourseInfo, type ClientMsg, type ServerMsg, type RacerInfo, type WireRacer, type WireBall, type LiveStats, type Activity, type Award,
} from '../shared/protocol.ts';

export interface Conn { send(data: string): void; close(code?: number, reason?: string): void }
export interface Country { code: string; name: string }

interface Player {
  conn: Conn; name: string; country: Country; hello: boolean;
  room: Room | null; k: number; ip: string;
  msgN: number; msgT: number;
}

const BOTS: [string, string][] = [
  ['Jake', 'US'], ['Emma', 'GB'], ['Liam', 'IE'], ['Lena', 'DE'], ['Chloe', 'FR'], ['Lars', 'NO'], ['Sofia', 'IT'],
  ['Noah', 'CA'], ['Mia', 'AU'], ['Lucas', 'ES'], ['Olivia', 'US'], ['Ben', 'NL'], ['Ella', 'SE'], ['Max', 'AT'],
];
const SUB = 1 / 60;
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

class Room {
  phase: 'lobby' | 'race' | 'done' = 'lobby';
  members: Player[] = [];
  host: Player | null = null;
  lobbyEnds: number | null = null;
  startAt = 0;
  sim: RaceSim | null = null;
  info: RacerInfo[] = [];
  firstFinish: number | null = null;
  simClock = 0;     // server ms the sim has been stepped up to
  snapClock = 0;
  raceId = '';
  emptySince = 0;   // when the last player dropped out of a running race
  track = DEFAULT_TRACK; laps = 1; seed = 0;
  bots: boolean;    // empty seats filled with bots (always in quick races; the host's choice among friends)
  scoring = true;   // false for a lone rider with no bots: a time trial earns no points
  minT = 30; maxT = RACE_MAX_SECS;
  constructor(public code: string, public mode: 'quick' | 'private') { this.bots = mode === 'quick'; }
}

export class Hub {
  private players = new Map<Conn, Player>();
  private rooms = new Map<string, Room>();
  private races = new Map<string, Room>();        // running races by id, so dropped players can find theirs
  private statsAt = 0;
  private recent: Activity[] = [];                // latest finishes, newest first, for the menu's live feed
  private awards = new Map<string, number[]>();   // recent award times per address
  // Wall-clock time: a replacement server instance carries on with the same race clock.
  constructor(private now: () => number = () => Date.now(), public board: Board = new Board()) {}

  get live(): LiveStats {
    let racing = 0, races = 0;
    for (const r of this.rooms.values()) if (r.phase === 'race' && r.members.length) { races++; racing += r.members.length; }
    return { online: this.players.size, racing, races, recent: this.recent };
  }
  get stats() { return { players: this.players.size, rooms: this.rooms.size, ...this.live }; }

  open(conn: Conn, country: Country, ip = '') {
    this.players.set(conn, { conn, name: 'Rider', country, hello: false, room: null, k: -1, ip, msgN: 0, msgT: this.now() });
    this.send(conn, { t: 'welcome', country, stats: this.live });
  }

  close(conn: Conn) {
    const p = this.players.get(conn);
    if (!p) return;
    this.leaveRoom(p);
    this.players.delete(conn);
  }

  message(conn: Conn, raw: unknown) {
    const p = this.players.get(conn);
    if (!p) return;
    if (typeof raw !== 'string' || raw.length > 4096) return;
    // flood guard
    const t = this.now();
    if (t - p.msgT > 1000) { p.msgT = t; p.msgN = 0; }
    if (++p.msgN > 90) { conn.close(1008, 'Too many messages'); return; }
    let m: ClientMsg;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'hello':
        if (m.v !== PROTOCOL) { this.send(conn, { t: 'error', msg: 'Please reload: the game was updated.' }); return; }
        p.name = cleanName(m.name); p.hello = true; break;
      case 'ping': if (finite(m.c)) this.send(conn, { t: 'pong', c: m.c, s: this.now() }); break;
      case 'quick': if (p.hello) this.joinQuick(p); break;
      case 'create': if (p.hello) this.createPrivate(p, m.code); break;
      case 'resume': if (p.hello) this.onResume(p, m); break;
      case 'join': if (p.hello) this.joinPrivate(p, String(m.code ?? '').toUpperCase().slice(0, 4)); break;
      case 'set': this.onSet(p, m); break;
      case 'go': if (p.room && p.room.host === p && p.room.phase === 'lobby') this.startRace(p.room); break;
      case 'leave': this.leaveRoom(p); break;
      case 'st': this.onState(p, m.r); break;
      case 'throw': this.onThrow(p, m.b); break;
      case 'hit': this.onHit(p, m.id, m.by); break;
      case 'fin': this.onFinish(p, m.time); break;
    }
  }

  /** call ~60 times a second */
  tick() {
    const t = this.now();
    for (const room of this.rooms.values()) {
      if (room.phase === 'lobby' && room.lobbyEnds !== null && t >= room.lobbyEnds) this.startRace(room);
      if (room.phase === 'race') this.raceTick(room, t);
    }
    // tell everyone on the menu or in a lobby what is happening on the mountain
    if (t - this.statsAt > 5000) {
      this.statsAt = t;
      const data = JSON.stringify({ t: 'stats', stats: this.live } satisfies ServerMsg);
      for (const p of this.players.values()) if (!p.room || p.room.phase === 'lobby') { try { p.conn.send(data); } catch { /* closing */ } }
    }
  }
  /** add a finish to the live feed (newest first, last six kept) */
  note(a: Activity) { this.recent.unshift(a); this.recent.length = Math.min(this.recent.length, 6); }
  private drop(room: Room) { this.rooms.delete(room.code); if (room.raceId) this.races.delete(room.raceId); }

  // ------------------------------------------------------------ lobbies
  private joinQuick(p: Player) {
    this.leaveRoom(p);
    let room = [...this.rooms.values()].find((r) => r.mode === 'quick' && r.phase === 'lobby' && r.members.length < MAX_RACERS);
    if (!room) {
      room = new Room(this.newCode(), 'quick'); this.rooms.set(room.code, room);
      // quick races tour the mountains: a different track each time, short ones run twice
      const def = TRACKS[Math.floor(Math.random() * TRACKS.length)];
      room.track = def.id; room.laps = def.id === 'pinecone' ? 2 : 1;
    }
    this.addMember(room, p);
    if (room.lobbyEnds === null) room.lobbyEnds = this.now() + QUICK_LOBBY_SECS * 1000;
    if (room.members.length >= MAX_RACERS) this.startRace(room); else this.sendLobby(room);
  }
  private createPrivate(p: Player, want?: unknown) {
    // after a reconnect, players ask for their old code back: first one re-opens the lobby, the rest join it
    const code = typeof want === 'string' && new RegExp(`^[${ROOM_CODE_CHARS}]{4}$`).test(want) ? want : null;
    if (code && this.rooms.has(code)) { this.joinPrivate(p, code); return; }
    this.leaveRoom(p);
    const room = new Room(code ?? this.newCode(), 'private');
    this.rooms.set(room.code, room);
    this.addMember(room, p);
    this.sendLobby(room);
  }
  private joinPrivate(p: Player, code: string) {
    const room = this.rooms.get(code);
    if (!room || room.mode !== 'private') { this.send(p.conn, { t: 'error', msg: 'No race with that code.' }); return; }
    if (room.phase !== 'lobby') { this.send(p.conn, { t: 'error', msg: 'That race has already started.' }); return; }
    if (room.members.length >= MAX_RACERS) { this.send(p.conn, { t: 'error', msg: 'That race is full.' }); return; }
    this.leaveRoom(p);
    this.addMember(room, p);
    if (room.members.length >= MAX_RACERS) this.startRace(room); else this.sendLobby(room);
  }
  private onSet(p: Player, m: Extract<ClientMsg, { t: 'set' }>) {
    const room = p.room;
    if (!room || room.mode !== 'private' || room.phase !== 'lobby' || room.host !== p) return;
    if (isTrack(m.track)) room.track = m.track;
    if (Number.isInteger(m.laps) && m.laps! >= 1 && m.laps! <= MAX_LAPS) room.laps = m.laps!;
    if (typeof m.bots === 'boolean') room.bots = m.bots;
    this.sendLobby(room);
  }
  private addMember(room: Room, p: Player) {
    room.members.push(p); p.room = room; p.k = -1;
    if (!room.host) room.host = p;
  }
  private leaveRoom(p: Player) {
    const room = p.room;
    if (!room) return;
    room.members = room.members.filter((m) => m !== p);
    p.room = null;
    if (room.host === p) room.host = room.members[0] ?? null;
    if (room.phase === 'race' && room.sim && p.k >= 0) {
      // their sleigh carries on as a bot so the race still makes sense
      const r = room.sim.racers[p.k];
      r.control = 'ai'; r.human = false;
      this.broadcast(room, { t: 'left', k: p.k });
    }
    p.k = -1;
    if (!room.members.length) {
      // a running race waits a little for a dropped connection to come back
      if (room.phase === 'race') room.emptySince = this.now(); else this.drop(room);
      return;
    }
    if (room.phase === 'lobby') this.sendLobby(room);
  }
  private sendLobby(room: Room) {
    const players: RacerInfo[] = room.members.map((m, i) => ({ k: i, name: m.name, flag: m.country.code, human: true }));
    const startsIn = room.lobbyEnds === null ? null : Math.max(0, (room.lobbyEnds - this.now()) / 1000);
    for (const m of room.members) this.send(m.conn, { t: 'lobby', code: room.code, mode: room.mode, host: room.host === m, players, startsIn, track: room.track, laps: room.laps, bots: room.bots });
  }
  private newCode() {
    for (;;) {
      let c = '';
      for (let i = 0; i < 4; i++) c += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
  }

  // ------------------------------------------------------------ racing
  private startRace(room: Room) {
    if (room.phase !== 'lobby' || !room.members.length) return;
    room.phase = 'race';
    room.seed = 1 + Math.floor(Math.random() * 1e9);
    const sim = new RaceSim({ track: room.track, laps: room.laps, seed: room.seed });
    const lim = raceLimits(sim.raceLength);
    room.minT = lim.min; room.maxT = lim.max;
    // humans get random racer numbers; bots fill the rest of the grid when the room wants them
    const n = room.bots ? MAX_RACERS : room.members.length;
    room.scoring = room.bots || n >= 2;
    const slots = [...Array(n).keys()].sort(() => Math.random() - 0.5);
    const bots = [...BOTS].sort(() => Math.random() - 0.5);
    const byK: (Player | null)[] = Array(n).fill(null);
    room.members.forEach((m, i) => { m.k = slots[i]; byK[m.k] = m; });
    // a small field lines up on the front boxes, in random order
    const boxes = n < MAX_RACERS ? [1, 2, 0, 3, 5, 6, 4, 7].slice(0, n).sort(() => Math.random() - 0.5) : null;
    room.info = [];
    for (let k = 0; k < n; k++) {
      const m = byK[k];
      const [bn, bf] = bots[k];
      const info: RacerInfo = m ? { k, name: m.name, flag: m.country.code, human: true } : { k, name: bn, flag: bf, human: false };
      if (boxes) info.g = boxes[k];
      room.info.push(info);
      sim.racers.push(makeRacer(k, info.name, info.flag, m ? 'remote' : 'ai', !!m, info.g));
    }
    sim.reset();
    room.sim = sim;
    room.startAt = this.now() + START_DELAY * 1000 + 400;
    room.simClock = room.startAt;
    room.snapClock = 0;
    room.firstFinish = null;
    room.raceId = Array.from({ length: 8 }, () => ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)]).join('');
    this.races.set(room.raceId, room);
    for (const m of room.members) this.send(m.conn, { t: 'start', race: room.raceId, at: room.startAt, you: m.k, racers: room.info, course: { track: room.track, laps: room.laps, seed: room.seed } });
  }

  private raceTick(room: Room, t: number) {
    const sim = room.sim!;
    if (!room.members.length && t - room.emptySince > RESUME_GRACE_SECS * 1000) { this.drop(room); return; }
    if (t < room.startAt) return;
    sim.phase = 'race';
    // fixed-step the sim up to now
    let n = 0;
    while (room.simClock + SUB * 1000 <= t && n++ < 20) {
      sim.step(SUB);
      room.simClock += SUB * 1000;
      for (const e of sim.drain()) {
        if (e.t === 'throw' && !e.r.human) this.broadcast(room, { t: 'throw', k: e.r.k, b: wireBall(e.ball) });
        else if (e.t === 'hit') this.broadcast(room, { t: 'hit', target: e.target.k, by: e.by.k, id: e.ball.id });
        else if (e.t === 'finish' && !e.r.human) this.broadcast(room, { t: 'fin', k: e.r.k, time: e.r.finishTime });
      }
    }
    if (room.simClock < t - 500) room.simClock = t;   // fell far behind (stall): skip ahead
    if (t - room.snapClock >= 1000 / SNAP_HZ) {
      room.snapClock = t;
      this.broadcast(room, { t: 'snap', ts: t, r: sim.racers.map(wireRacer) });
    }
    if (!room.members.length) return;      // nobody connected: keep the race warm until they return
    // finish the race once the humans are done (or out of time)
    const humans = sim.racers.filter((r) => r.human);
    const allDone = humans.every((r) => r.finished);
    const grace = room.firstFinish !== null && t - room.firstFinish > FINISH_GRACE_SECS * 1000;
    if (allDone || grace || sim.time > room.maxT) this.endRace(room, allDone ? 2500 : 0);
  }

  private endRace(room: Room, delayMs: number) {
    if (room.phase !== 'race') return;
    room.phase = 'done';
    const send = () => {
      const sim = room.sim!, finish = sim.finish;
      const list = sim.racers.map((r) => r.finished
        ? { k: r.k, time: r.finishTime, est: false }
        : { k: r.k, time: sim.time + Math.max(0, finish - r.s) / Math.max(20, r.v), est: true });
      list.sort((a, b) => a.time - b.time);
      // points for each human who actually crossed the line, credited to their country
      const awards: Award[] = [];
      for (const m of room.members) {
        const r = m.k >= 0 ? sim.racers[m.k] : null;
        if (!r || !r.finished || r.finishTime < room.minT) continue;
        const place = list.findIndex((x) => x.k === r.k) + 1;
        // a lone rider with no bots is practising: nothing to beat, so nothing to score
        const style = stylePoints(r), pts = room.scoring ? pointsFor(place, r.hits, style) : 0;
        awards.push({ k: r.k, pts, place, hits: r.hits, style });
        if (!room.scoring) continue;
        this.note({ name: m.name, flag: m.country.code, place, pts, at: this.now() });
        if (this.mayAward(m.ip)) this.board.add(m.country.code, m.country.name, pts, place === 1);
      }
      this.broadcast(room, { t: 'results', list, awards });
      for (const m of room.members) { m.room = null; m.k = -1; }
      room.members = [];
      this.drop(room);
    };
    if (delayMs) setTimeout(send, delayMs); else send();
  }

  private racerOf(p: Player): Racer | null {
    const room = p.room;
    if (!room || room.phase !== 'race' || !room.sim || p.k < 0) return null;
    return room.sim.racers[p.k];
  }

  private onState(p: Player, w: unknown) {
    const r = this.racerOf(p);
    if (!r || !Array.isArray(w) || w.length < 12 || !w.every(finite)) return;
    if (r.finished && (w as WireRacer)[1] < r.s) return;
    applyWire(r, w as WireRacer);
  }
  private onThrow(p: Player, b: unknown) {
    const r = this.racerOf(p);
    if (!r || !b || typeof b !== 'object') return;
    const x = b as WireBall;
    if (![x.s, x.u, x.y, x.vs, x.vu, x.vy, x.life].every(finite) || typeof x.id !== 'string' || !x.id.startsWith(r.k + ':')) return;
    const ball: WireBall = { id: x.id.slice(0, 16), s: x.s, u: x.u, y: x.y, vs: clamp(x.vs, -90, 90), vu: clamp(x.vu, -40, 40), vy: clamp(x.vy, -40, 40), life: clamp(x.life, 0, 2) };
    p.room!.sim!.addBall(ball, r);       // so bots can be hit by it
    p.room!.sim!.drain();
    this.broadcast(p.room!, { t: 'throw', k: r.k, b: ball }, p);
  }
  private onHit(p: Player, id: unknown, by: unknown) {
    const r = this.racerOf(p);
    if (!r || typeof id !== 'string' || !finite(by) || !Number.isInteger(by) || by < 0 || by >= p.room!.sim!.racers.length) return;
    const sim = p.room!.sim!;
    sim.removeBall(id); sim.drain();
    sim.racers[by].hits++;
    this.broadcast(p.room!, { t: 'hit', target: r.k, by, id }, p);
  }
  private onFinish(p: Player, time: unknown) {
    const r = this.racerOf(p);
    if (!r) return;
    const room = p.room!, elapsed = (this.now() - room.startAt) / 1000;
    if (r.finished || !finite(time) || time < room.minT || elapsed < room.minT + 2) return;   // nobody gets down the mountain that fast
    r.finished = true; r.finishTime = Math.min(time, elapsed + 3);
    if (p.room!.firstFinish === null) p.room!.firstFinish = this.now();
    this.broadcast(p.room!, { t: 'fin', k: r.k, time });
  }

  /** at most a full grid of awards per address per race-length, so one machine cannot farm the leaderboard */
  private mayAward(ip: string) {
    if (!ip) return true;
    const t = this.now(), list = (this.awards.get(ip) ?? []).filter((x) => t - x < 50_000);
    if (list.length >= MAX_RACERS) { this.awards.set(ip, list); return false; }
    list.push(t); this.awards.set(ip, list);
    if (this.awards.size > 5000) this.awards.clear();
    return true;
  }

  /**
   * A player whose connection dropped (network blip, the 30-minute connection limit, or the
   * server instance being replaced) rejoins their race. If this instance has never seen the
   * race, it is rebuilt from what the player's browser knows, so the race simply carries on.
   */
  private onResume(p: Player, m: Extract<ClientMsg, { t: 'resume' }>) {
    const t = this.now(), fail = () => this.send(p.conn, { t: 'error', msg: 'That race is over.' });
    if (typeof m.race !== 'string' || !/^[A-Z]{8}$/.test(m.race) || !Number.isInteger(m.k) || m.k < 0 || m.k >= MAX_RACERS) return fail();
    const c = m.course as CourseInfo | undefined;
    let room = this.races.get(m.race);
    if (!room) {
      const okW = (w: unknown): w is WireRacer => Array.isArray(w) && w.length >= 12 && w.every(finite);
      if (!c || !isTrack(c.track) || !Number.isInteger(c.laps) || c.laps < 1 || c.laps > MAX_LAPS || !finite(c.seed)) return fail();
      const n = Array.isArray(m.roster) ? m.roster.length : 0;
      if (n < 1 || n > MAX_RACERS || m.k >= n || !Array.isArray(m.states) || m.states.length !== n || !m.states.every(okW)) return fail();
      const sim = new RaceSim({ track: c.track, laps: c.laps, seed: c.seed });
      const lim = raceLimits(sim.raceLength);
      if (!finite(m.startAt) || t - m.startAt > lim.max * 1000 || m.startAt - t > 8000) return fail();
      room = new Room(this.newCode(), 'quick');
      room.phase = 'race'; room.raceId = m.race; room.startAt = m.startAt; room.emptySince = t;
      room.track = c.track; room.laps = c.laps; room.seed = c.seed; room.minT = lim.min; room.maxT = lim.max;
      room.bots = m.roster.some((x) => !x?.human); room.scoring = room.bots || n >= 2;
      room.info = m.roster.map((x, k) => ({ k, name: cleanName(x?.name), flag: String(x?.flag ?? '').replace(/[^A-Z]/g, '').slice(0, 2), human: !!x?.human, ...(Number.isInteger(x?.g) && x.g! >= 0 && x.g! < MAX_RACERS ? { g: x.g } : {}) }));
      // everyone starts as a bot here; humans take their sleigh back as each one reconnects
      for (const info of room.info) sim.racers.push(makeRacer(info.k, info.name, info.flag, 'ai', false, info.g));
      sim.reset();
      sim.phase = t >= m.startAt ? 'race' : 'grid';
      sim.time = Math.max(0, (t - m.startAt) / 1000);
      sim.racers.forEach((r, k) => applyWire(r, m.states[k]));
      if (Array.isArray(m.fin)) for (const f of m.fin.slice(0, MAX_RACERS)) {
        if (!Array.isArray(f) || !Number.isInteger(f[0]) || f[0] < 0 || f[0] >= n || !finite(f[1]) || f[1] < lim.min || f[1] > sim.time + 3) continue;
        if (room.info[f[0]].human && f[0] !== m.k) continue;        // other players report their own finish
        sim.racers[f[0]].finished = true; sim.racers[f[0]].finishTime = f[1];
      }
      room.sim = sim; room.simClock = Math.max(t, m.startAt);
      this.rooms.set(room.code, room); this.races.set(room.raceId, room);
    }
    if (room.phase !== 'race' || !room.sim || !room.info[m.k]?.human || room.members.some((x) => x.k === m.k)) return fail();
    this.leaveRoom(p);
    room.members.push(p); p.room = room; p.k = m.k;
    if (!room.host) room.host = p;
    const r = room.sim.racers[m.k];
    r.control = 'remote'; r.human = true; r.name = p.name; r.flag = p.country.code;
    room.info[m.k] = { ...room.info[m.k], name: p.name, flag: p.country.code, human: true };
    if (Array.isArray(m.states) && Array.isArray(m.states[m.k]) && m.states[m.k].length >= 12 && m.states[m.k].every(finite)) applyWire(r, m.states[m.k]);
    if (finite(m.hits)) r.hits = Math.max(r.hits, clamp(Math.floor(m.hits), 0, 5));
    this.send(p.conn, { t: 'resumed' });
    this.broadcast(room, { t: 'back', k: m.k }, p);
  }

  // ------------------------------------------------------------ io
  private send(conn: Conn, m: ServerMsg) { try { conn.send(JSON.stringify(m)); } catch { /* socket closing */ } }
  private broadcast(room: Room, m: ServerMsg, except?: Player) {
    const data = JSON.stringify(m);
    for (const x of room.members) if (x !== except) { try { x.conn.send(data); } catch { /* closing */ } }
  }
}


/** copy a sleigh's network state onto the server's copy, clamped to sane ranges */
function applyWire(r: Racer, w: WireRacer) {
  const [, s, u, vs, vu, y, vy, psi, steer, air, wobble, boost] = w;
  r.s = clamp(s, 0, 1e5); r.u = clamp(u, -WALL, WALL); r.vs = clamp(vs, -80, 80); r.vu = clamp(vu, -80, 80);
  r.v = Math.hypot(r.vs, r.vu); r.y = y; r.vy = vy; r.psi = clamp(psi, -1, 1); r.steer = clamp(steer, -1, 1);
  r.air = air > 0; r.wobble = clamp(wobble, 0, 1); r.boost = clamp(boost, 0, 2);
}
