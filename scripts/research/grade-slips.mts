/**
 * Grade every tracked slip in data/research/slips/*.json against box scores and
 * write data/research/slips/track.json (record, units, expected vs actual wins).
 *
 *   npx tsx scripts/research/grade-slips.mts
 *
 * Legs: NFL (nflverse; stat 'anytimeTd' = rushing + receiving TDs, over 0.5; tackAst / solo / sacks from ESPN), NHL (NHL stats API), NBA/WNBA (sportsdataverse, ESPN box score fallback for games it lacks
 * such as the postseason), MLB (play-by-play), matched by
 * player name and game date. A leg with no box score yet is pending.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LEAGUES, playerGames, seasonFor, type League } from '../../lib/research/hoops-data';
import { nameKey, nhlGoalieGames, nhlSeasonFor, nhlSkaterGames } from '../../lib/research/nhl-data';
import { playerWeeks, schedule } from '../../lib/research/nflverse';
import { addPlay, emptyLine, mlbPeople, mlbPlays } from '../../lib/research/mlb-data';

const DIR = 'data/research/slips';
type Leg = { price?: number; sport: string; game: string; gameDate: string; player: string; team: string; stat: string; side: 'over' | 'under'; line: number; ours: number };
type Slip = { id: string; title: string; payout: { type: string; multiplier: number }; combined: { ours: number }; legs: Leg[] };

const NFL_COL: Record<string, string> = { receptions: 'receptions', recYds: 'receiving_yards', rushYds: 'rushing_yards', carries: 'carries', passYds: 'passing_yards', passAtt: 'attempts', passTd: 'passing_tds', targets: 'targets' };

// NFL defensive legs grade from ESPN's box score (official stats, what the books settle on): nflverse's
// play-by-play counts run about 3% low on tackles (Weeks 11-12 2026: 3617 vs 3725 tackles + assists).
const NFL_DEF_COL: Record<string, string[]> = { tackAst: ['TOT'], solo: ['SOLO'], sacks: ['SACKS'] };
// Offensive legs also fall back to ESPN when nflverse hasn't posted the week yet (it updates overnight).
const NFL_ESPN_COL: Record<string, Array<[string, string]>> = {
  receptions: [['receiving', 'REC']], recYds: [['receiving', 'YDS']], targets: [['receiving', 'TGTS']],
  rushYds: [['rushing', 'YDS']], carries: [['rushing', 'CAR']], passYds: [['passing', 'YDS']], passTd: [['passing', 'TD']],
  passAtt: [['passing', 'C/ATT']], anytimeTd: [['rushing', 'TD'], ['receiving', 'TD']],
};
async function espnNflOffense(leg: Leg): Promise<number | null> {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
  const board = await fetch(`${base}/scoreboard?dates=${leg.gameDate.replaceAll('-', '')}`).then((r) => r.json()).catch(() => null);
  const key = nameKey(leg.player);
  for (const ev of board?.events ?? []) {
    if (!ev.status?.type?.completed) continue;
    const summary = await fetch(`${base}/summary?event=${ev.id}`).then((r) => r.json()).catch(() => null);
    const teams = summary?.boxscore?.players ?? [];
    const blocks = teams.flatMap((t: { statistics?: unknown[] }) => t.statistics ?? []) as Array<{ name: string; labels: string[]; athletes?: Array<{ athlete?: { displayName?: string }; stats: string[] }> }>;
    let found = false, total = 0;
    for (const [name, label] of NFL_ESPN_COL[leg.stat]) for (const b of blocks.filter((x) => x.name === name)) {
      const row = b.athletes?.find((a) => nameKey(a.athlete?.displayName ?? '') === key);
      if (!row) continue;
      found = true;
      const v = row.stats[b.labels.indexOf(label)] ?? '0';
      total += label === 'C/ATT' ? Number(v.split('/')[1]) || 0 : Number(v) || 0;
    }
    if (found) return total;
    // On a team that played a completed game but no line in these blocks: no stat recorded.
    if (teams.some((t: { team?: { abbreviation?: string } }) => t.team?.abbreviation === leg.team) && blocks.some((b) => b.athletes?.some((a) => nameKey(a.athlete?.displayName ?? '') === key))) return 0;
  }
  return null;
}
async function espnNflDefense(leg: Leg): Promise<number | null> {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
  const board = await fetch(`${base}/scoreboard?dates=${leg.gameDate.replaceAll('-', '')}`).then((r) => r.json()).catch(() => null);
  const key = nameKey(leg.player);
  for (const ev of board?.events ?? []) {
    if (!ev.status?.type?.completed) continue;
    const summary = await fetch(`${base}/summary?event=${ev.id}`).then((r) => r.json()).catch(() => null);
    for (const team of summary?.boxscore?.players ?? []) {
      const block = (team.statistics ?? []).find((b: { name: string }) => b.name === 'defensive');
      const row = block?.athletes?.find((a: { athlete?: { displayName?: string } }) => nameKey(a.athlete?.displayName ?? '') === key);
      if (row) return Number(row.stats[block.labels.indexOf(NFL_DEF_COL[leg.stat][0])]) || 0;
    }
    // Played in a completed game on this date but no defensive line: no stat recorded.
    if ((summary?.boxscore?.players ?? []).some((t: { team?: { abbreviation?: string } }) => t.team?.abbreviation === leg.team)) return 0;
  }
  return null;
}

// ESPN box score labels for each hoops stat ('3PT' is "made-attempted").
const ESPN_COL: Record<string, string> = { pts: 'PTS', reb: 'REB', ast: 'AST', fg3m: '3PT', stl: 'STL', blk: 'BLK', tov: 'TO', oreb: 'OREB', min: 'MIN' };

/** The player's stat from ESPN's box score of a completed game on that date, or null. */
async function espnHoopsStat(league: League, leg: Leg): Promise<number | null> {
  const espn = LEAGUES[league].espn;
  const board = await fetch(`${espn}/scoreboard?dates=${leg.gameDate.replaceAll('-', '')}`).then((r) => r.json()).catch(() => null);
  const key = nameKey(leg.player);
  for (const ev of board?.events ?? []) {
    if (!ev.status?.type?.completed) continue;
    const summary = await fetch(`${espn}/summary?event=${ev.id}`).then((r) => r.json()).catch(() => null);
    for (const team of summary?.boxscore?.players ?? []) {
      for (const block of team.statistics ?? []) {
        const row = (block.athletes ?? []).find((a: any) => nameKey(a.athlete?.displayName ?? '') === key);
        if (!row) continue;
        if (row.didNotPlay || !row.stats?.length) return null;
        const col = (label: string) => parseFloat(row.stats[block.labels.indexOf(label)]);
        const val = leg.stat === 'pra' ? col('PTS') + col('REB') + col('AST') : col(ESPN_COL[leg.stat]);
        return Number.isFinite(val) ? val : null;
      }
    }
  }
  return null;
}

