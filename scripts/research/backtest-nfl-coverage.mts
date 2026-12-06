/**
 * Does the quality of the cornerbacks a receiver faces move his props beyond his own average?
 * Free data only: PFR advanced defense (nflverse pfr_advstats), which credits each target to a primary defender.
 *
 * For each WR/TE game, the opponent's coverage that day is the defenders who actually played (20%+ defensive snaps
 * that game, which is known once inactives post), weighted by how many targets each drew per game before this week,
 * scored by their shrunk yards-per-target and catch rate allowed in earlier weeks only. Features, vs league:
 *   covYpt    weighted yards per target allowed       covCmp   weighted catch rate allowed
 *   depleted  share of the defense's usual target load missing today (injured or benched coverage players)
 *   teamDvp   opponent's receiving yards allowed per game to the position so far (the plain team-level check)
 * Each enters as base × feature^beta (depleted as (1 + depleted)^beta), beta per (position, stat) chosen on
 * 2021-2023 by squared error (MAE rewards shrinking every projection toward the median) and judged on 2024-2025 by MAE and Brier on lines around the projection.
 *
 *   npx tsx scripts/research/backtest-nfl-coverage.mts
 */
import { baseline } from '../../lib/research/nfl-props';
import { parseCsv, playerWeeks, snapCounts, type PlayerWeek } from '../../lib/research/nflverse';
import { buildSpread, chanceOver } from '../../lib/research/props-engine';

const SEASONS = [2021, 2022, 2023, 2024, 2025];
const FIT = [2021, 2022, 2023];
const SHRINK = 30; // targets of league-average coverage added to every defender
const STATS = { recYds: (w: PlayerWeek) => Number(w.receiving_yards) || 0, receptions: (w: PlayerWeek) => Number(w.receptions) || 0, targets: (w: PlayerWeek) => Number(w.targets) || 0 };
type Stat = keyof typeof STATS;
const FEATURES = ['covYpt', 'covCmp', 'depleted', 'teamDvp'] as const;
type Feature = (typeof FEATURES)[number];
type Sample = { season: number; key: string; base: number; actual: number; f: Record<Feature, number> };

