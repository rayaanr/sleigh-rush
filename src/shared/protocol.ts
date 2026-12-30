// Messages between the browser and the game server (JSON over one WebSocket).

export const PROTOCOL = 2;
export const SNAP_HZ = 20;
export const MAX_RACERS = 8;
export const QUICK_LOBBY_SECS = 12;
export const FINISH_GRACE_SECS = 25;   // after the first human finishes, the rest get this long
export const RACE_MAX_SECS = 200;       // floor: long tracks and extra laps get more (see raceLimits)

/** racer state on the wire: [k, s, u, vs, vu, y, vy, psi, steer, air(0/1), wobble, boost] */
export type WireRacer = [number, number, number, number, number, number, number, number, number, number, number, number];

/** what the server is doing right now, shown on the menu */
/** one line of the menu's live feed: someone just finished an online race */
export interface Activity { name: string; flag: string; place: number; pts: number; at: number }
export interface LiveStats { online: number; racing: number; races: number; recent: Activity[] }
export const RESUME_GRACE_SECS = 15;    // how long a race waits for a dropped player to come back
/** g = starting box, sent when the field is smaller than eight */
export interface RacerInfo { k: number; name: string; flag: string; human: boolean; g?: number }
/** what a race is run on: track id, laps, and the seed that places rocks and gifts */
export interface CourseInfo { track: string; laps: number; seed: number }
/** nobody can finish faster than min seconds; a race is called off after max */
export const raceLimits = (length: number) => ({ min: length / 62, max: Math.max(RACE_MAX_SECS, length / 11 + 40) });
export interface WireBall { id: string; s: number; u: number; y: number; vs: number; vu: number; vy: number; life: number }

export type ClientMsg =
  | { t: 'hello'; v: number; name: string }
  | { t: 'quick' }
  | { t: 'create'; code?: string }                // private race; with a code, re-opens (or joins) that lobby
  | { t: 'resume'; race: string; k: number; startAt: number; course: CourseInfo; roster: RacerInfo[]; states: WireRacer[]; fin: [number, number][]; hits: number }
  | { t: 'set'; track?: string; laps?: number; bots?: boolean }   // host of a private race picks the course
  | { t: 'join'; code: string }
  | { t: 'go' }                                    // host starts a private race now
  | { t: 'leave' }
  | { t: 'ping'; c: number }
  | { t: 'st'; r: WireRacer }                      // my sleigh, ~20Hz
  | { t: 'throw'; b: WireBall }
  | { t: 'hit'; id: string; by: number }           // I was hit by ball id thrown by racer `by`
  | { t: 'fin'; time: number };

export type ServerMsg =
  | { t: 'welcome'; country: { code: string; name: string }; stats: LiveStats }
  | { t: 'stats'; stats: LiveStats }
  | { t: 'lobby'; code: string; mode: 'quick' | 'private'; host: boolean; players: RacerInfo[]; startsIn: number | null; track: string; laps: number; bots: boolean }
  | { t: 'start'; race: string; at: number; you: number; racers: RacerInfo[]; course: CourseInfo }   // `at` in server clock ms
  | { t: 'resumed' }                               // you are back in your race after a dropped connection
  | { t: 'back'; k: number }
  | { t: 'snap'; ts: number; r: WireRacer[] }
  | { t: 'throw'; k: number; b: WireBall }
  | { t: 'hit'; target: number; by: number; id: string }
  | { t: 'fin'; k: number; time: number }
  | { t: 'left'; k: number }
  | { t: 'results'; list: { k: number; time: number; est: boolean }[]; awards: Award[] }
  | { t: 'pong'; c: number; s: number }
  | { t: 'error'; msg: string };

/** what a finisher earned, broken down for the results screen */
export interface Award { k: number; pts: number; place: number; hits: number; style: number }

export function cleanName(raw: unknown): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  return s || 'Rider';
}
export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