async function actual(leg: Leg): Promise<number | null> {
  const day = new Date(`${leg.gameDate}T12:00:00Z`);
  const key = nameKey(leg.player);
  if (leg.sport === 'NFL' && NFL_DEF_COL[leg.stat]) return espnNflDefense(leg);
  if (leg.sport === 'NFL') {
    const season = day.getUTCMonth() < 3 ? day.getUTCFullYear() - 1 : day.getUTCFullYear();
    const games = await schedule(season);
    const ids = new Set(games.filter((g) => g.gameday === leg.gameDate && g.homeScore != null).map((g) => g.gameId));
    const row = (await playerWeeks(season)).find((w) => ids.has(w.gameId) && nameKey(w.name) === key);
    if (!row) return NFL_ESPN_COL[leg.stat] ? espnNflOffense(leg) : null;
    if (leg.stat === 'anytimeTd') return (Number(row.rushing_tds) || 0) + (Number(row.receiving_tds) || 0);
    return Number(row[NFL_COL[leg.stat]] ?? 0);
  }
  if (leg.sport === 'NHL') {
    const season = nhlSeasonFor(day);
    if (leg.stat === 'saves') {
      const g = (await nhlGoalieGames(season)).find((r) => r.date === leg.gameDate && nameKey(r.name) === key);
      return g ? g.saves : null;
    }
    const s = (await nhlSkaterGames(season)).find((r) => r.date === leg.gameDate && nameKey(r.name) === key);
    return s ? Number(s[leg.stat as 'shots']) : null;
  }
  if (leg.sport === 'NBA' || leg.sport === 'WNBA') {
    const league = leg.sport === 'NBA' ? 'nba' : 'wnba';
    const g = (await playerGames(league, seasonFor(league, day)).catch(() => [])).find((r) => r.date === leg.gameDate && nameKey(r.name) === key);
    if (!g) return espnHoopsStat(league, leg);
    return leg.stat === 'pra' ? g.pts + g.reb + g.ast : Number(g[leg.stat as 'pts']);
  }
  if (leg.sport === 'MLB') {
    const season = day.getUTCFullYear();
    const id = [...(await mlbPeople(season)).values()].find((p) => nameKey(p.name) === key)?.id;
    const plays = (await mlbPlays(season)).filter((p) => p.date === leg.gameDate && p.batter === id);
    if (!plays.length) return null;
    const line = emptyLine();
    for (const p of plays) addPlay(line, p);
    return Number(line[leg.stat as 'tb']);
  }
  return null;
}

