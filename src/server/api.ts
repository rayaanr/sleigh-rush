import type { Hub } from './hub.ts';

/** top countries, plus where the caller's own country stands */
export function leaderboard(hub: Hub, code: string) {
  const rows = hub.board.top(20);
  const rank = code ? hub.board.rankOf(code) : null;
  const mine = rank ? hub.board.top(rank)[rank - 1] : null;
  return { rows, you: code ? { code, rank, row: mine } : null };
}
