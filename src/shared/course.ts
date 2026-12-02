// Obstacle and pickup layout. Seeded, so every client and the server agree on
// where each rock, snowman, snowball pile and gift sits.
import { clamp, makeRng } from './math.ts';
import { FINISH_S, HALF_W, KICKERS } from './track.ts';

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
  const nearKick = (s: number) => KICKERS.some((k) => s > k - 25 && s < k + 45);
  let s = 140;
  while (s < FINISH_S - 70) {
    if (nearKick(s)) { s += 20; continue; }
    const u = rng.range(-HALF_W + 1.5, HALF_W - 1.5);
    if (rng.next() < 0.4) obstacles.push({ s, u, r: 0.8, snowman: true, alive: true, geo: 0, sx: 1, sy: 1, sz: 1, yaw: 0 });
    else obstacles.push(rock(s, u));
    if (rng.next() < 0.35) {
      const u2 = clamp(u + (rng.next() < 0.5 ? -1 : 1) * rng.range(5, 8), -HALF_W + 1.5, HALF_W - 1.5);
      obstacles.push(rock(s + rng.range(-4, 4), u2));
    }
    s += rng.range(32, 52);
  }
  for (s = 90; s < FINISH_S - 40; s += rng.range(55, 85)) pickups.push({ s, u: rng.range(-HALF_W + 2, HALF_W - 2), kind: 'ammo', cd: 0 });
  for (s = 200; s < FINISH_S - 60; s += rng.range(150, 220)) pickups.push({ s, u: rng.range(-HALF_W + 2, HALF_W - 2), kind: 'boost', cd: 0 });
  return { obstacles, pickups };
}
