import { describe, it, expect } from 'vitest';
import { RaceSim, makeRacer } from '../src/shared/sim.ts';
import { buildCourse } from '../src/shared/course.ts';
import { FINISH_S, groundH } from '../src/shared/track.ts';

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

describe('slipstream and jump boost', () => {
  // two sleighs coasting down the same stretch: one tucked in behind a leader, one out in clean air
  function chase(lane: number) {
    const sim = new RaceSim();
    sim.racers = [makeRacer(0, 'lead', 'LK', 'input', true), makeRacer(1, 'chaser', 'LK', 'input', true)];
    sim.reset(); sim.phase = 'race';
    const [lead, chaser] = sim.racers;
    Object.assign(lead, { s: 220, u: 0, vs: 34, v: 34, y: groundH(220, 0) });
    Object.assign(chaser, { s: 208, u: lane, vs: 34, v: 34, y: groundH(208, lane) });
    let peak = 0;
    for (let i = 0; i < 60 * 3; i++) { sim.step(1 / 60); lead.u = 0; chaser.u = lane; lead.vu = chaser.vu = 0; peak = Math.max(peak, chaser.draft); }
    return { gained: (chaser.s - 208) - (lead.s - 220), peak };
  }
  it('a sleigh tucked in behind another closes the gap; one in clean air does not', () => {
    const tucked = chase(0), wide = chase(6);
    expect(wide.peak).toBe(0);
    expect(tucked.peak).toBeGreaterThan(0.5);
    expect(tucked.gained - wide.gained).toBeGreaterThan(4);     // metres gained in 3 seconds
    console.log('draft: gained', tucked.gained.toFixed(1), 'm vs', wide.gained.toFixed(1), 'm in clean air');
  });
  it('clean landings give a boost that grows with air time', () => {
    const sim = new RaceSim();
    sim.racers = 'ABCDEFGH'.split('').map((c, k) => makeRacer(k, c, 'LK', 'ai', false));
    sim.reset(); sim.phase = 'race';
    const lands: { airT: number; boost: number }[] = [];
    for (let t = 0; t < 40; t += 1 / 60) { sim.step(1 / 60); for (const e of sim.drain()) if (e.t === 'land') lands.push(e); }
    const boosted = lands.filter((l) => l.boost > 0);
    expect(boosted.length).toBeGreaterThan(3);
    for (const l of lands) { expect(l.boost).toBeLessThanOrEqual(1.1); if (l.airT < 0.45) expect(l.boost).toBe(0); }
    const long = boosted.filter((l) => l.airT > 0.9), short = boosted.filter((l) => l.airT < 0.7);
    if (long.length && short.length) expect(Math.min(...long.map((l) => l.boost))).toBeGreaterThan(Math.max(...short.map((l) => l.boost)));
  });
});
