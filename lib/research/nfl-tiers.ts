/**
 * Which NFL board rows (scripts/research/nfl-board.mts) make the cheat sheet, shared by the
 * graphic and the tracked cards so both always agree.
 *  - confirmed: positive EV at the best price, no failed check, 4+ passed, model not far from the
 *    market, game not started, 3+ games this season (no debuts), one prop per player
 *  - best bets: the 3 confirmed plays with the highest EV, one per game (outcomes in the same game move together)
 *  - never: props where the model is overconfident. Held-out 2024-25 backtest (picks at 58-72% our side):
 *    QB rush yds over hit 52.9% vs 62.5% said, QB rush yds under with a projection under 13 hit 49.4% vs 64.8%,
 *    QB pass TD under 57.1% vs 62.1%, QB pass yds under 61.3% vs 66.0%, TE rec yds under 62.3% vs 65.0%.
 *    Every other position/stat/side was within 2.5 points.
 *  - never: props whose projection doesn't clear the line by 5%+ in the pick's direction. On every graded
 *    board row through Week 13 2026 (1035 rows), thin or wrong-side projections hit 48% of the time (178/370)
 *    vs 61% (405/665) for the rest; among positive-EV rows 41% (11/27) vs 64%. Those picks lean on the shape of
 *    the outcome spread alone, which the books price too (e.g. Josh Allen under 25.5 rush yds on a 25 projection).
 *  - never: QB pass attempts. The projection is the QB's own average only, and nothing else tested predicts
 *    attempts: pregame spread and total moved held-out 2024-25 RMSE 8.54 → 8.53. Board rows through Week 13
 *    2026 hit 21/53 (40%), 5/15 with positive EV, and the model's biggest disagreements with the line 3/10.
 *  - paper only (since 2026-12-15): rushing props (rush yds, carries). Through Week 14 2026, the rows that
 *    met every rule above hit 63/133 (47%, -13.2 units at the best price) vs 188/272 (69%, +74.5u) for all
 *    other props, and lost in 5 of the 6 weeks that had any. They're tracked unpublished on a paper card
 *    ({date}-nfl-rush-paper) until it shows they win; this was found on the same boards, so it needs that check.
 */

export type BoardRow = {
  game: string;
  kickoff: string;
  player: string;
  flagged: boolean;
  fails: number;
  passes: number;
  best: { book: string; price: number; ev: number } | null;
  why?: { games: number };
  [k: string]: unknown;
};

export const CONFIRMED_MAX = 10;

/** Props the model is overconfident on (see above): kept on the board, never on the sheet. */
export function overconfident(r: BoardRow) {
  if (r.stat === 'passAtt') return true;
  const k = `${r.pos}|${r.stat}|${r.side}`;
  if (k === 'QB|rushYds|over' || k === 'QB|passTd|under' || k === 'QB|passYds|under' || k === 'TE|recYds|under') return true;
  return k === 'QB|rushYds|under' && typeof r.proj === 'number' && r.proj < 13;
}
/** The projection clears the line by at least 5% in the direction of the pick. */
export const MIN_MARGIN = 0.05;
export function clearsLine(r: BoardRow) {
  if (typeof r.proj !== 'number' || typeof r.line !== 'number') return true;
  const m = r.side === 'under' ? r.line - r.proj : r.proj - r.line;
  return m >= MIN_MARGIN * Math.max(r.line, 1);
}
export const BEST_BETS = 3;
/** Rushing props: off the sheet, tracked on the paper card (see above). */
export const paperOnly = (r: BoardRow) => r.stat === 'rushYds' || r.stat === 'carries';

export function nflTiers<R extends BoardRow>(rows: R[], now = Date.now()) {
  const qualifies = [...rows]
    .filter((r) => !r.flagged && r.best && r.best.ev > 0 && r.fails === 0 && r.passes >= 4 && Date.parse(r.kickoff) > now && (r.why?.games ?? 0) >= 3 && !overconfident(r) && clearsLine(r))
    .sort((a, b) => b.best!.ev - a.best!.ev);
  const onePerPlayer = (xs: R[]) => { const seen = new Set<string>(); return xs.filter((r) => !seen.has(r.player) && seen.add(r.player)).slice(0, CONFIRMED_MAX); };
  const confirmed = onePerPlayer(qualifies.filter((r) => !paperOnly(r)));
  const paper = onePerPlayer(qualifies.filter(paperOnly));
  const games = new Set<string>();
  const best = confirmed.filter((r) => !games.has(r.game) && games.add(r.game)).slice(0, BEST_BETS);
  return { confirmed, best, paper };
}
