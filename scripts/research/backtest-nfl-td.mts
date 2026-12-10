/**
 * Walk-forward backtest of the anytime-TD model (lib/research/nfl-td.ts). Every chance uses only the
 * player's earlier games and that game's closing line. Parameters are searched on 2021-2023 (log loss)
 * and judged on 2024-2025: calibration by bucket and by position at 40%+.
 *
 *   npx tsx scripts/research/backtest-nfl-td.mts
 */
import { playerWeeks, schedule, type PlayerWeek } from '../../lib/research/nflverse';
import { TD_PARAMS, TD_POSITIONS, tdChance } from '../../lib/research/nfl-td';

const SEASONS = [2021, 2022, 2023, 2024, 2025];
type Sample = { season: number; pos: string; games: number[]; prev: number[]; implied: number; y: number };
const td = (w: PlayerWeek) => (Number(w.rushing_tds) || 0) + (Number(w.receiving_tds) || 0);
const samples: Sample[] = [];
for (const s of SEASONS) {
  const [weeks, prevW, sched] = await Promise.all([playerWeeks(s), playerWeeks(s - 1).catch(() => [] as PlayerWeek[]), schedule(s)]);
  const implied = new Map<string, number>();
  for (const g of sched) {
    if (g.totalLine == null || g.spreadLine == null) continue;
    implied.set(`${g.gameId}|${g.home}`, g.totalLine / 2 + g.spreadLine / 2);
    implied.set(`${g.gameId}|${g.away}`, g.totalLine / 2 - g.spreadLine / 2);
  }
  const prevBy = new Map<string, number[]>();
  for (const w of prevW) if (w.seasonType === 'REG') (prevBy.get(w.playerId) ?? prevBy.set(w.playerId, []).get(w.playerId)!).push(td(w));
  const by = new Map<string, PlayerWeek[]>();
  for (const w of weeks) if (w.seasonType === 'REG' && (TD_POSITIONS as readonly string[]).includes(w.position)) (by.get(w.playerId) ?? by.set(w.playerId, []).get(w.playerId)!).push(w);
  for (const l of by.values()) {
    l.sort((a, b) => a.week - b.week);
    for (let i = 3; i < l.length; i++) {
      const im = implied.get(`${l[i].gameId}|${l[i].team}`);
      if (im != null) samples.push({ season: s, pos: l[i].position, games: l.slice(0, i).map(td), prev: prevBy.get(l[i].playerId) ?? [], implied: im, y: td(l[i]) > 0 ? 1 : 0 });
    }
  }
}
const fit = samples.filter((x) => x.season <= 2023), test = samples.filter((x) => x.season >= 2024);
const posMean = new Map(TD_POSITIONS.map((p) => {
  const x = fit.filter((s) => s.pos === p);
  return [p as string, x.reduce((a, s) => a + s.games.reduce((u, v) => u + v, 0), 0) / x.reduce((a, s) => a + s.games.length, 0)];
}));
type Params = typeof TD_PARAMS;
const chance = (x: Sample, p: Params) => tdChance(x.games, x.prev, posMean.get(x.pos)!, x.implied, p);
const logLoss = (xs: Sample[], p: Params) => xs.reduce((a, x) => { const q = Math.min(0.999, Math.max(0.001, chance(x, p))); return a - Math.log(x.y ? q : 1 - q); }, 0) / xs.length;

let best: Params = TD_PARAMS, bestLoss = logLoss(fit, best);
for (const shrinkGames of [2, 4, 6, 8, 12]) for (const prevWeight of [0, 0.25, 0.5, 0.75, 1]) for (const impliedExp of [0.25, 0.5, 1, 1.5]) for (const recentWeight of [0, 0.5, 1]) {
  const p = { ...TD_PARAMS, shrinkGames, prevWeight, impliedExp, recentWeight };
  const l = logLoss(fit, p);
  if (l < bestLoss) { bestLoss = l; best = p; }
}
console.log('best on 2021-23:', best, `log loss ${bestLoss.toFixed(4)}`);
console.log(`shipped TD_PARAMS on 2024-25: log loss ${logLoss(test, TD_PARAMS).toFixed(4)} (best ${logLoss(test, best).toFixed(4)}) · n ${test.length}`);
const show = (label: string, xs: Sample[]) => {
  const said = xs.reduce((u, x) => u + chance(x, TD_PARAMS), 0) / (xs.length || 1), hit = xs.reduce((u, x) => u + x.y, 0) / (xs.length || 1);
  console.log(`  ${label.padEnd(16)} n ${String(xs.length).padStart(5)} · said ${(100 * said).toFixed(1)}% · hit ${(100 * hit).toFixed(1)}%`);
};
for (const [a, b] of [[0, 0.2], [0.2, 0.3], [0.3, 0.4], [0.4, 0.5], [0.5, 0.6], [0.6, 1]]) show(`${a}-${b}`, test.filter((x) => { const q = chance(x, TD_PARAMS); return q >= a && q < b; }));
for (const pos of TD_POSITIONS) show(`${pos} 40%+`, test.filter((x) => x.pos === pos && chance(x, TD_PARAMS) >= 0.4));
