export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Park–Miller seeded RNG. Same seed, same sequence, in the browser and on the server. */
export function makeRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  const next = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  return { next, range: (a: number, b: number) => a + next() * (b - a) };
}
export type Rng = ReturnType<typeof makeRng>;