const slips = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'track.json' && f !== 'clv.json').sort().map((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as Slip);
const graded = [];
for (const slip of slips) {
  const legs = [];
  for (const leg of slip.legs) {
    // A data source that is down (the NHL stats API has returned 400s) leaves that leg pending instead of stopping the run.
    const a = await actual(leg).catch((e) => { console.error(`${slip.id} ${leg.player}: ${(e as Error).message}`); return null; });
    legs.push({ ...leg, actual: a, result: a == null ? 'pending' : (leg.side === 'under' ? a < leg.line : a > leg.line) ? 'hit' : 'miss' });
  }
  const result = legs.some((l) => l.result === 'miss') ? 'lost' : legs.every((l) => l.result === 'hit') ? 'won' : 'pending';
  graded.push({ id: slip.id, title: slip.title, multiplier: slip.payout.multiplier, chance: slip.combined.ours, result, legs });
  console.log(`${slip.id}: ${result.toUpperCase()} · ${legs.map((l) => `${l.player} ${l.side} ${l.line} → ${l.actual ?? '?'} ${l.result}`).join(' | ')}`);
}
// Singles cards (payout.type 'singles'): 1 unit per leg at its American price, scored separately.
const decimal = (am: number) => (am < 0 ? 1 + 100 / -am : 1 + am / 100);
const singleLegs = graded.filter((s) => slips.find((x) => x.id === s.id)!.payout.type === 'singles').flatMap((s) => s.legs) as Array<{ result: string; price?: number; ours: number }>;
const settledSingles = singleLegs.filter((l) => l.result !== 'pending' && l.price != null);
const singles = {
  picks: singleLegs.length,
  settled: settledSingles.length,
  hit: settledSingles.filter((l) => l.result === 'hit').length,
  expectedHits: Math.round(settledSingles.reduce((a, l) => a + l.ours, 0) * 100) / 100,
  units: Math.round(settledSingles.reduce((a, l) => a + (l.result === 'hit' ? decimal(l.price!) - 1 : -1), 0) * 100) / 100,
};
// Each singles card on its own (e.g. best bets vs all confirmed plays).
const singlesCards = graded.filter((s) => slips.find((x) => x.id === s.id)!.payout.type === 'singles').map((s) => {
  const ls = (s.legs as Array<{ result: string; price?: number; ours: number }>).filter((l) => l.result !== 'pending' && l.price != null);
  return { id: s.id, picks: s.legs.length, settled: ls.length, hit: ls.filter((l) => l.result === 'hit').length, expectedHits: Math.round(ls.reduce((a, l) => a + l.ours, 0) * 100) / 100, units: Math.round(ls.reduce((a, l) => a + (l.result === 'hit' ? decimal(l.price!) - 1 : -1), 0) * 100) / 100 };
});
const parlays = graded.filter((s) => slips.find((x) => x.id === s.id)!.payout.type !== 'singles');
const done = parlays.filter((s) => s.result !== 'pending');
const won = done.filter((s) => s.result === 'won');
const summary = {
  updatedAt: new Date().toISOString(),
  singles,
  singlesCards,
  slips: parlays.length,
  settled: done.length,
  won: won.length,
  // Units at 1 per slip: a win returns the multiplier.
  units: Math.round((won.reduce((a, s) => a + s.multiplier, 0) - done.length) * 100) / 100,
  expectedWins: Math.round(done.reduce((a, s) => a + s.chance, 0) * 100) / 100,
  legs: { settled: done.flatMap((s) => s.legs).filter((l) => l.result !== 'pending').length, hit: graded.flatMap((s) => s.legs).filter((l) => l.result === 'hit').length },
  graded,
};
writeFileSync(`${DIR}/track.json`, JSON.stringify(summary, null, 1));
console.log(`\n${summary.won}/${summary.settled} slips won · ${summary.units} units · expected wins ${summary.expectedWins}`);
console.log(`singles: ${singles.hit}/${singles.settled} hit (expected ${singles.expectedHits}) · ${singles.units} units`);
for (const c of singlesCards) console.log(`  ${c.id}: ${c.hit}/${c.settled} hit (expected ${c.expectedHits}) · ${c.units} units${c.picks > c.settled ? ` · ${c.picks - c.settled} pending` : ''}`);
