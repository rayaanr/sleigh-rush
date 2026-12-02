// Compact network form of racers and snowballs.
import type { Racer } from './sim.ts';
import type { WireRacer, WireBall } from './protocol.ts';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
export function wireRacer(r: Racer): WireRacer {
  return [r.k, r3(r.s), r3(r.u), r3(r.vs), r3(r.vu), r3(r.y), r3(r.vy), r3(r.psi), r3(r.steer), r.air ? 1 : 0, r3(r.wobble), r3(r.boost)];
}
export function wireBall(b: { id: string; s: number; u: number; y: number; vs: number; vu: number; vy: number; life: number }): WireBall {
  return { id: b.id, s: r3(b.s), u: r3(b.u), y: r3(b.y), vs: r3(b.vs), vu: r3(b.vu), vy: r3(b.vy), life: r3(b.life) };
}
