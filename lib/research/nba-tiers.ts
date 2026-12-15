/**
 * Which NBA board rows (scripts/research/nba-board.mts) get posted, shared by the tracker and the cards.
 *  - qualifies: positive EV at the best price, the side hit in 6+ of the last 10, and the last-5 average agrees
 *  - published (top plays): assists, and threes overs, that qualify; best EV first, one per player
 *  - paper only (since 2026-12-15): points, rebounds and threes unders. On the Dec 2-5 2026 boards, qualifying
 *    points and rebound rows hit 29/62 (-6.9 units) and the posted top plays 5/15; qualifying assists hit 11/14
 *    and threes overs 1/1. Most rows are from one night (Dec 2), so the paper card ({date}-nba-paper) has to
 *    show points and rebounds winning before they come back, and assists have to keep winning to stay.
 */

export type NbaRow = {
  game: string;
  team: string;
  name: string;
  stat: string;
  line: number;
  side: 'over' | 'under';
  price: number;
  book: string;
  ev: number;
  blend: number;
  l10: string;
  l5avg: number;
  [k: string]: unknown;
};

export const NBA_MAX = 6;
const hitShare = (s: string) => { const [a, b] = s.split('/').map(Number); return b ? a / b : 0; };
export const nbaQualifies = (r: NbaRow) =>
  r.price != null && r.ev > 0 && hitShare(r.l10) >= 0.6 && (r.side === 'over' ? r.l5avg > r.line : r.l5avg < r.line);
export const nbaPublishable = (r: NbaRow) => r.stat === 'ast' || (r.stat === 'fg3m' && r.side === 'over');

export function nbaTiers<R extends NbaRow>(rows: R[]) {
  const q = rows.filter(nbaQualifies).sort((a, b) => b.ev - a.ev);
  const one = (xs: R[]) => { const seen = new Set<string>(); return xs.filter((r) => !seen.has(r.name) && seen.add(r.name)).slice(0, NBA_MAX); };
  return { top: one(q.filter(nbaPublishable)), paper: one(q.filter((r) => !nbaPublishable(r))) };
}
