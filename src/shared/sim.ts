// The race simulation: sleigh physics, bot driving, obstacles, pickups, bumps and
// snowballs. No rendering here: the browser draws from this state and turns the
// emitted events into particles and sounds; the server runs it for bots.
import { clamp, lerp, rand, wrapA } from './math.ts';
import { G, HALF_W, WALL, START_S, FINISH_S, RUNOUT_END, DEFAULT_TRACK, groundH, curvAt, useTrack, lapOf } from './track.ts';
import { buildCourse, COURSE_SEED, type Obstacle, type Pickup } from './course.ts';

/** who moves this sleigh: local keys/touch, a bot on this machine, or a player elsewhere */
export type Control = 'input' | 'ai' | 'remote';
export type Phase = 'grid' | 'race' | 'after';

export interface Racer {
  k: number;              // racer number 0..7 (also picks colours and the finish lane)
  g?: number;             // starting box, when the field is not the usual eight
  name: string; flag: string; human: boolean; control: Control;
  s: number; u: number; vs: number; vu: number; v: number;
  psi: number; spinW: number; y: number; vy: number; air: boolean; airT: number;
  slip: number; brake: number; wobble: number; steer: number;
  dragMul: number; skill: number; band: number;
  stun: number; boost: number; ammo: number; cd: number; hitCd: number; hits: number;
  targetU: number; pickU: number | undefined;
  finished: boolean; finishTime: number; stopped: boolean;
  inSteer: number; inBrake: boolean;   // latest input (control === 'input')
  nWall: number; nRock: number;
  draft: number;          // 0..1: how much of a tow this sleigh is getting from the one ahead
  jumps: number; draftT: number; airAcc: number;   // style: clean jumps, seconds spent in a slipstream
}
export interface Ball { id: string; s: number; u: number; y: number; vs: number; vu: number; vy: number; life: number; owner: Racer }

export type SimEvent =
  | { t: 'throw'; r: Racer; ball: Ball }
  | { t: 'hit'; by: Racer; target: Racer; ball: Ball }
  | { t: 'ballGone'; ball: Ball; hit: boolean }
  | { t: 'wall'; r: Racer; imp: number }
  | { t: 'land'; r: Racer; impact: number; loss: number; airT: number; boost: number }
  | { t: 'snowman' | 'rock'; r: Racer; o: Obstacle }
  | { t: 'pickup'; r: Racer; p: Pickup }
  | { t: 'bump'; a: Racer; b: Racer; rel: number }
  | { t: 'finish'; r: Racer }
  | { t: 'stopped'; r: Racer };

// physics constants
const DRAG = 0.00072;          // air drag (per metre)
const MU_ROAD = 0.02, MU_POWDER = 0.06, MU_BRAKE = 0.3;   // runner friction along the runners
const GRIP_ROAD = 1.6, GRIP_POWDER = 0.9;                  // sideways grip of the runners (x g)
export const GRID: [number, number][] = [[-7.5, 0], [-2.5, 0], [2.5, 0], [7.5, 0], [-7.5, -7], [-2.5, -7], [2.5, -7], [7.5, -7]];
/** grid slot -> starting box (the local player starts second row middle in solo) */
const GRID_ORDER = [5, 0, 1, 2, 3, 4, 6, 7];
export const START_DELAY = 3.2;
/** bonus points for driving with flair: 2 per jump, 1 per two seconds in a slipstream, capped */
export const STYLE_MAX = 20;
export const stylePoints = (r: { jumps: number; draftT: number }) => Math.min(STYLE_MAX, r.jumps * 2 + Math.floor(r.draftT / 2));
// Slipstream: tuck in behind another sleigh and it punches the hole in the air for you.
const DRAFT_NEAR = 3.5, DRAFT_FAR = 24;      // metres behind the sleigh ahead
const DRAFT_DRAG = 0.6, DRAFT_PULL = 2.4;    // share of air drag removed, and extra pull (m/s²)
// Jumps: a clean landing turns air time into a burst of speed.
const AIR_MIN = 0.45, AIR_BOOST_PER_SEC = 0.75, AIR_BOOST_MAX = 1.1;

