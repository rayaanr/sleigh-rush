// Country leaderboard: points from online races, summed per country.
// Lives in memory on the one server instance and is saved to Netlify Blobs
// a few seconds after each change, so it survives restarts and deploys.
import { getStore } from '@netlify/blobs';

export interface CountryRow { code: string; name: string; points: number; races: number; wins: number }

export const PLACE_POINTS = [100, 80, 65, 50, 40, 30, 20, 10];
export const HIT_MAX = 25;
/** place points, plus 5 per snowball hit (capped), plus style (already capped by the race rules) */
export const pointsFor = (place: number, hits: number, style = 0) => (PLACE_POINTS[place - 1] ?? 0) + Math.min(HIT_MAX, hits * 5) + Math.max(0, Math.min(20, Math.floor(style)));

/** previews and branch deploys get their own board, so test races never touch the real one */
// v2: the first board was retired because a test race on a preview deploy had written to it
export const boardKey = (context?: string) => 'countries-2026-v2' + (context && context !== 'production' ? '-' + context.replace(/[^a-z0-9-]/gi, '') : '');

interface Backend { load(): Promise<CountryRow[] | null>; save(rows: CountryRow[]): Promise<void>; kind: string }

function blobsBackend(key: string): Backend | null {
  try {
    const store = getStore({ name: 'leaderboard', consistency: 'strong' });
    return {
      kind: 'blobs',
      load: async () => ((await store.get(key, { type: 'json' })) as CountryRow[] | null),
      save: async (rows) => { await store.setJSON(key, rows); },
    };
  } catch {
    return null;   // not running on Netlify (local dev): keep it in memory
  }
}
const memoryBackend = (): Backend => ({ kind: 'memory', load: async () => null, save: async () => {} });

export class Board {
  key = boardKey();
  private rows = new Map<string, CountryRow>();
  private backend: Backend = memoryBackend();
  private opened = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  ready: Promise<void> = Promise.resolve();

  /**
   * Pass 'lazy' on Netlify: which deploy we are (production or a preview) is only known once a
   * request arrives, so the store is opened then, with open().
   */
  constructor(backend?: Backend | 'lazy') {
    if (backend === 'lazy') return;
    this.opened = true;
    this.backend = backend ?? blobsBackend(this.key) ?? memoryBackend();
    this.load();
  }
  open(context: string) {
    if (this.opened) return;
    this.opened = true;
    this.key = boardKey(context);
    this.backend = blobsBackend(this.key) ?? memoryBackend();
    this.load();
  }
  private load() {
    this.ready = this.backend.load()
      .then((rows) => { for (const r of rows ?? []) if (r && typeof r.code === 'string' && !this.rows.has(r.code)) this.rows.set(r.code, { ...r }); })
      .catch((e) => { console.error('leaderboard load failed, starting empty', e); });
  }

  get kind() { return this.backend.kind; }

  add(code: string, name: string, points: number, win: boolean) {
    if (!/^[A-Z]{2}$/.test(code) || points <= 0) return;
    const r = this.rows.get(code) ?? { code, name: name || code, points: 0, races: 0, wins: 0 };
    r.points += points; r.races++; if (win) r.wins++;
    if (name) r.name = name;
    this.rows.set(code, r);
    this.scheduleSave();
  }

  top(n = 20) {
    return [...this.rows.values()].sort((a, b) => b.points - a.points || b.wins - a.wins).slice(0, n);
  }
  rankOf(code: string) {
    const i = this.top(Infinity).findIndex((r) => r.code === code);
    return i < 0 ? null : i + 1;
  }

  /** write now (used on shutdown) */
  async flush() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    try { await this.backend.save(this.top(Infinity)); } catch (e) { console.error('leaderboard save failed', e); }
  }
  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, 3000);
  }
}
