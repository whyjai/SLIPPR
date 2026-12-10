/**
 * Walk-forward backtest for NFL defensive player props: tackles + assists, solo tackles, sacks.
 *
 * Baseline: the player's own average (season, 25% weight on the last 3), counting every game he played
 * defensive snaps, including games with no stat. Then, does the matchup add anything?
 *   oppPlays   opponent offense's plays per game so far, vs league (more plays = more tackles)
 *   oppRun     opponent's run share so far, vs league (run-heavy offenses feed LBs and safeties)
 *   oppSack    opponent's sacks taken per dropback so far, vs league (weak pass protection)
 *   script     exp(defense's spread / 14): a favored defense faces more passes
 *   role       player's defensive snap share last 3 games vs his season share
 * Each enters as base × feature^beta, beta per (position group, stat) chosen on 2021-2023 by MAE and
 * judged on 2024-2025 by MAE and Brier on lines around the projection. Writes data/research/nfl-defense-model.json
 * (betas + outcome spread) for scripts/research/nfl-defense-board.mts.
 *
 *   npx tsx scripts/research/backtest-nfl-defense-props.mts
 */
import { writeFileSync } from 'node:fs';
import { baseline } from '../../lib/research/nfl-props';
import { pfrToGsis, playerWeeks, schedule, snapCounts, type PlayerWeek } from '../../lib/research/nflverse';
import { buildSpread, chanceOver } from '../../lib/research/props-engine';

const SEASONS = [2021, 2022, 2023, 2024, 2025];
const FIT = [2021, 2022, 2023];
const GROUP: Record<string, string> = { LB: 'LB', ILB: 'LB', MLB: 'LB', OLB: 'EDGE', DE: 'EDGE', DT: 'IDL', NT: 'IDL', DL: 'IDL', CB: 'CB', S: 'S', FS: 'S', SS: 'S', SAF: 'S', DB: 'S' };
const STATS = { tackAst: (w?: PlayerWeek) => (w ? Number(w.def_tackles_solo) + Number(w.def_tackle_assists) : 0), solo: (w?: PlayerWeek) => (w ? Number(w.def_tackles_solo) : 0), sacks: (w?: PlayerWeek) => (w ? Number(w.def_sacks) : 0) };
type Stat = keyof typeof STATS;
const FEATURES = ['oppPlays', 'oppRun', 'oppSack', 'script', 'role'] as const;
type Feature = (typeof FEATURES)[number];
type Sample = { season: number; key: string; base: number; actual: number; f: Record<Feature, number> };

const xwalk = await pfrToGsis();
const samples: Sample[] = [];
for (const season of SEASONS) {
  const [weeks, snaps, sched] = await Promise.all([playerWeeks(season), snapCounts(season), schedule(season)]);
  const reg = weeks.filter((w) => w.seasonType === 'REG');
  const statRow = new Map(reg.map((w) => [`${w.playerId}|${w.gameId}`, w]));
  const posOf = new Map<string, string>();
  for (const w of reg) if (GROUP[w.position]) posOf.set(w.playerId, GROUP[w.position]);
  // Team offense per game: plays, runs, dropbacks, sacks taken.
  const off = new Map<string, { week: number; plays: number; runs: number; drop: number; sacks: number }>();
  for (const w of reg) {
    const k = `${w.team}|${w.gameId}`;
    const t = off.get(k) ?? { week: w.week, plays: 0, runs: 0, drop: 0, sacks: 0 };
    const att = Number(w.attempts) || 0, car = Number(w.carries) || 0, sk = Number(w.sacks_suffered) || 0;
    t.plays += att + car + sk; t.runs += car; t.drop += att + sk; t.sacks += sk;
    off.set(k, t);
  }
  const offBy = new Map<string, Array<{ week: number; plays: number; runs: number; drop: number; sacks: number }>>();
  for (const [k, t] of off) { const team = k.split('|')[0]; (offBy.get(team) ?? offBy.set(team, []).get(team)!).push(t); }
  const offBefore = (team: string, week: number) => {
    const g = (offBy.get(team) ?? []).filter((t) => t.week < week);
    if (g.length < 3) return null;
    const s = g.reduce((a, t) => ({ plays: a.plays + t.plays, runs: a.runs + t.runs, drop: a.drop + t.drop, sacks: a.sacks + t.sacks }), { plays: 0, runs: 0, drop: 0, sacks: 0 });
    return { plays: s.plays / g.length, run: s.runs / s.plays, sack: s.sacks / s.drop };
  };
  const league = (week: number) => {
    const g = [...off.values()].filter((t) => t.week < week);
    const s = g.reduce((a, t) => ({ plays: a.plays + t.plays, runs: a.runs + t.runs, drop: a.drop + t.drop, sacks: a.sacks + t.sacks }), { plays: 0, runs: 0, drop: 0, sacks: 0 });
    return { plays: s.plays / (g.length || 1), run: s.runs / (s.plays || 1), sack: s.sacks / (s.drop || 1) };
  };
  const leagueByWeek = new Map<number, ReturnType<typeof league>>();
  const game = new Map(sched.map((g) => [g.gameId, g]));
  // Player-games: any game with defensive snaps, joined to the box score (no row = zeros).
  const byPlayer = new Map<string, Array<{ week: number; gameId: string; team: string; pct: number }>>();
  for (const s of snaps) {
    const id = xwalk.get(s.pfrId);
    if (!id || s.gameType !== 'REG' || s.defensePct <= 0 || !posOf.has(id)) continue;
    (byPlayer.get(id) ?? byPlayer.set(id, []).get(id)!).push({ week: s.week, gameId: s.gameId, team: s.team, pct: s.defensePct });
  }
  for (const [id, games] of byPlayer) {
    games.sort((a, b) => a.week - b.week);
    const grp = posOf.get(id)!;
    for (let i = 3; i < games.length; i++) {
      const g = games[i], gm = game.get(g.gameId);
      if (!gm || gm.spreadLine == null) continue;
      const opp = gm.home === g.team ? gm.away : gm.home;
      const o = offBefore(opp, g.week);
      if (!o) continue;
      if (!leagueByWeek.has(g.week)) leagueByWeek.set(g.week, league(g.week));
      const L = leagueByWeek.get(g.week)!;
      const prior = games.slice(0, i);
      const pctSeason = prior.reduce((a, x) => a + x.pct, 0) / prior.length;
      const pctRecent = prior.slice(-3).reduce((a, x) => a + x.pct, 0) / Math.min(3, prior.length);
      const defSpread = gm.home === g.team ? gm.spreadLine : -gm.spreadLine;
      const f: Record<Feature, number> = { oppPlays: o.plays / L.plays, oppRun: o.run / L.run, oppSack: (o.sack + 0.01) / (L.sack + 0.01), script: Math.exp(defSpread / 14), role: pctSeason > 0 ? pctRecent / pctSeason : 1 };
      for (const st of Object.keys(STATS) as Stat[]) {
        if (st === 'sacks' && grp !== 'EDGE' && grp !== 'IDL' && grp !== 'LB') continue;
        const base = baseline(prior.map((x) => STATS[st](statRow.get(`${id}|${x.gameId}`))));
        if (base == null || base <= 0) continue;
        samples.push({ season, key: `${grp}|${st}`, base, actual: STATS[st](statRow.get(`${id}|${g.gameId}`)), f });
      }
    }
  }
  console.log(`${season}: ${samples.filter((s) => s.season === season).length} samples`);
}

