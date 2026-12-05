/**
 * Tonight's NBA prop board: the hoops model's chance at each DraftKings/FanDuel line next to the
 * market's no-vig chance (Pinnacle when posted), a blend (market moved 30% toward the model), the
 * best price, last-10 / last-7 / season hit rates, last-5 average and minutes, defense vs position,
 * and teammates newly ruled out (the model's baseline still counts them, so unders there are traps).
 *
 *   npx tsx scripts/research/nba-board.mts <YYYY-MM-DD> <oddsapi-nba-*.json>
 *
 * Needs that day's sheet (grade-hoops-sheet.mts snapshot nba) and a props pull (player_points,
 * player_rebounds, player_assists, player_threes). Writes data/research/prop-sheets/nba-board-{date}.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { playerGames } from '../../lib/research/hoops-data';
import { hoopsSpreadKeys, hoopsStat, spreadOf, type HoopsPropPlayer, type HoopsPropSheet, type HoopsStat } from '../../lib/research/hoops-props';
import { chanceOver } from '../../lib/research/props-engine';

const [DAY, ODDS] = process.argv.slice(2);
if (!DAY || !ODDS) throw new Error('usage: nba-board.mts <YYYY-MM-DD> <oddsapi-nba-*.json>');
const sheet = JSON.parse(readFileSync(`data/research/prop-sheets/nba-${DAY}.json`, 'utf8')) as HoopsPropSheet;
type Odds = { bookmakers?: Array<{ key: string; markets: Array<{ key: string; outcomes: Array<{ name: string; description: string; price: number; point: number }> }> }> };
const odds = (JSON.parse(readFileSync(ODDS, 'utf8')) as { events: Odds[] }).events;
const spread = spreadOf('nba');
const games = await playerGames('nba', sheet.season);
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/\s+/g, ' ').trim();

const STATS: HoopsStat[] = ['pts', 'reb', 'ast', 'fg3m'];
const allowed = new Map<string, number>();
const oppGames = new Map<string, Set<string>>();
for (const g of games) {
  if (!g.pos) continue;
  oppGames.set(g.opp, (oppGames.get(g.opp) ?? new Set()).add(g.gameId));
  for (const s of STATS) allowed.set(`${g.opp}|${g.pos}|${s}`, (allowed.get(`${g.opp}|${g.pos}|${s}`) ?? 0) + hoopsStat(g, s));
}
const teams = [...oppGames.keys()];
const dvp = (opp: string, pos: string, s: HoopsStat) => {
  const per = (t: string) => (allowed.get(`${t}|${pos}|${s}`) ?? 0) / (oppGames.get(t)?.size || 1);
  const ranked = teams.map((t) => [t, per(t)] as const).sort((a, b) => b[1] - a[1]);
  const avg = ranked.reduce((a, x) => a + x[1], 0) / ranked.length;
  return { ratio: per(opp) / avg, rank: ranked.findIndex((x) => x[0] === opp) + 1 };
};

const byPlayer = new Map<string, typeof games>();
for (const g of games) (byPlayer.get(g.playerId) ?? byPlayer.set(g.playerId, []).get(g.playerId)!).push(g);
for (const l of byPlayer.values()) l.sort((a, b) => a.date.localeCompare(b.date));

const fresh = new Map<string, string[]>();
for (const g of sheet.games) for (const side of g.sides) {
  const tg = [...new Set(games.filter((x) => x.team === side.team).map((x) => x.date + '|' + x.gameId))].sort().slice(-3).map((k) => k.split('|')[1]);
  const names = new Set((side.out ?? []).map((o) => norm(o.name)));
  const hits = new Map<string, number>();
  for (const x of games) if (tg.includes(x.gameId) && x.team === side.team && names.has(norm(x.name))) hits.set(x.name, (hits.get(x.name) ?? 0) + x.min);
  fresh.set(side.team, [...hits].filter(([, m]) => m / 3 >= 20).map(([n]) => n));
}
console.log(JSON.stringify(Object.fromEntries(fresh)));
const MKT: Record<string, HoopsStat> = { player_points: 'pts', player_rebounds: 'reb', player_assists: 'ast', player_threes: 'fg3m' };
const toProb = (a: number) => (a > 0 ? 100 / (a + 100) : -a / (-a + 100));
const payout = (a: number) => (a > 0 ? a / 100 : 100 / -a);

const players = new Map<string, { p: HoopsPropPlayer; team: string; opp: string; game: string }>();
for (const g of sheet.games) for (const side of g.sides) for (const p of side.players) players.set(norm(p.name), { p, team: side.team, opp: side.opp, game: `${g.away}@${g.home}` });

type Q = { book: string; over?: number; under?: number };
const rows: Array<Record<string, unknown> & { ev: number }> = [];
const missing = new Set<string>();
for (const ev of odds) {
  const lines = new Map<string, Map<string, Q>>();
  for (const b of ev.bookmakers ?? []) for (const m of b.markets) {
    const stat = MKT[m.key];
    if (!stat) continue;
    for (const o of m.outcomes) {
      const k = `${o.description}|${stat}|${o.point}`;
      const bm = lines.get(k) ?? lines.set(k, new Map()).get(k)!;
      const q: Q = bm.get(b.key) ?? { book: b.key };
      if (o.name === 'Over') q.over = o.price; else q.under = o.price;
      bm.set(b.key, q);
    }
  }
  for (const [k, bm] of lines) {
    const [name, stat, pt] = k.split('|');
    const line = Number(pt);
    const hit = players.get(norm(name));
    if (!hit) { missing.add(name); continue; }
    const { p, team, opp, game } = hit;
    const two = [...bm.values()].filter((q) => q.over != null && q.under != null);
    if (!two.length) continue;
    const nv = (q: Q) => { const a = toProb(q.over!), b = toProb(q.under!); return a / (a + b); };
    const pin = bm.get('pinnacle');
    const market = pin?.over != null && pin?.under != null ? nv(pin) : two.reduce((a, q) => a + nv(q), 0) / two.length;
    const prop = p.props.find((x) => x.stat === stat);
    if (!prop || p.injury?.status === 'Out') continue;
    const key = hoopsSpreadKeys(stat as HoopsStat, { games: p.gamesThisSeason, teamGames: 20, moved: false }, spread.earlyGames).find((x) => spread.cuts[x]) ?? stat;
    const model = chanceOver(spread, key, prop.base, line);
    if (model == null) continue;
    const blend = market + 0.3 * (model - market);
    const side = blend >= 0.5 ? 'over' : 'under';
    const pSide = side === 'over' ? blend : 1 - blend;
    const books = [...bm.values()].filter((q) => q.book !== 'pinnacle' && q[side] != null);
    if (!books.length) continue;
    const best = books.sort((a, b) => payout(b[side]!) - payout(a[side]!))[0];
    const ev = pSide * payout(best[side]!) - (1 - pSide);
    const log = byPlayer.get(p.id) ?? [];
    const vals = log.map((g) => hoopsStat(g, stat as HoopsStat));
    const l10 = vals.slice(-10), l7 = vals.slice(-7);
    const hits = (a: number[]) => a.filter((v) => (side === 'over' ? v > line : v < line)).length;
    const d = p.pos ? dvp(opp, p.pos, stat as HoopsStat) : null;
    rows.push({
      game, team, opp, name: p.name, pos: p.pos, stat, line, side, injury: p.injury?.status ?? null,
      base: prop.base, model: +(side === 'over' ? model : 1 - model).toFixed(3), market: +(side === 'over' ? market : 1 - market).toFixed(3),
      blend: +pSide.toFixed(3), book: best.book, price: best[side], ev: +ev.toFixed(3), pinnacle: !!pin?.over,
      l10: `${hits(l10)}/${l10.length}`, l7: `${hits(l7)}/${l7.length}`, season: `${hits(vals)}/${vals.length}`, last10: l10.join(','),
      freshOut: fresh.get(team) ?? [], oppFreshOut: fresh.get(opp) ?? [],
      l5avg: +(vals.slice(-5).reduce((a, v) => a + v, 0) / Math.max(1, Math.min(5, vals.length))).toFixed(1),
      min5: +(log.slice(-5).reduce((a, g) => a + g.min, 0) / Math.max(1, Math.min(5, log.length))).toFixed(1),
      dvpRatio: d ? +d.ratio.toFixed(2) : null, dvpRank: d?.rank ?? null,
    });
  }
}
rows.sort((a, b) => b.ev - a.ev);
const out = `data/research/prop-sheets/nba-board-${DAY}.json`;
writeFileSync(out, JSON.stringify(rows, null, 1));
console.log(`saved ${out}`);
console.log(`${rows.length} priced props; unmatched names: ${[...missing].slice(0, 30).join('; ')}`);
