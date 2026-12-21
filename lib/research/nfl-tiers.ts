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
 *  - price rule (since 2026-12-20): the best price must have positive EV at Pinnacle's no-vig chance alone, with
 *    no help from our model (beatsMarket). Board rows on Dec 13 and 20 2026 that met the other rules (checks aside)
 *    were worth +1.4% at Pinnacle's close when they met it (n=23) and -3.2% when they didn't (n=43). On the three
 *    boards with Pinnacle prices, moving the market chance toward our model made predictions worse, not better (536 rows,
 *    Brier 0.2435 at weight 0 vs 0.2470 at 0.3). Results are too few to judge by yet (10/20 with, 23/41 without).
 *    Plays that fail only this rule are tracked unpublished on {date}-nfl-model-paper.
 *  - paper only (since 2026-12-15): rushing props (rush yds, carries). Tracked on {date}-nfl-rush-paper. The case is
 *    thin: rows through Week 14 that met the rules above, checks aside, hit 16/30 (+0.3u) vs 80/118 (+29.0u) for
 *    other props, and 6/12 (-0.7u) with the checks. (The 63/133 and 188/272 first quoted for this wrongly
 *    counted flagged and other excluded rows.)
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

/** The posted price is good at Pinnacle's no-vig chance alone, before our model moves it (see above). */
export function beatsMarket(r: BoardRow) {
  if (r.marketSrc !== 'pinnacle' || typeof r.market !== 'number' || !r.best) return false;
  const p = r.best.price;
  return r.market * (p > 0 ? 1 + p / 100 : 1 + 100 / -p) > 1;
}

export function nflTiers<R extends BoardRow>(rows: R[], now = Date.now()) {
  const qualifies = [...rows]
    .filter((r) => !r.flagged && r.best && r.best.ev > 0 && r.fails === 0 && r.passes >= 4 && Date.parse(r.kickoff) > now && (r.why?.games ?? 0) >= 3 && !overconfident(r) && clearsLine(r))
    .sort((a, b) => b.best!.ev - a.best!.ev);
  const onePerPlayer = (xs: R[]) => { const seen = new Set<string>(); return xs.filter((r) => !seen.has(r.player) && seen.add(r.player)).slice(0, CONFIRMED_MAX); };
  const confirmed = onePerPlayer(qualifies.filter((r) => !paperOnly(r) && beatsMarket(r)));
  const modelPaper = onePerPlayer(qualifies.filter((r) => !paperOnly(r) && !beatsMarket(r)));
  const paper = onePerPlayer(qualifies.filter(paperOnly));
  const games = new Set<string>();
  const best = confirmed.filter((r) => !games.has(r.game) && games.add(r.game)).slice(0, BEST_BETS);
  return { confirmed, best, paper, modelPaper };
}