const samples: Sample[] = [];
for (const season of SEASONS) {
  const [adv, weeks, snaps] = await Promise.all([
    fetch(`https://github.com/nflverse/nflverse-data/releases/download/pfr_advstats/advstats_week_def_${season}.csv`).then((r) => r.text()).then(parseCsv),
    playerWeeks(season),
    snapCounts(season),
  ]);
  const cov = adv.filter((r) => r.game_type === 'REG').map((r) => ({ id: r.pfr_player_id, team: r.team, week: Number(r.week), tgt: Number(r.def_targets) || 0, cmp: Number(r.def_completions_allowed) || 0, yds: Number(r.def_yards_allowed) || 0 }));
  const covBy = new Map<string, typeof cov>();
  for (const c of cov) (covBy.get(c.id) ?? covBy.set(c.id, []).get(c.id)!).push(c);
  const played = new Map<string, Array<{ id: string; pct: number }>>(); // `${team}|${week}` → defenders on the field
  for (const s of snaps) if (s.gameType === 'REG' && s.defensePct > 0) (played.get(`${s.team}|${s.week}`) ?? played.set(`${s.team}|${s.week}`, []).get(`${s.team}|${s.week}`)!).push({ id: s.pfrId, pct: s.defensePct });
  const teamGames = new Map<string, Set<number>>();
  for (const c of cov) (teamGames.get(c.team) ?? teamGames.set(c.team, new Set()).get(c.team)!).add(c.week);

  const league = new Map<number, { ypt: number; cmp: number }>();
  const leagueAt = (week: number) => {
    if (!league.has(week)) {
      const p = cov.filter((c) => c.week < week);
      const t = p.reduce((a, c) => a + c.tgt, 0) || 1;
      league.set(week, { ypt: p.reduce((a, c) => a + c.yds, 0) / t || 7, cmp: p.reduce((a, c) => a + c.cmp, 0) / t || 0.65 });
    }
    return league.get(week)!;
  };
  const coverage = (team: string, week: number) => {
    const L = leagueAt(week), games = [...(teamGames.get(team) ?? [])].filter((w) => w < week).length;
    if (games < 3) return null;
    // The team's usual coverage players: everyone who drew targets in earlier weeks, by targets per team game.
    const recentFloor = [...(teamGames.get(team) ?? [])].filter((w) => w < week).sort((a, b) => b - a)[3] ?? 0;
    const usual = new Map<string, { load: number; ypt: number; cmp: number }>();
    for (const [id, rows] of covBy) {
      const p = rows.filter((r) => r.team === team && r.week < week);
      // Only current coverage players: drew a target for this team in one of its last 4 games.
      if (!p.some((r) => r.week >= recentFloor)) continue;
      const t = p.reduce((a, r) => a + r.tgt, 0);
      usual.set(id, { load: t / games, ypt: (p.reduce((a, r) => a + r.yds, 0) + SHRINK * L.ypt) / (t + SHRINK), cmp: (p.reduce((a, r) => a + r.cmp, 0) + SHRINK * L.cmp) / (t + SHRINK) });
    }
    const on = new Set((played.get(`${team}|${week}`) ?? []).filter((x) => x.pct >= 0.2).map((x) => x.id));
    const totalLoad = [...usual.values()].reduce((a, u) => a + u.load, 0);
    const today = [...usual].filter(([id]) => on.has(id)).map(([, u]) => u);
    const load = today.reduce((a, u) => a + u.load, 0);
    if (!totalLoad || !load) return null;
    // Missing load is covered by replacements at league average.
    const missing = Math.max(0, totalLoad - load);
    const ypt = (today.reduce((a, u) => a + u.load * u.ypt, 0) + missing * L.ypt) / totalLoad;
    const cmp = (today.reduce((a, u) => a + u.load * u.cmp, 0) + missing * L.cmp) / totalLoad;
    return { covYpt: ypt / L.ypt, covCmp: cmp / L.cmp, depleted: missing / totalLoad };
  };

  const reg = weeks.filter((w) => w.seasonType === 'REG');
  // Team-level check: receiving yards allowed per game to the position, earlier weeks.
  const allowed = new Map<string, Array<{ week: number; yds: number }>>();
  for (const w of reg) if (w.position === 'WR' || w.position === 'TE') (allowed.get(`${w.opponent}|${w.position}`) ?? allowed.set(`${w.opponent}|${w.position}`, []).get(`${w.opponent}|${w.position}`)!).push({ week: w.week, yds: Number(w.receiving_yards) || 0 });
  const dvp = (opp: string, pos: string, week: number) => {
    const all = (allowed.get(`${opp}|${pos}`) ?? []).filter((x) => x.week < week), weeksN = new Set(all.map((x) => x.week)).size;
    const lg = [...allowed].filter(([k]) => k.endsWith(`|${pos}`)).flatMap(([, v]) => v.filter((x) => x.week < week));
    const lgGames = new Set([...allowed].filter(([k]) => k.endsWith(`|${pos}`)).flatMap(([k, v]) => v.filter((x) => x.week < week).map((x) => `${k}|${x.week}`))).size;
    if (weeksN < 3 || !lgGames) return 1;
    return (all.reduce((a, x) => a + x.yds, 0) / weeksN) / (lg.reduce((a, x) => a + x.yds, 0) / lgGames);
  };
  const dvpCache = new Map<string, number>();
  const byPlayer = new Map<string, PlayerWeek[]>();
  for (const w of reg) if (w.position === 'WR' || w.position === 'TE') (byPlayer.get(w.playerId) ?? byPlayer.set(w.playerId, []).get(w.playerId)!).push(w);
  const covCache = new Map<string, ReturnType<typeof coverage>>();
  for (const games of byPlayer.values()) {
    games.sort((a, b) => a.week - b.week);
    for (let i = 3; i < games.length; i++) {
      const g = games[i];
      const ck = `${g.opponent}|${g.week}`;
      if (!covCache.has(ck)) covCache.set(ck, coverage(g.opponent, g.week));
      const c = covCache.get(ck);
      if (!c) continue;
      const dk = `${g.opponent}|${g.position}|${g.week}`;
      if (!dvpCache.has(dk)) dvpCache.set(dk, dvp(g.opponent, g.position, g.week));
      for (const st of Object.keys(STATS) as Stat[]) {
        const base = baseline(games.slice(0, i).map(STATS[st]));
        if (base == null || base <= 0) continue;
        samples.push({ season, key: `${g.position}|${st}`, base, actual: STATS[st](g), f: { covYpt: c.covYpt, covCmp: c.covCmp, depleted: 1 + c.depleted, teamDvp: dvpCache.get(dk)! } });
      }
    }
  }
  console.log(`${season}: ${samples.filter((s) => s.season === season).length} samples`);
}

