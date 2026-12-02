// The mountain course: centreline, banking, ground height and kickers.
// Pure geometry (three.js math only), shared by the browser and the game server.
import { Vector3, CatmullRomCurve3 } from 'three';
import { clamp, lerp } from './math.ts';

export const UP = new Vector3(0, 1, 0);
export const G = 9.8;
export const HALF_W = 10.5;   // groomed lane half-width
export const WALL = 12.7;     // fence line
export const STEP = 2.5;

const pts: Vector3[] = [];
const NPTS = 38;
for (let i = 0; i < NPTS; i++) {
  const z = -i * 62;
  const x = Math.sin(i * 0.78) * 52 + Math.sin(i * 0.29 + 1) * 80;
  const y = -i * 13 - Math.sin(i * 0.35) * 14;
  pts.push(new Vector3(x, y, z));
}
const curve = new CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
const L = curve.getLength();
export const NS = Math.floor(L / STEP);
export const P: Vector3[] = [], T: Vector3[] = [], R: Vector3[] = [], UPV: Vector3[] = [];
for (let i = 0; i <= NS; i++) {
  const tt = Math.min(1, (i * STEP) / L);
  const p = curve.getPointAt(tt);
  const t = curve.getTangentAt(tt).normalize();
  const r = new Vector3().crossVectors(t, UP).normalize();
  const u = new Vector3().crossVectors(t.clone().negate(), r).normalize();
  P.push(p); T.push(t); R.push(r); UPV.push(u);
}
/** Signed curvature (positive = turning right), smoothed. */
export const CURV = new Float32Array(NS + 1);
{
  const raw = new Float32Array(NS + 1);
  for (let i = 1; i < NS; i++) raw[i] = new Vector3().subVectors(T[i + 1], T[i - 1]).dot(R[i]) / (2 * STEP);
  for (let i = 0; i <= NS; i++) {
    let s = 0, n = 0;
    for (let k = -6; k <= 6; k++) { const j = i + k; if (j >= 0 && j <= NS) { s += raw[j]; n++; } }
    CURV[i] = s / n;
  }
}
export const bankAt = (i: number) => clamp(CURV[clamp(Math.round(i), 0, NS)] * 20, -0.27, 0.27);
export const START_S = 30;
export const FINISH_S = (NS - 100) * STEP;
export const RUNOUT_END = (NS - 8) * STEP;   // where finished sleighs come to rest

export interface Frame { p: Vector3; t: Vector3; r: Vector3; u: Vector3; i: number }
export const mkF = (): Frame => ({ p: new Vector3(), t: new Vector3(), r: new Vector3(), u: new Vector3(), i: 0 });
export function frame(s: number, out: Frame): Frame {
  const f = clamp(s / STEP, 0, NS - 1.0001);
  const i = Math.floor(f), a = f - i;
  out.p.lerpVectors(P[i], P[i + 1], a);
  out.t.lerpVectors(T[i], T[i + 1], a).normalize();
  out.r.lerpVectors(R[i], R[i + 1], a).normalize();
  out.u.lerpVectors(UPV[i], UPV[i + 1], a).normalize();
  out.i = f;
  return out;
}

// cross-section: offsets and base heights
export const OFF = [-62, -36, -20, -14, -12.5, -11.5, -6, 0, 6, 11.5, 12.5, 14, 20, 36, 62];
export const BASEH = [30, 11, 3.2, 1.0, 0.45, 0.12, 0, 0, 0, 0.12, 0.45, 1.0, 3.2, 11, 30];
export function noiseAt(i: number, k: number) {
  const o = Math.abs(OFF[k]);
  if (o < 19) return 0;
  const amp = o > 50 ? 9 : 3.5;
  return (Math.sin(i * 0.19 + k * 1.7) + Math.sin(i * 0.067 + k * 2.9) * 0.8 + Math.sin(i * 0.53 + k) * 0.25) * amp;
}
export const KICKERS: number[] = [];
for (let s = 380; s < FINISH_S - 150; s += 470 + (KICKERS.length % 2) * 80) KICKERS.push(s);
export function kickerH(s: number, u: number) {
  const w = Math.abs(u) < 12 ? 1 : Math.abs(u) < 14.5 ? (14.5 - Math.abs(u)) / 2.5 : 0;
  if (!w) return 0;
  for (const k of KICKERS) {
    const x = s - k;
    if (x < 0 || x > 15) continue;
    if (x <= 12.5) return w * Math.pow(x / 12.5, 1.7);
    return w * (1 - (x - 12.5) / 2.5);
  }
  return 0;
}
export function bankH(i: number, u: number) {
  const ii = clamp(Math.round(i), 0, NS);
  const kick = kickerH(ii * STEP, u);
  const tilt = Math.abs(u) < 14 ? -u * bankAt(ii) : -Math.sign(u) * 14 * bankAt(ii);
  for (let k = 0; k < OFF.length - 1; k++) {
    if (u <= OFF[k + 1]) {
      const a = clamp((u - OFF[k]) / (OFF[k + 1] - OFF[k]), 0, 1);
      return lerp(BASEH[k] + noiseAt(ii, k), BASEH[k + 1] + noiseAt(ii, k + 1), a) + tilt + kick;
    }
  }
  return BASEH[BASEH.length - 1];
}
export function groundH(s: number, u: number) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(P[i].y + bankH(i, u), P[i + 1].y + bankH(i + 1, u), a);
}
export function curvAt(s: number) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(CURV[i], CURV[i + 1], a);
}
