/**
 * NFL defensive prop board: tackles + assists, solo tackles, sacks.
 * Model from data/research/nfl-defense-model.json (scripts/research/backtest-nfl-defense-props.mts): the player's
 * own average over games with defensive snaps, small matchup tilts (opponent plays, run share, sacks allowed,
 * game script, recent snap share), and an outcome spread fit on 2021-2025. The matchup tilts moved held-out
 * error by 1.3% at most: this is mostly the player's own role, priced against the books.
 *
 *   npx tsx scripts/research/nfl-defense-board.mts fetch --force [YYYY-MM-DD last UTC day]   (3 credits per game)
 *     PAUSED since 2026-12-08 to save Odds API credits (about 42 a week) while the plays are paper-only:
 *     the fetch refuses without --force. Resume it once there is a case for publishing defensive props.
 *   npx tsx scripts/research/nfl-defense-board.mts <YYYY-MM-DD> <oddsapi-nfl-def-*.json> <oddsapi-nfl-games-*.json>
 *     → data/research/prop-sheets/nfl-defense-{date}.json, plays printed best first; --track writes them as a paper card
 *
 * Plays: blend = market no-vig + 0.3 × (model − market), EV at the best price ≥ 2%, the side hit in 6+ of
 * his last 10 games, model within 20 points of the market.
 *
 * Caution (first run, 2026-12-06): even after the official-stats correction the model rates overs about 8 points
 * below the books on every stat, so nearly every "play" is an under. With no historical defensive lines we can't
 * yet tell whether the books or the model are right: track the plays unpublished (--track) and grade them
 * before sending any.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { baseline } from '../../lib/research/nfl-props';
import { nameKey, pfrToGsis, playerWeeks, snapCounts, TEAM_NAMES, type PlayerWeek } from '../../lib/research/nflverse';
import { chanceOver, type SpreadModel } from '../../lib/research/props-engine';

const env = Object.fromEntries(
  ['.env.local', '.env'].flatMap((f) => { try { return readFileSync(f, 'utf8').split('\n'); } catch { return []; } })
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2].replace(/^"|"$/g, '')]),
);
const API = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl';
const MARKETS: Record<string, Stat> = { player_tackles_assists: 'tackAst', player_solo_tackles: 'solo', player_sacks: 'sacks' };
type Stat = 'tackAst' | 'solo' | 'sacks';
type Outcome = { name: string; description?: string; price: number; point?: number };
type Event = { id: string; commence_time: string; home_team: string; away_team: string; bookmakers?: Array<{ key: string; markets: Array<{ key: string; outcomes: Outcome[] }> }> };

if (process.argv[2] === 'fetch') {
  if (!process.argv.includes('--force')) {
    console.log('Defensive props fetch is paused to save Odds API credits (about 42 a week) while the plays are paper-only. Pass --force to fetch anyway.');
    process.exit(0);
  }
  const KEY = process.env.ODDS_API_KEY ?? env.ODDS_API_KEY;
  if (!KEY) throw new Error('ODDS_API_KEY missing');
  const until = process.argv.slice(3).find((a) => !a.startsWith('--')) ?? new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const events = (await fetch(`${API}/events?apiKey=${KEY}`).then((r) => r.json())) as Event[];
  const out: Event[] = [];
  let left = '';
  for (const e of events.filter((x) => Date.parse(x.commence_time) > Date.now() && x.commence_time.slice(0, 10) <= until)) {
    const res = await fetch(`${API}/events/${e.id}/odds?apiKey=${KEY}&regions=us&bookmakers=draftkings,fanduel,fliff&markets=${Object.keys(MARKETS).join(',')}&oddsFormat=american`);
    left = res.headers.get('x-requests-remaining') ?? left;
    if (res.ok) out.push(await res.json());
    else console.log(`  ${e.away_team} @ ${e.home_team}: HTTP ${res.status}`);
  }
  const path = `data/research/lines/oddsapi-nfl-def-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.json`;
  if (existsSync(path)) throw new Error(`${path} exists`);
  writeFileSync(path, JSON.stringify({ savedAt: new Date().toISOString(), events: out }));
  console.log(`${out.length} games through ${until} · saved ${path} · credits left ${left}`);
  process.exit(0);
}

const [DATE, DEF, GAMES] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!DATE || !DEF || !GAMES) throw new Error('usage: nfl-defense-board.mts <YYYY-MM-DD> <oddsapi-nfl-def-*.json> <oddsapi-nfl-games-*.json>');
const M = JSON.parse(readFileSync('data/research/nfl-defense-model.json', 'utf8')) as { features: string[]; betas: Record<string, Record<string, number>>; spread: SpreadModel };
const season = Number(DATE.slice(0, 4)) - (Number(DATE.slice(5, 7)) < 3 ? 1 : 0);
const odds = JSON.parse(readFileSync(DEF, 'utf8')).events as Event[];
const ids = new Set(odds.map((e) => e.id));
const games = (JSON.parse(readFileSync(GAMES, 'utf8')).events as Event[]).filter((g) => ids.has(g.id));
const abbr = (full: string) => Object.entries(TEAM_NAMES).find(([, v]) => full.endsWith(v.nickname))?.[0] ?? full;

// Book spread per game (home point, DK/FD/Fliff average).
const homeSpread = new Map<string, number>();
for (const g of games) {
  const sp = (g.bookmakers ?? []).flatMap((b) => b.markets.filter((m) => m.key === 'spreads').map((m) => m.outcomes.find((o) => o.name === g.home_team)?.point)).filter((x): x is number => x != null);
  if (sp.length) homeSpread.set(g.id, sp.reduce((a, v) => a + v, 0) / sp.length);
}

const GROUP: Record<string, string> = { LB: 'LB', ILB: 'LB', MLB: 'LB', OLB: 'EDGE', DE: 'EDGE', DT: 'IDL', NT: 'IDL', DL: 'IDL', CB: 'CB', S: 'S', FS: 'S', SS: 'S', SAF: 'S', DB: 'S' };
const STAT = { tackAst: (w?: PlayerWeek) => (w ? Number(w.def_tackles_solo) + Number(w.def_tackle_assists) : 0), solo: (w?: PlayerWeek) => (w ? Number(w.def_tackles_solo) : 0), sacks: (w?: PlayerWeek) => (w ? Number(w.def_sacks) : 0) };
const [weeks, snaps, xwalk] = await Promise.all([playerWeeks(season), snapCounts(season), pfrToGsis()]);
const reg = weeks.filter((w) => w.seasonType === 'REG');
const statRow = new Map(reg.map((w) => [`${w.playerId}|${w.gameId}`, w]));
const info = new Map<string, { name: string; group: string; team: string }>();
for (const w of reg.sort((a, b) => a.week - b.week)) if (GROUP[w.position]) info.set(w.playerId, { name: w.name, group: GROUP[w.position], team: w.team });
const idByName = new Map([...info].map(([id, x]) => [nameKey(x.name), id]));
const played = new Map<string, Array<{ week: number; gameId: string; pct: number }>>();
for (const s of snaps) {
  const id = xwalk.get(s.pfrId);
  if (!id || s.gameType !== 'REG' || s.defensePct <= 0) continue;
  (played.get(id) ?? played.set(id, []).get(id)!).push({ week: s.week, gameId: s.gameId, pct: s.defensePct });
}
// Opponent offenses so far, vs league.
const off = new Map<string, { plays: number; runs: number; drop: number; sacks: number; n: Set<string> }>();
for (const w of reg) {
  const t = off.get(w.team) ?? { plays: 0, runs: 0, drop: 0, sacks: 0, n: new Set<string>() };
  const att = Number(w.attempts) || 0, car = Number(w.carries) || 0, sk = Number(w.sacks_suffered) || 0;
  t.plays += att + car + sk; t.runs += car; t.drop += att + sk; t.sacks += sk; t.n.add(w.gameId);
  off.set(w.team, t);
}
const lg = [...off.values()].reduce((a, t) => ({ plays: a.plays + t.plays, runs: a.runs + t.runs, drop: a.drop + t.drop, sacks: a.sacks + t.sacks, n: a.n + t.n.size }), { plays: 0, runs: 0, drop: 0, sacks: 0, n: 0 });
const L = { plays: lg.plays / lg.n, run: lg.runs / lg.plays, sack: lg.sacks / lg.drop };

// nflverse play-by-play tackle counts run low vs the official box scores the books settle on (ESPN, Weeks 11-12
// 2026: tackles + assists 3725 vs 3617, solo 2005 vs 1940, sacks 147 vs 146).
const OFFICIAL: Record<Stat, number> = { tackAst: 1.03, solo: 1.034, sacks: 1 };
const toProb = (a: number) => (a > 0 ? 100 / (a + 100) : -a / (-a + 100));
const payout = (a: number) => (a > 0 ? a / 100 : 100 / -a);
const rows: Array<Record<string, unknown> & { ev: number; play: boolean }> = [];
const missing = new Set<string>();
for (const e of odds) {
  const lines = new Map<string, Map<string, { over?: number; under?: number }>>();
  for (const b of e.bookmakers ?? []) for (const m of b.markets) {
    const stat = MARKETS[m.key];
    if (!stat) continue;
    for (const o of m.outcomes) {
      const k = `${o.description}|${stat}|${o.point}`;
      const bm = lines.get(k) ?? lines.set(k, new Map()).get(k)!;
      const q = bm.get(b.key) ?? {};
      if (o.name === 'Over') q.over = o.price; else q.under = o.price;
      bm.set(b.key, q);
    }
  }
  for (const [k, bm] of lines) {
    const [name, stat, pt] = k.split('|') as [string, Stat, string];
    const line = Number(pt);
    const id = idByName.get(nameKey(name));
    const p = id ? info.get(id) : undefined;
    const log = id ? (played.get(id) ?? []).sort((a, b) => a.week - b.week) : [];
    if (!id || !p || log.length < 3) { missing.add(name); continue; }
    const vals = log.map((g) => STAT[stat](statRow.get(`${id}|${g.gameId}`)));
    const base = baseline(vals);
    const key = `${p.group}|${stat}`;
    if (base == null || base <= 0 || !M.betas[key]) continue;
    const home = abbr(e.home_team) === p.team, opp = home ? abbr(e.away_team) : abbr(e.home_team);
    const o = off.get(opp);
    const hs = homeSpread.get(e.id) ?? 0;
    const defSpread = home ? -hs : hs; // book point is the home handicap: negative = home favored
    const seasonPct = log.reduce((a, g) => a + g.pct, 0) / log.length, recentPct = log.slice(-3).reduce((a, g) => a + g.pct, 0) / Math.min(3, log.length);
    const f: Record<string, number> = {
      oppPlays: o ? o.plays / o.n.size / L.plays : 1, oppRun: o ? o.runs / o.plays / L.run : 1, oppSack: o ? (o.sacks / o.drop + 0.01) / (L.sack + 0.01) : 1,
      script: Math.exp(defSpread / 14), role: seasonPct > 0 ? recentPct / seasonPct : 1,
    };
    const proj = OFFICIAL[stat] * M.features.reduce((a, x) => a * f[x] ** (M.betas[key][x] ?? 0), base);
    const model = chanceOver(M.spread, key, proj, line);
    if (model == null) continue;
    const two = [...bm.values()].filter((q) => q.over != null && q.under != null);
    const market = two.length ? two.reduce((a, q) => { const x = toProb(q.over!), y = toProb(q.under!); return a + x / (x + y); }, 0) / two.length : null;
    const mk = market ?? model;
    const blend = mk + 0.3 * (model - mk);
    const side = blend >= 0.5 ? 'over' : 'under';
    const pSide = side === 'over' ? blend : 1 - blend;
    const books = [...bm].filter(([, q]) => q[side] != null).sort((a, b) => payout(b[1][side]!) - payout(a[1][side]!));
    if (!books.length) continue;
    const [book, q] = books[0];
    const ev = pSide * payout(q[side]!) - (1 - pSide);
    const l10 = vals.slice(-10), hits = l10.filter((v) => (side === 'over' ? v > line : v < line)).length;
    const play = market != null && ev >= 0.02 && hits >= 6 && Math.abs(model - market) <= 0.2;
    rows.push({
      game: `${abbr(e.away_team)} @ ${abbr(e.home_team)}`, kickoff: e.commence_time, player: p.name, team: p.team, group: p.group, opp, stat, line, side,
      proj: +proj.toFixed(2), base: +base.toFixed(2), model: +(side === 'over' ? model : 1 - model).toFixed(3), market: market == null ? null : +(side === 'over' ? market : 1 - market).toFixed(3),
      blend: +pSide.toFixed(3), book, price: q[side], ev: +ev.toFixed(3), l10: `${hits}/${l10.length}`, last10: l10.join(','), snaps: Math.round(100 * recentPct),
      tilt: +(proj / base).toFixed(2), play,
    });
  }
}
rows.sort((a, b) => b.ev - a.ev);
const bias = (st: Stat) => {
  const xs = rows.filter((r) => r.stat === st && r.market != null);
  return xs.reduce((a, r) => a + (r.side === 'over' ? 1 : -1) * ((r.model as number) - (r.market as number)), 0) / (xs.length || 1);
};
console.log(`model minus market on the over, average: tackAst ${bias('tackAst').toFixed(3)} · solo ${bias('solo').toFixed(3)} · sacks ${bias('sacks').toFixed(3)}`);
const out = `data/research/prop-sheets/nfl-defense-${DATE}.json`;
writeFileSync(out, JSON.stringify(rows, null, 1));
console.log(`${rows.length} priced · ${rows.filter((r) => r.play).length} plays · wrote ${out}${missing.size ? ` · unmatched: ${[...missing].slice(0, 12).join(', ')}` : ''}`);
if (process.argv.includes('--track')) {
  const id = `${DATE}-nfl-defense-paper`;
  writeFileSync(`data/research/slips/${id}.json`, JSON.stringify({
    id, title: 'NFL defensive props, paper card (not published): does the model or the book win?', createdAt: new Date().toISOString(),
    payout: { type: 'singles', multiplier: 0 }, combined: { ours: 0 },
    legs: rows.filter((r) => r.play).map((r) => ({ sport: 'NFL', game: r.game, gameDate: new Date(String(r.kickoff)).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), player: r.player, team: r.team, stat: r.stat, side: r.side, line: r.line, ours: r.blend, price: r.price, book: r.book })),
  }, null, 1));
  console.log(`tracked data/research/slips/${id}.json`);
}
for (const r of rows.filter((x) => x.play)) console.log(`  ${String(r.player).padEnd(22)} ${r.group} ${String(r.game).padEnd(10)} ${r.side} ${r.line} ${r.stat} · ${r.book} ${r.price} · EV ${(100 * r.ev).toFixed(1)}% · model ${r.model} mkt ${r.market} · proj ${r.proj} (tilt ×${r.tilt}) · L10 ${r.l10} [${r.last10}] · snaps ${r.snaps}%`);
