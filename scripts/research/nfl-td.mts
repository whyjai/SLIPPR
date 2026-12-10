/**
 * Weekly anytime-TD board and slips (model: lib/research/nfl-td.ts).
 *
 *   npx tsx scripts/research/nfl-td.mts fetch [YYYY-MM-DD last UTC day]
 *     pulls player_anytime_td from ten books (lib/research/nfl-pinnacle.ts NFL_BOOKS) for every upcoming game through that
 *     day (1 credit per game) → data/research/lines/oddsapi-nfl-attd-{stamp}.json
 *   npx tsx scripts/research/nfl-td.mts <YYYY-MM-DD> <oddsapi-nfl-attd-*.json> <oddsapi-nfl-games-*.json> [--track]
 *     scores every priced player → data/research/prop-sheets/nfl-td-{date}.json and suggests slips.
 *     --track writes the suggested slips to data/research/slips/ for grade-slips.mts.
 *
 * Each leg's chance is the average of the model and the book's price (vig left in, so it leans low).
 * Slips: every leg at one book, one leg per game, and no player on more than one slip. "safer" = the 2 likeliest legs, "three" = the 3
 * likeliest, "lotto" = 3 legs where the model beats the price. Legs need 3+ games this season.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { nameKey, playerWeeks, TEAM_NAMES, type PlayerWeek } from '../../lib/research/nflverse';
import { TD_POSITIONS, tdChance } from '../../lib/research/nfl-td';
import { NFL_BOOKS } from '../../lib/research/nfl-pinnacle';

const env = Object.fromEntries(
  ['.env.local', '.env'].flatMap((f) => { try { return readFileSync(f, 'utf8').split('\n'); } catch { return []; } })
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2].replace(/^"|"$/g, '')]),
);
const API = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl';
const BOOKS = NFL_BOOKS;
const stampOf = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

type Outcome = { name: string; description?: string; price: number; point?: number };
type Event = { id: string; commence_time: string; home_team: string; away_team: string; bookmakers?: Array<{ key: string; markets: Array<{ key: string; outcomes: Outcome[] }> }> };

if (process.argv[2] === 'fetch') {
  const KEY = process.env.ODDS_API_KEY ?? env.ODDS_API_KEY;
  if (!KEY) throw new Error('ODDS_API_KEY missing');
  const until = process.argv[3] ?? new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const events = (await fetch(`${API}/events?apiKey=${KEY}`).then((r) => r.json())) as Event[];
  const pick = events.filter((e) => Date.parse(e.commence_time) > Date.now() && e.commence_time.slice(0, 10) <= until);
  const out: Event[] = [];
  let left = '';
  for (const e of pick) {
    const res = await fetch(`${API}/events/${e.id}/odds?apiKey=${KEY}&bookmakers=${BOOKS.join(',')}&markets=player_anytime_td&oddsFormat=american`);
    left = res.headers.get('x-requests-remaining') ?? left;
    if (res.ok) out.push(await res.json());
    else console.log(`  ${e.away_team} @ ${e.home_team}: HTTP ${res.status}`);
  }
  const path = `data/research/lines/oddsapi-nfl-attd-${stampOf()}.json`;
  if (existsSync(path)) throw new Error(`${path} exists`);
  writeFileSync(path, JSON.stringify({ savedAt: new Date().toISOString(), events: out }));
  console.log(`${out.length} games through ${until} · saved ${path} · credits left ${left}`);
  process.exit(0);
}

const [DATE, ATTD, GAMES] = process.argv.slice(2);
if (!DATE || !ATTD || !GAMES) throw new Error('usage: nfl-td.mts <YYYY-MM-DD> <oddsapi-nfl-attd-*.json> <oddsapi-nfl-games-*.json> [--track]');
const TRACK = process.argv.includes('--track');
const season = Number(DATE.slice(0, 4)) - (Number(DATE.slice(5, 7)) < 3 ? 1 : 0);
const odds = (JSON.parse(readFileSync(ATTD, 'utf8')).events as Event[]);
const ids = new Set(odds.map((e) => e.id));
const games = (JSON.parse(readFileSync(GAMES, 'utf8')).events as Event[]).filter((g) => ids.has(g.id));

// Team implied points from the DraftKings/FanDuel/Fliff average spread and total.
const implied = new Map<string, number>();
for (const g of games) {
  const sp: number[] = [], tot: number[] = [];
  for (const b of g.bookmakers ?? []) for (const m of b.markets) {
    if (m.key === 'spreads') { const h = m.outcomes.find((o) => o.name === g.home_team)?.point; if (h != null) sp.push(h); }
    if (m.key === 'totals' && m.outcomes[0]?.point != null) tot.push(m.outcomes[0].point);
  }
  if (!sp.length || !tot.length) continue;
  const s = sp.reduce((a, v) => a + v, 0) / sp.length, t = tot.reduce((a, v) => a + v, 0) / tot.length;
  implied.set(`${g.id}|${g.home_team}`, t / 2 - s / 2);
  implied.set(`${g.id}|${g.away_team}`, t / 2 + s / 2);
}

const [cur, prev, prev2] = await Promise.all([playerWeeks(season), playerWeeks(season - 1), playerWeeks(season - 2).catch(() => [] as PlayerWeek[])]);
const td = (w: PlayerWeek) => (Number(w.rushing_tds) || 0) + (Number(w.receiving_tds) || 0);
const posMean = new Map(TD_POSITIONS.map((p) => {
  const x = [...prev, ...prev2].filter((w) => w.position === p && w.seasonType === 'REG');
  return [p as string, x.reduce((a, w) => a + td(w), 0) / x.length];
}));
const group = (ws: PlayerWeek[]) => {
  const m = new Map<string, PlayerWeek[]>();
  for (const w of ws) if (w.seasonType === 'REG') (m.get(nameKey(w.name)) ?? m.set(nameKey(w.name), []).get(nameKey(w.name))!).push(w);
  return m;
};
const curBy = group(cur), prevBy = group(prev);
const abbr = (full: string) => Object.entries(TEAM_NAMES).find(([, v]) => full.endsWith(v.nickname))?.[0] ?? full;
const decimal = (a: number) => (a > 0 ? a / 100 + 1 : 100 / -a + 1);
const american = (d: number) => (d >= 2 ? Math.round((d - 1) * 100) : -Math.round(100 / (d - 1)));

type Row = { player: string; team: string; pos: string; game: string; gameId: string; kickoff: string; implied: number; games: number; scoredIn: number; tds: number; model: number; book: number; ours: number; prices: Record<string, number> };
const rows: Row[] = [];
for (const e of odds) {
  const prices = new Map<string, Record<string, number>>();
  for (const b of e.bookmakers ?? []) for (const o of b.markets[0]?.outcomes ?? []) {
    if (o.name !== 'Yes' || !o.description) continue;
    (prices.get(o.description) ?? prices.set(o.description, {}).get(o.description)!)[b.key] = o.price;
  }
  for (const [name, pr] of prices) {
    const log = (curBy.get(nameKey(name)) ?? []).sort((a, b) => a.week - b.week);
    if (log.length < 3) continue;
    const last = log[log.length - 1], mean = posMean.get(last.position);
    if (mean == null) continue;
    const full = abbr(e.home_team) === last.team ? e.home_team : abbr(e.away_team) === last.team ? e.away_team : null;
    const im = full ? implied.get(`${e.id}|${full}`) : undefined;
    if (im == null) continue; // traded or mismatched team: skip rather than guess
    const vals = log.map(td);
    const model = tdChance(vals, (prevBy.get(nameKey(name)) ?? []).map(td), mean, im);
    const ps = Object.values(pr);
    const book = ps.reduce((a, p) => a + 1 / decimal(p), 0) / ps.length;
    rows.push({
      player: name, team: last.team, pos: last.position, game: `${abbr(e.away_team)} @ ${abbr(e.home_team)}`, gameId: e.id, kickoff: e.commence_time,
      implied: +im.toFixed(1), games: vals.length, scoredIn: vals.filter((v) => v > 0).length, tds: vals.reduce((a, v) => a + v, 0),
      model: +model.toFixed(3), book: +book.toFixed(3), ours: +((model + book) / 2).toFixed(3), prices: pr,
    });
  }
}
rows.sort((a, b) => b.ours - a.ours);

// Slips: best combination per book, one leg per game.
type Slip = { kind: string; book: string; legs: Row[]; chance: number; price: number };
// A player goes on one slip only: Week 13 2026 had D'Andre Swift on all three slips, so one missed leg lost the whole card.
const used = new Set<string>();
const pickLegs = (pool: Row[], n: number, book: string) => {
  const games = new Set<string>(), legs: Row[] = [];
  for (const r of pool) if (r.prices[book] != null && !used.has(r.player) && !games.has(r.gameId) && games.add(r.gameId)) { legs.push(r); if (legs.length === n) break; }
  return legs.length === n ? legs : null;
};
const slipOf = (kind: string, book: string, legs: Row[] | null): Slip | null => legs && {
  kind, book, legs,
  chance: +legs.reduce((a, l) => a * l.ours, 1).toFixed(3),
  price: american(legs.reduce((a, l) => a * decimal(l.prices[book]), 1)),
};
const likely = rows.filter((r) => Math.abs(r.model - r.book) <= 0.1);
const value = rows.filter((r) => r.model > r.book && r.model - r.book <= 0.1 && r.ours >= 0.3);
const bestOf = (kind: string, pool: Row[], n: number) => BOOKS
  .map((b) => slipOf(kind, b, pickLegs(pool, n, b)))
  .filter((s): s is Slip => s !== null)
  .sort((a, b) => decimal(b.price) * b.chance - decimal(a.price) * a.chance)[0];
const slips: Slip[] = [];
for (const [kind, pool, n] of [['safer', likely, 2], ['three', likely, 3], ['lotto', [...value].sort((a, b) => (b.model - b.book) - (a.model - a.book)), 3]] as const) {
  const s = bestOf(kind, pool, n);
  if (s) { slips.push(s); for (const l of s.legs) used.add(l.player); }
}

const out = `data/research/prop-sheets/nfl-td-${DATE}.json`;
writeFileSync(out, JSON.stringify({ date: DATE, generatedAt: new Date().toISOString(), rows, slips: slips.map((s) => ({ ...s, legs: s.legs.map((l) => l.player) })) }, null, 1));
console.log(`${rows.length} players priced · wrote ${out}\n\nLikeliest scorers (ours = average of model and book):`);
for (const r of rows.slice(0, 15)) console.log(`  ${r.player.padEnd(24)} ${r.pos} ${r.game.padEnd(10)} scored in ${r.scoredIn}/${r.games} · model ${(100 * r.model).toFixed(0)}% book ${(100 * r.book).toFixed(0)}% → ${(100 * r.ours).toFixed(0)}% · ${Object.entries(r.prices).map(([b, p]) => `${b.slice(0, 2)} ${p > 0 ? '+' : ''}${p}`).join(' ')}`);
console.log('\nSlips (one book, one leg per game):');
for (const s of slips) console.log(`  ${s.kind.padEnd(6)} ${s.book} ${s.price > 0 ? '+' : ''}${s.price} · hits ~${Math.round(100 * s.chance)}% · ${s.legs.map((l) => `${l.player} ${l.prices[s.book]}`).join(' + ')}`);

if (TRACK) {
  for (const s of slips) {
    const id = `${DATE}-nfl-td-${s.kind}`;
    const path = `data/research/slips/${id}.json`;
    writeFileSync(path, JSON.stringify({
      id, title: `NFL anytime TD ${s.kind} (${s.legs.length} legs, ${s.book})`, createdAt: new Date().toISOString(),
      payout: { type: 'parlay', multiplier: +decimal(s.price).toFixed(2) }, combined: { ours: s.chance },
      legs: s.legs.map((l) => ({ sport: 'NFL', game: l.game, kickoff: l.kickoff, gameDate: new Date(l.kickoff).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), player: l.player, team: l.team, stat: 'anytimeTd', side: 'over', line: 0.5, ours: l.ours, price: l.prices[s.book], book: s.book })),
    }, null, 1));
    console.log(`tracked ${path}`);
  }
}