const fit = samples.filter((s) => FIT.includes(s.season)), test = samples.filter((s) => !FIT.includes(s.season));
const BETAS = [-1, -0.5, -0.25, 0, 0.25, 0.5, 1, 1.5, 2, 3];
const pred = (x: Sample, b: Record<Feature, number>) => FEATURES.reduce((p, f) => p * x.f[f] ** b[f], x.base);
const mae = (xs: Sample[], b: Record<Feature, number>) => xs.reduce((a, x) => a + Math.abs(pred(x, b) - x.actual), 0) / (xs.length || 1);
const mse = (xs: Sample[], b: Record<Feature, number>) => xs.reduce((a, x) => a + (pred(x, b) - x.actual) ** 2, 0) / (xs.length || 1);
const zero = Object.fromEntries(FEATURES.map((f) => [f, 0])) as Record<Feature, number>;
const linesFor = (x: Sample) => { const s = new Set<number>(); for (const m of [0.7, 0.85, 1, 1.15, 1.3]) s.add(Math.floor(x.base * m) + 0.5); return [...s]; };
const brier = (fx: Sample[], xs: Sample[], b: Record<Feature, number>) => {
  const m = buildSpread(fx.map((x) => ({ key: x.key, base: pred(x, b), actual: x.actual })));
  let s = 0, n = 0;
  for (const x of xs) for (const line of linesFor(x)) { const p = chanceOver(m, x.key, pred(x, b), line); if (p == null) continue; s += (p - (x.actual > line ? 1 : 0)) ** 2; n++; }
  return s / (n || 1);
};
const fitBetas = (xs: Sample[], only?: Feature[]) => {
  const b = { ...zero };
  for (let pass = 0; pass < 2; pass++) for (const f of only ?? FEATURES) b[f] = BETAS.reduce((best, v) => (mse(xs, { ...b, [f]: v }) < mse(xs, { ...b, [f]: best }) ? v : best), b[f]);
  return b;
};
console.log('\nheld out 2024-2025 · betas chosen on 2021-2023 by squared error');
console.log('  prop             n      RMSE: base → team DvP → + CB coverage        Brier: base → + CB coverage    betas (covYpt covCmp depleted teamDvp)');
for (const k of [...new Set(samples.map((s) => s.key))].sort()) {
  const fx = fit.filter((s) => s.key === k), xs = test.filter((s) => s.key === k);
  const bDvp = fitBetas(fx, ['teamDvp']), bAll = fitBetas(fx);
  const m0 = Math.sqrt(mse(xs, zero)), m1 = Math.sqrt(mse(xs, bDvp)), m2 = Math.sqrt(mse(xs, bAll));
  console.log(`  ${k.padEnd(15)} ${String(xs.length).padStart(6)}   ${m0.toFixed(3)} → ${m1.toFixed(3)} → ${m2.toFixed(3)} (${(100 * (m2 / m0 - 1)).toFixed(1)}%)   ${brier(fx, xs, zero).toFixed(4)} → ${brier(fx, xs, bAll).toFixed(4)}   ${FEATURES.map((f) => bAll[f]).join(' ')}`);
}
// Where it should bite hardest: the softest and toughest coverage days, and depleted secondaries.
const wrY = test.filter((s) => s.key === 'WR|recYds');
const ratio = (xs: Sample[]) => xs.reduce((a, x) => a + x.actual, 0) / xs.reduce((a, x) => a + x.base, 0);
const sorted = [...wrY].sort((a, b) => a.f.covYpt - b.f.covYpt), q = Math.floor(sorted.length / 5);
console.log(`\nWR rec yds, actual ÷ his own average (held out): toughest 20% coverage ${ratio(sorted.slice(0, q)).toFixed(3)} · middle ${ratio(sorted.slice(q, -q)).toFixed(3)} · softest 20% ${ratio(sorted.slice(-q)).toFixed(3)}`);
const dep = wrY.filter((x) => x.f.depleted >= 1.2), full = wrY.filter((x) => x.f.depleted < 1.05);
console.log(`  depleted share: median ${(sorted.map((x) => x.f.depleted).sort((a, b) => a - b)[Math.floor(sorted.length / 2)] - 1).toFixed(2)}`);
console.log(`  20%+ of the usual coverage load missing (n=${dep.length}): ${ratio(dep).toFixed(3)} · secondary at full strength (n=${full.length}): ${ratio(full).toFixed(3)}`);
