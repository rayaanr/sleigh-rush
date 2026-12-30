// The mountain courses: centreline, banking, ground height and kickers.
// Pure geometry (three.js math only), shared by the browser and the game server.
//
// One track is "current" at a time (useTrack). Course positions `s` are unrolled
// across laps: a 3-lap race simply runs three track lengths, and frame() folds
// `s` back onto the one physical mountain. Heights are unrolled the same way,
// so the physics never sees the jump from the lap line back to the top.
import { Vector3, CatmullRomCurve3 } from 'three';
import { clamp, lerp } from './math.ts';

export const UP = new Vector3(0, 1, 0);
export const G = 9.8;
export const HALF_W = 10.5;   // groomed lane half-width
export const WALL = 12.7;     // fence line
export const STEP = 2.5;
export const START_S = 30;
export const MAX_LAPS = 3;

export interface TrackDef {
  id: string; name: string; blurb: string;
  npts: number; dz: number;            // control points and their spacing down the valley
  wave: [number, number, number][];    // sideways swing: [amplitude, frequency, phase] summed
  drop: number; roll: [number, number]; // fall per point, and [amplitude, frequency] of the rollers
  kick: [number, number, number];      // jumps: first one, gap, extra gap on every other
}
export const TRACKS: TrackDef[] = [
  { id: 'reindeer', name: 'Reindeer Mountain', blurb: 'The classic: fast and flowing', npts: 38, dz: 62, wave: [[52, 0.78, 0], [80, 0.29, 1]], drop: 13, roll: [14, 0.35], kick: [380, 470, 80] },
  { id: 'pinecone', name: 'Pinecone Sprint', blurb: 'Short, twisty and over in a flash', npts: 21, dz: 58, wave: [[44, 1.02, 0.6], [36, 0.41, 2]], drop: 12, roll: [9, 0.5], kick: [300, 330, 40] },
  { id: 'switchback', name: 'Switchback Pass', blurb: 'Tight bends: brake or hit the fence', npts: 31, dz: 52, wave: [[60, 0.85, 0], [30, 0.31, 1.4]], drop: 10.5, roll: [8, 0.42], kick: [460, 520, 60] },
  { id: 'glacier', name: 'Glacier Run', blurb: 'Long, steep and very quick', npts: 56, dz: 64, wave: [[92, 0.5, 0.4], [130, 0.17, 0.5]], drop: 15, roll: [18, 0.3], kick: [420, 430, 110] },
];
export const DEFAULT_TRACK = TRACKS[0].id;
export const isTrack = (id: unknown): id is string => typeof id === 'string' && TRACKS.some((t) => t.id === id);

interface Built {
  def: TrackDef;
  P: Vector3[]; T: Vector3[]; R: Vector3[]; UPV: Vector3[];
  CURV: Float32Array; NS: number;
  LAP_END: number; RUN_L: number; KICKERS: number[]; DROP: number;
}
const built = new Map<string, Built>();
function build(def: TrackDef): Built {
  const pts: Vector3[] = [];
  for (let i = 0; i < def.npts; i++) {
    let x = 0;
    for (const [a, f, ph] of def.wave) x += Math.sin(i * f + ph) * a;
    pts.push(new Vector3(x, -i * def.drop - Math.sin(i * def.roll[1]) * def.roll[0], -i * def.dz));
  }
  const curve = new CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
  const L = curve.getLength();
  const NS = Math.floor(L / STEP);
  const P: Vector3[] = [], T: Vector3[] = [], R: Vector3[] = [], UPV: Vector3[] = [];
  for (let i = 0; i <= NS; i++) {
    const tt = Math.min(1, (i * STEP) / L);
    const p = curve.getPointAt(tt);
    const t = curve.getTangentAt(tt).normalize();
    const r = new Vector3().crossVectors(t, UP).normalize();
    const u = new Vector3().crossVectors(t.clone().negate(), r).normalize();
    P.push(p); T.push(t); R.push(r); UPV.push(u);
  }
  const LAP_END = (NS - 100) * STEP, RUN_L = (NS - 8) * STEP;
  // signed curvature (positive = turning right), smoothed
  const CURV = new Float32Array(NS + 1), raw = new Float32Array(NS + 1);
  for (let i = 1; i < NS; i++) raw[i] = new Vector3().subVectors(T[i + 1], T[i - 1]).dot(R[i]) / (2 * STEP);
  for (let i = 0; i <= NS; i++) {
    let s = 0, n = 0;
    for (let k = -6; k <= 6; k++) { const j = i + k; if (j >= 0 && j <= NS) { s += raw[j]; n++; } }
    // flat and unbanked at the start line and the lap line, so the two ends join up
    const d = Math.min(Math.abs(i * STEP - START_S), Math.abs(i * STEP - LAP_END)), w = clamp(d / 45, 0, 1);
    CURV[i] = (s / n) * w * w * (3 - 2 * w);
  }
  const KICKERS: number[] = [];
  for (let s = def.kick[0]; s < LAP_END - 150; s += def.kick[1] + (KICKERS.length % 2) * def.kick[2]) KICKERS.push(s);
  const b: Built = { def, P, T, R, UPV, CURV, NS, LAP_END, RUN_L, KICKERS, DROP: 0 };
  return b;
}
function get(id: string): Built {
  let b = built.get(id);
  if (!b) { b = build(TRACKS.find((t) => t.id === id) ?? TRACKS[0]); built.set(id, b); }
  return b;
}

