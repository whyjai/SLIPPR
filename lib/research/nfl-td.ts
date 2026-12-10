/**
 * Anytime-touchdown chance for an NFL skill player (rushing + receiving TDs; passing TDs don't count).
 *
 *   P(TD) = 1 - exp(-rate × (team implied points / 22.5)^k)
 *
 * rate is TDs per game: this season's games, the last 4 counted twice, last season at a lower weight,
 * shrunk toward the position's average. Parameters were fit on 2021-23 by log loss and tested on 2024-25
 * (scripts/research/backtest-nfl-td.mts): said 44% → hit 43.5%, said 55% → hit 56.7%. Only about 3% of
 * player-games reach 50%+. The model knows nothing about goal-line roles, so a large gap to the books
 * usually means the books know something it doesn't.
 */

export const TD_PARAMS = { shrinkGames: 8, prevWeight: 0.75, impliedExp: 0.5, recentWeight: 1, recentGames: 4 };
export const LEAGUE_IMPLIED = 22.5;
export const TD_POSITIONS = ['RB', 'WR', 'TE', 'QB'] as const;

/**
 * @param games   rushing + receiving TDs in each game this season, oldest first
 * @param prev    the same for last season
 * @param posMean the position's average TDs per game
 * @param implied the team's implied points (total / 2 ± spread / 2)
 */
export function tdChance(games: number[], prev: number[], posMean: number, implied: number, p = TD_PARAMS): number {
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
  const recent = games.slice(-Math.min(p.recentGames, games.length));
  const tds = sum(games) + p.recentWeight * sum(recent) + p.prevWeight * sum(prev) + p.shrinkGames * posMean;
  const n = games.length + p.recentWeight * recent.length + p.prevWeight * prev.length + p.shrinkGames;
  return 1 - Math.exp(-(tds / n) * (Math.max(10, implied) / LEAGUE_IMPLIED) ** p.impliedExp);
}