export function maxCornerSpeed(kap: number) {
  const lat = (GRIP_ROAD * 0.5 + Math.min(0.27, Math.abs(kap) * 20)) * G * 0.88;
  return Math.sqrt(lat / Math.max(1e-4, Math.abs(kap)));
}

export function makeRacer(k: number, name: string, flag: string, control: Control, human: boolean, g?: number): Racer {
  const r = { k, name, flag, control, human, g } as Racer;
  resetRacer(r);
  return r;
}
export function resetRacer(r: Racer) {
  const gp = GRID[r.g ?? GRID_ORDER[r.k]] ?? GRID[0];
  r.s = START_S + gp[1]; r.u = gp[0];
  r.vs = 0; r.vu = 0; r.v = 0;
  r.psi = 0; r.spinW = 0;
  r.y = groundH(r.s, r.u); r.vy = 0; r.air = false; r.airT = 0;
  r.slip = 0; r.brake = 0; r.wobble = 0; r.steer = 0;
  r.dragMul = r.human ? 1 : rand(0.97, 1.05);
  r.skill = r.human ? 1 : rand(0.97, 1.08); r.band = 1; r.pickU = undefined;
  r.stun = 0; r.boost = 0;
  r.ammo = r.human ? 2 : 1;
  r.cd = rand(1.5, 4);
  r.targetU = r.u;
  r.finished = false; r.finishTime = 0; r.stopped = false;
  r.hitCd = 0; r.hits = 0; r.nWall = 0; r.nRock = 0;
  r.inSteer = 0; r.inBrake = false; r.draft = 0; r.jumps = 0; r.draftT = 0; r.airAcc = 0;
}

export class RaceSim {
  racers: Racer[] = [];
  balls: Ball[] = [];
  obstacles: Obstacle[];
  pickups: Pickup[];
  phase: Phase = 'grid';
  time = 0;
  /** where the humans are, for the bots' rubber band; null = work it out from human racers */
  bandRef: number | null = null;
  private ballN = 0;
  private events: SimEvent[] = [];

  trackId = DEFAULT_TRACK; laps = 1; seed = COURSE_SEED;

  constructor(opts: { track?: string; laps?: number; seed?: number } = {}) {
    this.obstacles = []; this.pickups = [];
    this.setup(opts.track ?? DEFAULT_TRACK, opts.laps ?? 1, opts.seed ?? COURSE_SEED);
  }
  /** choose the track, the number of laps and where this race's rocks and gifts go */
  setup(track: string, laps: number, seed: number) {
    this.trackId = track; this.laps = laps; this.seed = seed;
    this.use();
    const c = buildCourse(seed);
    this.obstacles = c.obstacles;
    this.pickups = c.pickups;
  }
  /** make this race's track the current one (a server runs races on different tracks) */
  use() { useTrack(this.trackId, this.laps); }
  /** finish line, as race distance */
  get finish() { this.use(); return FINISH_S; }
  get raceLength() { this.use(); return FINISH_S - START_S; }
  /** 1-based lap a sleigh is on */
  lap(r: { s: number }) { this.use(); return lapOf(r.s) + 1; }

  /** events since the last call */
  drain(): SimEvent[] { const e = this.events; this.events = []; return e; }
  private emit(e: SimEvent) { this.events.push(e); }
  owned(r: Racer) { return r.control !== 'remote'; }

  reset() {
    this.use();
    this.racers.forEach(resetRacer);
    this.balls.length = 0;
    this.obstacles.forEach((o) => { o.alive = true; });
    this.pickups.forEach((p) => { p.cd = 0; });
    this.phase = 'grid';
    this.time = 0;
    this.events = [];
  }