const fit = samples.filter((s) => FIT.includes(s.season)), test = samples.filter((s) => !FIT.includes(s.season));
const BETAS = [-1, -0.5, -0.25, 0, 0.25, 0.5, 1, 1.5, 2];
const pred = (x: Sample, b: Record<Feature, number>) => FEATURES.reduce((p, f) => p * x.f[f] ** b[f], x.base);
const mae = (xs: Sample[], b: Record<Feature, number>) => xs.reduce((a, x) => a + Math.abs(pred(x, b) - x.actual), 0) / (xs.length || 1);
const zero = Object.fromEntries(FEATURES.map((f) => [f, 0])) as Record<Feature, number>;
const betas: Record<string, Record<Feature, number>> = {};
const keys = [...new Set(samples.map((s) => s.key))].sort();
for (const k of keys) {
  const xs = fit.filter((s) => s.key === k);
  const b = { ...zero };
  for (let pass = 0; pass < 2; pass++) for (const f of FEATURES) b[f] = BETAS.reduce((best, v) => (mae(xs, { ...b, [f]: v }) < mae(xs, { ...b, [f]: best }) ? v : best), b[f]);
  betas[k] = b;
}
const linesFor = (x: Sample) => {
  if (x.key.endsWith('sacks')) return [0.25, 0.5];
  const set = new Set<number>();
  for (const m of [0.7, 0.85, 1, 1.15, 1.3]) set.add(Math.floor(x.base * m) + 0.5);
  return [...set];
};
console.log('\nheld out 2024-2025 · betas chosen on 2021-2023');
console.log('  prop             n      MAE base → matchup     Brier base → matchup      betas (oppPlays oppRun oppSack script role)');
for (const k of keys) {
  const xs = test.filter((s) => s.key === k), b = betas[k];
  const fx = fit.filter((s) => s.key === k);
  const bb = (() => { const m = buildSpread(fx.map((x) => ({ key: x.key, base: x.base, actual: x.actual }))); let s = 0, n = 0; for (const x of xs) for (const line of linesFor(x)) { const p = chanceOver(m, x.key, x.base, line); if (p == null) continue; s += (p - (x.actual > line ? 1 : 0)) ** 2; n++; } return s / (n || 1); })();
  const ba = (() => { const m = buildSpread(fx.map((x) => ({ key: x.key, base: pred(x, b), actual: x.actual }))); let s = 0, n = 0; for (const x of xs) for (const line of linesFor(x)) { const p = chanceOver(m, x.key, pred(x, b), line); if (p == null) continue; s += (p - (x.actual > line ? 1 : 0)) ** 2; n++; } return s / (n || 1); })();
  const m0 = mae(xs, zero), m1 = mae(xs, b);
  console.log(`  ${k.padEnd(14)} ${String(xs.length).padStart(6)}   ${m0.toFixed(3)} → ${m1.toFixed(3)} (${(100 * (m1 / m0 - 1)).toFixed(1)}%)   ${bb.toFixed(4)} → ${ba.toFixed(4)}   ${FEATURES.map((f) => b[f]).join(' ')}`);
}

// Production: spread of actual / projection on every season, with the chosen betas.
writeFileSync('data/research/nfl-defense-model.json', JSON.stringify({ fitSeasons: SEASONS, features: FEATURES, betas, spread: buildSpread(samples.map((x) => ({ key: x.key, base: pred(x, betas[x.key]), actual: x.actual }))) }));
console.log('\nwrote data/research/nfl-defense-model.json');
