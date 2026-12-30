// How lively are races? Runs headless 8-bot races and reports times, spread and overtakes.
// npx tsx scripts/race-stats.ts [races] [track] [laps]
import { RaceSim, makeRacer } from '../src/shared/sim.ts';

const N = Number(process.argv[2] || 8), track = process.argv[3], laps = Number(process.argv[4] || 1);
const rows: number[][] = [];
for (let n = 0; n < N; n++) {
  const sim = new RaceSim({ track, laps, seed: n + 1 });
  sim.racers = 'ABCDEFGH'.split('').map((c, k) => makeRacer(k, c, 'LK', 'ai', false));
  sim.reset(); sim.phase = 'race';
  let lead = -1, leadChanges = 0, passes = 0, order = '', drafting = 0, steps = 0, boosts = 0;
  for (let t = 0; t < 900 && !sim.racers.every((r) => r.finished); t += 1 / 60) {
    sim.step(1 / 60);
    for (const e of sim.drain()) if (e.t === 'land' && (e as any).boost > 0) boosts++;
    if (++steps % 30) continue;
    const rk = sim.ranking().filter((r) => !r.finished);
    if (rk.length && rk[0].k !== lead && sim.time > 5) { if (lead >= 0) leadChanges++; lead = rk[0].k; }
    const o = sim.ranking().map((r) => r.k).join('');
    if (order && sim.time > 5) for (let i = 0; i < 8; i++) if (o[i] !== order[i]) passes += 0.5;
    order = o;
    drafting += sim.racers.filter((r) => ((r as any).draft || 0) > 0.4).length / 8;
  }
  const times = sim.ranking().map((r) => r.finishTime);
  rows.push([times[0], times[7] - times[0], times[1] - times[0], leadChanges, passes, (drafting / (steps / 30)) * 100, boosts]);
}
const avg = (i: number) => (rows.reduce((a, r) => a + r[i], 0) / rows.length).toFixed(1);
console.log(`races ${N} | winner ${avg(0)}s | first-to-last ${avg(1)}s | win margin ${avg(2)}s | lead changes ${avg(3)} | position swaps ${avg(4)} | time drafting ${avg(5)}% | jump boosts ${avg(6)}`);