  ranking() {
    return [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.s - a.s;
    });
  }

  throwBall(r: Racer, id?: string): Ball | null {
    if (r.ammo <= 0 || r.stun > 0) return null;
    this.use();
    r.ammo--;
    const c = Math.cos(r.psi), sn = Math.sin(r.psi), V0 = 30;
    // aim along the slope ahead (a real throw is aimed at the target, not at the horizon)
    const bvs = r.vs + V0 * c, slope = (groundH(r.s + 12, r.u) - groundH(r.s, r.u)) / 12;
    const ball: Ball = { id: id ?? `${r.k}:${++this.ballN}`, s: r.s + c * 1.9, u: r.u + sn * 1.9, y: r.y + 2.2, vs: bvs, vu: r.vu + V0 * sn, vy: slope * bvs + 2.2, life: 1.8, owner: r };
    this.balls.push(ball);
    this.emit({ t: 'throw', r, ball });
    return ball;
  }

  /** a throw made elsewhere (network): the ball flies here too, from the sender's numbers */
  addBall(b: Omit<Ball, 'owner'>, owner: Racer) {
    if (this.balls.some((x) => x.id === b.id)) return;
    const ball = { ...b, owner };
    this.balls.push(ball);
    this.emit({ t: 'throw', r: owner, ball });
  }
  removeBall(id: string) {
    const i = this.balls.findIndex((b) => b.id === id);
    if (i >= 0) { this.emit({ t: 'ballGone', ball: this.balls[i], hit: true }); this.balls.splice(i, 1); }
  }

  /** a snowball hit on r, decided by whoever owns r */
  applyHit(target: Racer, by: Racer, ball: Ball) {
    const side = Math.sign(ball.u - target.u) || 1;
    target.vs = Math.max(target.vs - 6, 12); target.vu -= side * 1.2;
    target.wobble = 0.8;
    by.hits++;
  }

  private bandFor(r: Racer, ref: number | null) {
    if (ref === null) return 1;
    const gap = r.s - ref;
    return gap < -70 ? 0.86 : gap < -30 ? 0.93 : gap > 100 ? 1.12 : gap > 50 ? 1.05 : 1;
  }

  aiThink(r: Racer, dt: number) {
    const sp = Math.max(6, Math.hypot(r.vs, r.vu));
    const lookObs = 16 + sp * 1.1;
    // score candidate lanes: obstacles ahead, slower racers, distance to move
    let best = r.targetU, bestCost = 1e9;
    for (let cand = -HALF_W + 1.2; cand <= HALF_W - 1.2; cand += 0.8) {
      let cost = Math.abs(cand - r.u) * 0.12 + Math.abs(cand - r.targetU) * 0.06 + Math.abs(cand) * 0.02;
      for (const o of this.obstacles) {
        if (!o.alive) continue;
        const ds = o.s - r.s;
        if (ds < 2 || ds > lookObs) continue;
        const clear = Math.abs(o.u - cand) - (o.r + 1.4);
        if (clear < 0) cost += 8 + 10 * (1 - ds / lookObs);
        else if (clear < 1.2) cost += (1.2 - clear) * 2;
        const tReach = ds / sp, need = Math.abs(cand - r.u);
        if (clear < 0.5 && need > tReach * sp * 0.35) cost += 6;
      }
      for (const o of this.racers) {
        if (o === r) continue;
        const ds = o.s - r.s;
        const lat = Math.abs(o.u - cand);
        if (ds > 1 && ds < 9 && lat < 2 && o.v < r.v + 1.5) cost += 2.5;        // about to run into them: pull out
        else if (ds >= 9 && ds < DRAFT_FAR && lat < 1.2 && !o.finished) cost -= 1.1;   // sit in their slipstream
      }
      if (r.pickU !== undefined && Math.abs(cand - r.pickU) < 1) cost -= 1.5;
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    if (Math.random() < dt * 0.5) {
      r.pickU = undefined;
      for (const p of this.pickups) { const ds = p.s - r.s; if (p.cd <= 0 && ds > 20 && ds < 70) { r.pickU = p.u; break; } }
    }
    r.targetU = lerp(r.targetU, best, 1 - Math.exp(-dt * 6));
    // brake before corners that are too fast to hold
    let brake = 0;
    for (let ahead = 5; ahead < 10 + sp * 2.2; ahead += 6) {
      const vmax = maxCornerSpeed(curvAt(r.s + ahead)) * (r.skill || 1);
      const decel = (MU_ROAD + MU_BRAKE) * G;
      if (sp * sp - vmax * vmax > 2 * decel * ahead * 0.9) { brake = 1; break; }
    }
    r.brake = brake;
    // heading controller: aim at the target line, damp sideways drift, lean into curves
    const look = 14 + sp * 0.35;
    const kap = curvAt(r.s + sp * 0.4);
    const psiD = clamp(Math.atan2(r.targetU - r.u, look) - (r.vu / sp) * 0.9 + kap * sp * 0.55, -0.5, 0.5);
    r.steer = clamp((psiD - r.psi) * 4, -1, 1);
    // throw at whoever is lined up ahead
    r.cd -= dt;
    if (r.cd <= 0 && r.ammo > 0) {
      for (const o of this.racers) {
        if (o === r || o.finished) continue;
        const ds = o.s - r.s;
        if (ds > 6 && ds < 34 && Math.abs(o.u - (r.u + Math.sin(r.psi) * ds)) < 1.6) {
          if (this.throwBall(r)) r.cd = rand(2.5, 6);
          break;
        }
      }
    }
  }

  /** how strong a tow r is getting right now (0..1), from the best-placed sleigh ahead */
  tow(r: Racer) {
    if (r.air || r.finished || r.v < 14) return 0;
    let best = 0;
    for (const o of this.racers) {
      if (o === r || o.v < 12) continue;
      const ds = o.s - r.s;
      if (ds < DRAFT_NEAR || ds > DRAFT_FAR) continue;
      const width = 1.3 + ds * 0.05, lat = Math.abs(o.u - r.u);     // the wake widens behind the sleigh
      if (lat >= width) continue;
      best = Math.max(best, (1 - (ds - DRAFT_NEAR) / (DRAFT_FAR - DRAFT_NEAR)) * (1 - lat / width));
    }
    return Math.min(1, best * 1.6);
  }

  physics(r: Racer, dt: number) {
    const racing = this.phase === 'race';
    const active = racing || r.finished || this.phase === 'after';
    const gh = groundH(r.s, r.u);
    if (!active) { r.y = gh; r.vy = 0; r.v = 0; return; }

    const c = Math.cos(r.psi), sn = Math.sin(r.psi);
    const sp = Math.hypot(r.vs, r.vu);
    const offroad = Math.abs(r.u) > HALF_W;
    const brake = r.finished ? 0 : r.brake;

    // ---- runner friction & grip (only when touching snow)
    if (!r.air) {
      let vl = r.vs * c + r.vu * sn;      // along the runners
      let vt = -r.vs * sn + r.vu * c;     // across the runners
      const mu = (offroad ? MU_POWDER : MU_ROAD) + brake * MU_BRAKE;
      vl -= Math.sign(vl) * Math.min(Math.abs(vl), mu * G * dt);
      const grip = (offroad ? GRIP_POWDER : GRIP_ROAD) * (1 + brake * 0.25) * (r.stun > 0 ? 0.45 : 1);
      const maxT = grip * G * dt;
      vt -= clamp(vt, -maxT, maxT);
      r.slip = Math.abs(vt);
      r.vs = vl * c - vt * sn;
      r.vu = vl * sn + vt * c;
    } else r.slip = 0;

    // ---- external forces
    let as = 0, au = 0;
    if (!r.air) {
      const hS = (groundH(r.s + 0.6, r.u) - groundH(r.s - 0.6, r.u)) / 1.2;   // slope along the track
      const hU = (groundH(r.s, r.u + 0.4) - groundH(r.s, r.u - 0.4)) / 0.8;   // slope across
      as -= G * hS; au -= G * hU;
    }
    r.draft = lerp(r.draft, racing ? this.tow(r) : 0, 1 - Math.exp(-dt * (r.draft > 0 ? 2.5 : 4)));
    const k = DRAG * r.dragMul * (r.band || 1) * (1 - DRAFT_DRAG * r.draft);
    as -= k * sp * r.vs; au -= k * sp * r.vu;
    const kap = curvAt(r.s);
    as += kap * r.vs * r.vu;           // track frame rotating under us
    au -= kap * r.vs * r.vs * 0.5;     // corners push you outward (softened for fun)
    let thrust = 0;
    if (racing && !r.finished && sp < 34) thrust += 9 * (1 - sp / 34);   // push & tuck
    if (r.boost > 0) thrust += 13;
    if (racing && !r.finished) thrust += DRAFT_PULL * r.draft;
    if (!r.air) { as += thrust * c; au += thrust * sn; }
    r.vs += as * dt; r.vu += au * dt;

    // ---- heading (yaw)
    const spN = Math.hypot(r.vs, r.vu);
    const steerable = r.stun <= 0;
    const yaw = (steerable ? r.steer : 0) * (2.1 + brake * 0.8) * (r.air ? 0.5 : 1);
    const beta = spN > 2 ? Math.atan2(r.vu, r.vs) : r.psi;
    const align = r.air ? 0 : 3.5;
    r.psi = clamp(wrapA(r.psi + (yaw + r.spinW + wrapA(beta - r.psi) * align - kap * r.vs) * dt), -0.7, 0.7);
    r.spinW *= Math.exp(-dt * 6);
    if (!r.air && Math.abs(r.steer) < 0.15) r.psi -= wrapA(r.psi) * Math.min(1, dt * 2.5);   // auto-straighten
    if (spN < 7 && !r.air) r.psi -= r.psi * Math.min(1, dt * 2.5);

    // ---- after the finish: ease down along the run-out, then glide to a stop
    if (r.finished) {
      const dist = r.s - FINISH_S, Rr = RUNOUT_END - FINISH_S;
      const vt = dist < Rr - 45 ? lerp(26, 13, clamp(dist / (Rr - 45), 0, 1)) : Math.max(0, 13 * (RUNOUT_END - r.s) / 45);
      const vv = Math.hypot(r.vs, r.vu);
      if (vv > 0.05) { const f = lerp(vv, vt, 1 - Math.exp(-dt * 1.3)) / vv; r.vs *= f; r.vu *= f; }
      if (vt < 3 && !r.stopped && vv < 4) { r.stopped = true; this.emit({ t: 'stopped', r }); }
    }
    // ---- top speed cap (keeps pack shunts from launching anyone)
    { const vv = Math.hypot(r.vs, r.vu), cap = r.boost > 0 ? 60 : 53 + 4 * r.draft; if (vv > cap) { r.vs *= cap / vv; r.vu *= cap / vv; } }
    r.s += r.vs * dt;
    r.u += r.vu * dt;
    r.v = Math.hypot(r.vs, r.vu);

    // ---- fences
    if (Math.abs(r.u) > WALL) {
      const sg = Math.sign(r.u);
      r.u = sg * WALL;
      if (r.vu * sg > 0) {
        const imp = Math.abs(r.vu);
        if (imp > 3) r.nWall++;
        r.vu = -r.vu * 0.1; r.vs *= 0.985;
        r.psi *= 0.5;
        if (imp > 4) this.emit({ t: 'wall', r, imp });
      }
    }

    // ---- vertical: ground following, take-off, flight, landing
    const nh = groundH(r.s, r.u);
    if (r.air) {
      r.vy -= G * dt;
      r.y += r.vy * dt;
      r.airT += dt;
      if (r.y <= nh) {
        const gvy = (nh - groundH(r.s - r.vs * dt, r.u - r.vu * dt)) / dt;
        const impact = r.vy - gvy;
        r.y = nh; r.air = false;
        r.vy = gvy;
        let loss = 0;
        if (impact < -9) {
          loss = clamp((-impact - 9) * 0.015, 0, 0.1);
          r.vs *= 1 - loss; r.vu *= 1 - loss;
        }
        // a clean landing (straight, not sliding, not a belly-flop) pays the air time back as speed
        let boost = 0;
        if (racing && !r.finished && loss === 0 && r.airT >= AIR_MIN && Math.abs(r.psi) < 0.16 && Math.abs(r.vu) < 4) {
          boost = Math.min(AIR_BOOST_MAX, r.airT * AIR_BOOST_PER_SEC);
          r.boost = Math.max(r.boost, boost);
        }
        this.emit({ t: 'land', r, impact, loss, airT: r.airT, boost });
        r.airT = 0;
      }
    } else {
      const gvy = (nh - r.y) / dt;
      if (r.vy - gvy > 2.6 && spN > 12) { r.air = true; r.airT = 0; r.y += r.vy * dt; }
      else { r.vy = gvy; r.y = nh; }
    }

    r.stun = Math.max(0, r.stun - dt);
    r.boost = Math.max(0, r.boost - dt);
    r.hitCd = Math.max(0, r.hitCd - dt);
  }

  collideObstacles(r: Racer) {
    if (r.hitCd > 0) return;
    for (const o of this.obstacles) {
      if (!o.alive) continue;
      if (o.s - r.s > 6 || o.s - r.s < -3) continue;
      if (r.y - groundH(o.s, o.u) > (o.snowman ? 2.4 : 1.3)) continue;        // flying over it
      // sleigh = capsule along its heading
      const c = Math.cos(r.psi), sn = Math.sin(r.psi);
      const ds = o.s - r.s, du = o.u - r.u;
      const t = clamp(ds * c + du * sn, -1.3, 4.3);
      const cs = r.s + c * t, cu = r.u + sn * t;
      let ns = cs - o.s, nu = cu - o.u;
      const d = Math.hypot(ns, nu), rad = o.r + 0.5;
      if (d >= rad) continue;
      ns /= d || 1; nu /= d || 1;
      if (o.snowman) {
        o.alive = false;
        r.vs *= 0.85; r.vu *= 0.8; r.wobble = 0.4;
        this.emit({ t: 'snowman', r, o });
      } else {
        r.s += ns * (rad - d); r.u += nu * (rad - d);
        const vn = r.vs * ns + r.vu * nu;
        if (vn < 0) { r.vs -= 1.1 * vn * ns; r.vu -= 1.1 * vn * nu; }
        r.vs = Math.max(r.vs * 0.7, 14); r.vu *= 0.5;
        r.wobble = 0.6;
        r.nRock++;
        this.emit({ t: 'rock', r, o });
      }
      r.hitCd = 0.5;
      break;
    }
  }

  step(dt: number) {
    this.use();
    const racing = this.phase === 'race';
    if (racing) this.time += dt;
    let ref = this.bandRef;
    if (ref === null) {
      const hs = this.racers.filter((r) => r.human);
      ref = hs.length ? hs.reduce((a, r) => a + r.s, 0) / hs.length : null;
    }
    for (const r of this.racers) {
      if (!this.owned(r)) continue;
      if (racing && !r.finished) {
        if (r.control === 'input') {
          r.steer = lerp(r.steer, r.inSteer, 1 - Math.exp(-dt * 12));
          r.brake = r.inBrake ? 1 : 0;
        } else { this.aiThink(r, dt); r.band = this.bandFor(r, ref); }
      } else if (r.finished || this.phase === 'after') {
        r.cd = 99; this.aiThink(r, dt);
        const lane = clamp((r.k - 3.5) * 1.6, -6, 6);
        r.targetU = lerp(r.targetU, lane, 1 - Math.exp(-dt * 1.5));
      }
      this.physics(r, dt);
      if (racing && !r.finished && r.s >= FINISH_S) { r.finished = true; r.finishTime = this.time; this.emit({ t: 'finish', r }); }
      if (racing) this.collideObstacles(r);
      if (racing) {
        for (const p of this.pickups) {
          if (p.cd > 0) continue;
          if (p.s - r.s > -2 && p.s - r.s < 4.6 && Math.abs(p.u - r.u) < 1.8 && r.y - groundH(p.s, p.u) < 2.2) {
            if (p.kind === 'ammo') { if (r.ammo >= 3) continue; r.ammo = 3; } else r.boost = 1.6;
            p.cd = 4;
            this.emit({ t: 'pickup', r, p });
          }
        }
      }
      r.wobble = Math.max(0, r.wobble - dt);
    }

    // ---- style: counted from position and air state, so it works for sleighs driven elsewhere too
    if (racing) for (const r of this.racers) {
      if (r.finished) continue;
      if (r.air) r.airAcc += dt;
      else { if (r.airAcc >= AIR_MIN) r.jumps++; r.airAcc = 0; }
      if ((this.owned(r) ? r.draft : this.tow(r)) > 0.5) r.draftT += dt;
    }

    // ---- sleigh-to-sleigh bumps (equal mass). Each machine moves only the sleighs it owns.
    if (racing) {
      const rs = this.racers;
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        const oa = this.owned(a), ob = this.owned(b);
        if (!oa && !ob) continue;
        if (Math.abs(a.y - b.y) > 1.5) continue;
        const ds = b.s - a.s, du = b.u - a.u;
        const ox = 1.55 - Math.abs(du), oy = 5.9 - Math.abs(ds);
        if (ox <= 0 || oy <= 0) continue;
        let ns = 0, nu = 0, pen;
        if (ox < oy * 0.55) { nu = du === 0 ? 1 : Math.sign(du); pen = ox; } else { ns = Math.sign(ds) || 1; pen = oy; }
        if (oa) { a.s -= ns * pen / 2; a.u -= nu * pen / 2; }
        if (ob) { b.s += ns * pen / 2; b.u += nu * pen / 2; }
        const rel = (b.vs - a.vs) * ns + (b.vu - a.vu) * nu;
        if (rel < 0) {
          const j2 = -(1 + 0.1) * rel / 2;
          if (oa) { a.vs -= j2 * ns; a.vu -= j2 * nu; }
          if (ob) { b.vs += j2 * ns; b.vu += j2 * nu; }
          this.emit({ t: 'bump', a, b, rel });
        }
        a.u = clamp(a.u, -WALL, WALL); b.u = clamp(b.u, -WALL, WALL);
      }
    }

    // ---- snowballs: real arcs. Hits are decided by whoever owns the target.
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.vy -= G * dt;
      b.s += b.vs * dt; b.u += b.vu * dt; b.y += b.vy * dt;
      b.life -= dt;
      let hit: Racer | null = null;
      for (const r of this.racers) {
        if (r === b.owner || r.finished || !this.owned(r)) continue;
        const rel = b.s - r.s;
        if (rel > -1.7 && rel < 4.6 && Math.abs(r.u - b.u) < 1.0 && b.y > r.y - 0.2 && b.y < r.y + 2.6) { hit = r; break; }
      }
      if (hit) { this.applyHit(hit, b.owner, b); this.emit({ t: 'hit', by: b.owner, target: hit, ball: b }); }
      if (hit || b.life <= 0 || b.y < groundH(b.s, b.u) + 0.15 || Math.abs(b.u) > WALL + 1) {
        this.emit({ t: 'ballGone', ball: b, hit: !!hit });
        this.balls.splice(i, 1);
      }
    }
    for (const p of this.pickups) if (p.cd > 0) p.cd -= dt;
  }
}