// ---- the current track (live bindings: importers always see the track in use)
export let TRACK_ID = '';
export let P: Vector3[] = [], T: Vector3[] = [], R: Vector3[] = [], UPV: Vector3[] = [];
export let CURV: Float32Array = new Float32Array(0);
export let NS = 0;
export let KICKERS: number[] = [];
/** where a lap ends and where finished sleighs come to rest, on the physical track */
export let LAP_END = 0, RUN_L = 0;
export let LAPS = 1, LAP_LEN = 0, DROP = 0;
/** finish line and end of the run-out, in unrolled race distance */
export let FINISH_S = 0, RUNOUT_END = 0;

export function useTrack(id: string = DEFAULT_TRACK, laps = 1) {
  laps = clamp(Math.round(laps) || 1, 1, MAX_LAPS);
  if (id === TRACK_ID && laps === LAPS) return;
  const b = get(id);
  TRACK_ID = b.def.id;
  ({ P, T, R, UPV, CURV, NS, KICKERS, LAP_END, RUN_L } = b);
  LAPS = laps; LAP_LEN = LAP_END - START_S;
  if (!b.DROP) b.DROP = groundHL(START_S, 0) - groundHL(LAP_END, 0);
  DROP = b.DROP;
  FINISH_S = START_S + LAPS * LAP_LEN;
  RUNOUT_END = RUN_L + (LAPS - 1) * LAP_LEN;
}

/** which lap (0-based) a race distance is on */
export const lapOf = (s: number) => clamp(Math.floor((s - START_S) / LAP_LEN), 0, LAPS - 1);
/** race distance -> position on the physical track */
export const loc = (s: number) => s - lapOf(s) * LAP_LEN;
/** add to a simulated height to get the height in the world */
export const yOff = (s: number) => lapOf(s) * DROP;

export const bankAt = (i: number) => clamp(CURV[clamp(Math.round(i), 0, NS)] * 20, -0.27, 0.27);

export interface Frame { p: Vector3; t: Vector3; r: Vector3; u: Vector3; i: number }
export const mkF = (): Frame => ({ p: new Vector3(), t: new Vector3(), r: new Vector3(), u: new Vector3(), i: 0 });
/** frame at a position on the physical track */
export function frameL(s: number, out: Frame): Frame {
  const f = clamp(s / STEP, 0, NS - 1.0001);
  const i = Math.floor(f), a = f - i;
  out.p.lerpVectors(P[i], P[i + 1], a);
  out.t.lerpVectors(T[i], T[i + 1], a).normalize();
  out.r.lerpVectors(R[i], R[i + 1], a).normalize();
  out.u.lerpVectors(UPV[i], UPV[i + 1], a).normalize();
  out.i = f;
  return out;
}
/** frame at a race distance (any lap) */
export const frame = (s: number, out: Frame) => frameL(loc(s), out);

// cross-section: offsets and base heights
export const OFF = [-62, -36, -20, -14, -12.5, -11.5, -6, 0, 6, 11.5, 12.5, 14, 20, 36, 62];
export const BASEH = [30, 11, 3.2, 1.0, 0.45, 0.12, 0, 0, 0, 0.12, 0.45, 1.0, 3.2, 11, 30];
export function noiseAt(i: number, k: number) {
  const o = Math.abs(OFF[k]);
  if (o < 19) return 0;
  const amp = o > 50 ? 9 : 3.5;
  return (Math.sin(i * 0.19 + k * 1.7) + Math.sin(i * 0.067 + k * 2.9) * 0.8 + Math.sin(i * 0.53 + k) * 0.25) * amp;
}
/** s on the physical track */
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
/** ground height in the world, at a position on the physical track */
export function groundHL(s: number, u: number) {
  const f = clamp(s / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(P[i].y + bankH(i, u), P[i + 1].y + bankH(i + 1, u), a);
}
/** ground height the physics sees: keeps falling lap after lap */
export const groundH = (s: number, u: number) => groundHL(loc(s), u) - yOff(s);
export function curvAt(s: number) {
  const f = clamp(loc(s) / STEP, 0, NS - 1.0001), i = Math.floor(f), a = f - i;
  return lerp(CURV[i], CURV[i + 1], a);
}

/** what the menus show for each track */
export const TRACK_LIST = TRACKS.map((d) => ({ id: d.id, name: d.name, blurb: d.blurb, length: Math.round((get(d.id).LAP_END - START_S) / 10) * 10 }));

useTrack(DEFAULT_TRACK, 1);
