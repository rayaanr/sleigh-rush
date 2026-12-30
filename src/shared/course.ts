// Obstacle and pickup layout for the track in use. Seeded, so every client and the
// server agree on where each rock, snowman, snowball pile and gift sits. Each race
// gets its own seed, and each lap its own stretch of the layout.
import { clamp, makeRng } from './math.ts';
import { FINISH_S, HALF_W, KICKERS, LAPS, LAP_LEN, START_S, loc } from './track.ts';

export interface Obstacle {
  s: number; u: number; r: number; snowman: boolean; alive: boolean;
  /** rock look: which of the 6 rock shapes, scale per axis, yaw */
  geo: number; sx: number; sy: number; sz: number; yaw: number;
}
export interface Pickup { s: number; u: number; kind: 'ammo' | 'boost'; cd: number }

export const COURSE_SEED = 2026;

export function buildCourse(seed = COURSE_SEED) {
  const rng = makeRng(seed);
  const obstacles: Obstacle[] = [];
  const pickups: Pickup[] = [];
  const rock = (s: number, u: number): Obstacle => {
    const geo = Math.floor(rng.next() * 6);
    const sc = rng.range(1.05, 1.45);
    return { s, u, snowman: false, alive: true, geo, sx: sc * rng.range(0.9, 1.2), sy: sc, sz: sc * rng.range(0.9, 1.2), yaw: rng.next() * 6, r: sc * 1.05 * 0.9 };
  };
  const nearKick = (s: number) => { const l = loc(s); return KICKERS.some((k) => l > k - 25 && l < k + 45); };
  // keep the lap line clear: sleighs arrive there from the bottom of the mountain
  const nearLap = (s: number, pad: number) => { for (let n = 1; n < LAPS; n++) if (Math.abs(s - (START_S + n * LAP_LEN)) < pad) return true; return false; };
  let s = 130 + rng.range(0, 30);
  while (s < FINISH_S - 70) {
    if (nearKick(s) || nearLap(s, 60)) { s += 20; continue; }
    const u = rng.range(-HALF_W + 1.5, HALF_W - 1.5);
    if (rng.next() < 0.4) obstacles.push({ s, u, r: 0.8, snowman: true, alive: true, geo: 0, sx: 1, sy: 1, sz: 1, yaw: 0 });
    else obstacles.push(rock(s, u));
    if (rng.next() < 0.35) {
      const u2 = clamp(u + (rng.next() < 0.5 ? -1 : 1) * rng.range(5, 8), -HALF_W + 1.5, HALF_W - 1.5);
      obstacles.push(rock(s + rng.range(-4, 4), u2));
    }
    s += rng.range(32, 52);
  }
  for (s = 70 + rng.range(0, 50); s < FINISH_S - 40; s += rng.range(55, 85)) if (!nearLap(s, 30)) pickups.push({ s, u: rng.range(-HALF_W + 2, HALF_W - 2), kind: 'ammo', cd: 0 });
  for (s = 150 + rng.range(0, 120); s < FINISH_S - 60; s += rng.range(150, 220)) if (!nearLap(s, 30)) pickups.push({ s, u: rng.range(-HALF_W + 2, HALF_W - 2), kind: 'boost', cd: 0 });
  return { obstacles, pickups };
}
