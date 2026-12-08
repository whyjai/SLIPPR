/**
 * Pinnacle's NFL player props (free feed, lib/prop-edges.ts), keyed by player and stat: the sharp
 * reference for the NFL board's market chance and for closing-line value.
 */
import { fetchPinnaclePlayerProps, type PinnaclePlayerProp } from '../prop-edges';
import type { PropStat } from './nfl-props';
import { nameKey } from './nflverse';

/** Books we price-shop on The Odds API: up to 10 bookmakers bill as one region. Pinnacle isn't on it (its free feed is used). */
export const NFL_BOOKS = ['draftkings', 'fanduel', 'fliff', 'betmgm', 'williamhill_us', 'espnbet', 'betrivers', 'fanatics', 'hardrockbet', 'ballybet'];
export const BOOK_NAME: Record<string, string> = { draftkings: 'DraftKings', fanduel: 'FanDuel', fliff: 'Fliff', betmgm: 'BetMGM', williamhill_us: 'Caesars', espnbet: 'ESPN Bet', betrivers: 'BetRivers', fanatics: 'Fanatics', hardrockbet: 'Hard Rock', ballybet: 'Bally Bet' };

export const PIN_MARKET: Record<string, PropStat> = {
  Receptions: 'receptions', 'Receiving Yards': 'recYds', 'Rushing Yards': 'rushYds', 'Rush Attempts': 'carries',
  'Passing Yards': 'passYds', 'Pass Attempts': 'passAtt', 'Touchdown Passes': 'passTd', Targets: 'targets',
};

/** Every upcoming NFL player prop Pinnacle has posted (any day, not just today's slate). */
export async function pinnacleNfl(): Promise<PinnaclePlayerProp[]> {
  return (await fetchPinnaclePlayerProps({ allUpcoming: true })).filter((x) => x.sport === 'NFL');
}

/** player|stat → Pinnacle's prop (its main line, no-vig chance over). */
export function pinnacleIndex(props: PinnaclePlayerProp[]) {
  const m = new Map<string, PinnaclePlayerProp>();
  for (const p of props) {
    const stat = PIN_MARKET[p.market];
    if (stat) m.set(`${nameKey(p.player)}|${stat}`, p);
  }
  return m;
}

/**
 * Pinnacle's no-vig chance over at `line`. If Pinnacle hangs a different line, its chance is moved along
 * the model's outcome curve (chanceOver) by the difference between the two lines, as the board already does
 * for Fliff's alternate lines; lines more than `maxGap` apart are too far to trust and return null.
 */
export function pinnacleOverAt(p: PinnaclePlayerProp | undefined, line: number, chanceOver: (line: number) => number | null, maxGap: number) {
  if (!p) return null;
  if (p.line === line) return p.overProb;
  if (Math.abs(p.line - line) > maxGap) return null;
  const a = chanceOver(line), b = chanceOver(p.line);
  if (a == null || b == null) return null;
  return Math.min(0.99, Math.max(0.01, p.overProb + (a - b)));
}
