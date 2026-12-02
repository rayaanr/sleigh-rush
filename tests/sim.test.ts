import { describe, it, expect } from 'vitest';
import { RaceSim, makeRacer } from '../src/shared/sim.ts';
import { buildCourse } from '../src/shared/course.ts';
import { FINISH_S } from '../src/shared/track.ts';

const NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function runRace(seconds = 140) {
  const sim = new RaceSim();
  sim.racers = NAMES.map((n, k) => makeRacer(k, n, 'LK', 'ai', false));
  sim.reset();
  sim.phase = 'race';
  const counts: Record<string, number> = {};
  for (let t = 0; t < seconds && !sim.racers.every((r) => r.finished); t += 1 / 60) {
    sim.step(1 / 60);
    for (const e of sim.drain()) counts[e.t] = (counts[e.t] || 0) + 1;
  }
  return { sim, counts };
}

describe('course', () => {
  it('is the same on every machine', () => {
    expect(JSON.stringify(buildCourse())).toBe(JSON.stringify(buildCourse()));
    expect(buildCourse().obstacles.length).toBeGreaterThan(30);
  });
});

describe('race sim (8 bots, headless)', () => {
  const { sim, counts } = runRace();
  it('every bot finishes in a sensible time', () => {
    for (const r of sim.racers) {
      expect(r.finished).toBe(true);
      expect(r.finishTime).toBeGreaterThan(50);
      expect(r.finishTime).toBeLessThan(110);
      expect(Number.isFinite(r.s + r.u + r.y)).toBe(true);
    }
  });
  it('has snowball fights, jumps and bumps', () => {
    expect(counts.throw).toBeGreaterThan(5);
    expect(counts.hit).toBeGreaterThan(0);
    expect(counts.land).toBeGreaterThan(8);
    console.log('events', counts, 'times', sim.ranking().map((r) => r.finishTime.toFixed(1)).join(' '), 'finish', FINISH_S);
  });
});
