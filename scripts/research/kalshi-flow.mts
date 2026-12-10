/**
 * Where the money is on each line: Kalshi's public trade tape for a slate's
 * moneylines, spreads, totals and player points (no API key needed).
 *
 * Kalshi is an exchange, so every contract traded is $1 staked between the two
 * sides (the buyer of YES pays the yes price, the other side the rest). The
 * taker of each trade is the one who crossed the spread to get in, so taker
 * dollars by side show which way money is pushing. Trades of $500+ are counted
 * apart as "big money", the closest thing to a sharp-money signal.
 *
 *   npx tsx scripts/research/kalshi-flow.mts [nba|nfl|nhl|mlb] [YYYY-MM-DD] [--props] [--sheet]
 *
 * Writes data/research/lines/kalshi-flow-{league}-{date}.json and prints a summary.
 * --sheet also adds a `moneyFlow` summary to that day's prop-sheet snapshot
 * (data/research/prop-sheets/{league}-{date}.json), as the daily workflow does.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const API = 'https://api.elections.kalshi.com/trade-api/v2';
const args = process.argv.slice(2);
const league = (args.find((a) => /^[a-z]+$/.test(a)) ?? 'nba').toUpperCase();
const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const withProps = args.includes('--props');
const toSheet = args.includes('--sheet');
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const code = `${date.slice(2, 4)}${MON[Number(date.slice(5, 7)) - 1]}${date.slice(8, 10)}`; // 26DEC02
const BIG = 500; // dollars staked by the taker in one trade
const PAGE = 200; // rows per read: a 1000-row read costs 50 of the 600-unit budget and is refused when it runs low

type Market = { ticker: string; event_ticker: string; yes_sub_title: string; floor_strike?: number; volume_fp?: string; open_interest_fp?: string; last_price_dollars?: string; previous_price_dollars?: string };
type Trade = { count_fp: string; taker_side: 'yes' | 'no'; yes_price_dollars: string; no_price_dollars: string; created_time: string };

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
/** One read, paced by Kalshi's rate-limit headers (600 units a window; a market listing costs 50). Waits out the
 * window whenever under half is left, so a scan from the trading Mac never takes the bots' budget. */
async function get(path: string): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(`${API}${path}`);
    const reset = Number(res.headers.get('x-ratelimit-reset') ?? 3);
    if (res.status === 429 && i < 12) { await sleep(reset + 0.5); continue; }
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    if (Number(res.headers.get('x-ratelimit-remaining') ?? 600) < 300) await sleep(reset + 0.2);
    return res.json();
  }
}
async function markets(series: string): Promise<Market[]> {
  const out: Market[] = [];
  let cursor = '';
  do {
    // Only markets closing on/after the slate day: without this the listing pages through every past season.
    const since = Math.floor(Date.parse(`${date}T05:00:00Z`) / 1000);
    let j;
    try {
      j = await get(`/markets?series_ticker=${series}&limit=${PAGE}&min_close_ts=${since}${cursor ? `&cursor=${cursor}` : ''}`);
    } catch (e) {
      if (String(e).includes('HTTP 404')) return []; // no such series for this league
      throw e;
    }
    out.push(...j.markets);
    cursor = j.cursor;
  } while (cursor);
  return out.filter((m) => m.event_ticker.includes(`-${code}`));
}
/** Taker dollars and contracts by side, from the most recent `pages` × 1000 trades. */
async function flow(ticker: string, pages: number) {
  const f = { yes$: 0, no$: 0, bigYes$: 0, bigNo$: 0, trades: 0, contracts: 0, complete: true };
  let cursor = '';
  for (let p = 0; p < pages; p++) {
    const j = await get(`/markets/trades?ticker=${ticker}&limit=${PAGE}${cursor ? `&cursor=${cursor}` : ''}`);
    for (const t of j.trades as Trade[]) {
      const n = Number(t.count_fp);
      const paid = n * Number(t.taker_side === 'yes' ? t.yes_price_dollars : t.no_price_dollars);
      f[t.taker_side === 'yes' ? 'yes$' : 'no$'] += paid;
      if (paid >= BIG) f[t.taker_side === 'yes' ? 'bigYes$' : 'bigNo$'] += paid;
      f.trades++;
      f.contracts += n;
    }
    cursor = j.cursor;
    if (!cursor) return f;
  }
  f.complete = false;
  return f;
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

const series = [`KX${league}GAME`, `KX${league}SPREAD`, `KX${league}TOTAL`, ...(withProps ? [`KX${league}PTS`] : [])];
const all = (await Promise.all(series.map(markets))).flat().filter((m) => Number(m.volume_fp ?? 0) > 0);
if (!all.length) throw new Error(`no ${league} markets with volume on ${date} (${code})`);
const kind = (m: Market) => m.ticker.split('-')[0].replace(`KX${league}`, '').toLowerCase(); // game | spread | total | pts
// Moneylines get the deepest look; spreads/totals/props the main strikes only.
const pick = all.filter((m) => kind(m) === 'game' || Number(m.volume_fp) >= 5000);
// A market that stays rate-limited is skipped rather than failing the whole scan.
const flowsAll = await pool(pick, 2, (m) => flow(m.ticker, kind(m) === 'game' ? 150 : 40).catch(() => null));
const skipped = pick.filter((_, i) => !flowsAll[i]).map((m) => m.ticker);
const kept = pick.filter((_, i) => flowsAll[i]);
const flows = flowsAll.filter((f): f is NonNullable<typeof f> => !!f);
if (skipped.length) console.log(`skipped ${skipped.length} market(s) still rate-limited: ${skipped.slice(0, 5).join(', ')}`);
const rows = kept.map((m, i) => ({
  kind: kind(m),
  game: m.event_ticker.split('-')[1].slice(code.length),
  ticker: m.ticker,
  label: m.yes_sub_title,
  strike: m.floor_strike ?? null,
  contracts: Math.round(Number(m.volume_fp)),
  openInterest: Math.round(Number(m.open_interest_fp ?? 0)),
  price: Number(m.last_price_dollars ?? 0),
  prevPrice: Number(m.previous_price_dollars ?? 0),
  yes$: Math.round(flows[i].yes$), no$: Math.round(flows[i].no$), bigYes$: Math.round(flows[i].bigYes$), bigNo$: Math.round(flows[i].bigNo$),
  trades: flows[i].trades, complete: flows[i].complete,
}));

// Moneyline per game: YES on a team or NO on its opponent are both money on that team.
const games = new Map<string, Map<string, { $: number; big$: number }>>();
for (const r of rows.filter((x) => x.kind === 'game')) {
  const team = r.ticker.split('-').pop()!;
  const g = games.get(r.game) ?? games.set(r.game, new Map()).get(r.game)!;
  const opp = r.game.replace(team, '') || '?';
  const add = (t: string, $: number, big$: number) => { const v = g.get(t) ?? { $: 0, big$: 0 }; v.$ += $; v.big$ += big$; g.set(t, v); };
  add(team, r.yes$ as number, r.bigYes$ as number);
  add(opp, r.no$ as number, r.bigNo$ as number);
}
const pct = (a: number, b: number) => (a + b ? Math.round((100 * a) / (a + b)) : 0);
const fmt = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : `$${Math.round(n / 1000)}k`);
console.log(`Kalshi ${league} ${date}: ${rows.length} markets with trades (${rows.filter((r) => !r.complete).length} truncated to recent trades)\n`);
console.log('MONEYLINE (taker $ by team · big = $500+ trades)');
for (const [game, g] of games) {
  if (g.size < 2) continue; // one side's market was skipped
  const [[a, va], [b, vb]] = [...g.entries()];
  const matched = rows.filter((r) => r.kind === 'game' && r.game === game).reduce((s, r) => s + r.contracts, 0);
  console.log(`  ${game.padEnd(7)} ${fmt(matched).padStart(7)} matched · ${a} ${pct(va.$, vb.$)}% / ${b} ${pct(vb.$, va.$)}% · big money ${a} ${pct(va.big$, vb.big$)}% (${fmt(va.big$ + vb.big$)})`);
}
for (const k of ['spread', 'total', ...(withProps ? ['pts'] : [])]) {
  console.log(`\n${k.toUpperCase()} (busiest strikes · YES taker $ share)`);
  for (const r of rows.filter((x) => x.kind === k).sort((a, b) => b.contracts - a.contracts).slice(0, k === 'pts' ? 20 : 15)) {
    console.log(`  ${r.game.padEnd(7)} ${r.label.slice(0, 34).padEnd(34)} ${fmt(r.contracts).padStart(7)} · YES ${pct(r.yes$ as number, r.no$ as number)}% · big YES ${pct(r.bigYes$ as number, r.bigNo$ as number)}% · price ${r.prevPrice ? `${r.prevPrice.toFixed(2)}→` : ''}${r.price.toFixed(2)}`);
  }
}
const savedAt = new Date().toISOString();
mkdirSync('data/research/lines', { recursive: true });
const path = `data/research/lines/kalshi-flow-${league.toLowerCase()}-${date}.json`;
writeFileSync(path, JSON.stringify({ savedAt, league, date, bigTrade: BIG, markets: rows }, null, 1));
console.log(`\nsaved ${path}`);

if (toSheet) {
  // The daily sheet's copy: per game the moneyline split and big-money side, plus the busiest spread/total/prop strikes.
  const sheetPath = `data/research/prop-sheets/${league.toLowerCase()}-${date}.json`;
  if (!existsSync(sheetPath)) {
    console.log(`no sheet at ${sheetPath}; money flow not attached`);
  } else {
    const strike = (r: (typeof rows)[number]) => ({
      game: r.game, label: r.label, matched: r.contracts, price: r.price,
      yesPct: pct(r.yes$ as number, r.no$ as number), bigYesPct: pct(r.bigYes$ as number, r.bigNo$ as number), big$: (r.bigYes$ as number) + (r.bigNo$ as number),
    });
    const busiest = (k: string, n: number) => rows.filter((r) => r.kind === k).sort((a, b) => b.contracts - a.contracts).slice(0, n).map(strike);
    const moneyFlow = {
      source: 'Kalshi public trade tape', savedAt, bigTrade: BIG,
      games: [...games].filter(([, g]) => g.size >= 2).map(([game, g]) => {
        const [[a, va], [b, vb]] = [...g.entries()];
        return {
          game, matched: rows.filter((r) => r.kind === 'game' && r.game === game).reduce((s, r) => s + r.contracts, 0),
          money: { [a]: pct(va.$, vb.$), [b]: pct(vb.$, va.$) }, bigMoney: { [a]: pct(va.big$, vb.big$), [b]: pct(vb.big$, va.big$) }, big$: Math.round(va.big$ + vb.big$),
        };
      }),
      spreads: busiest('spread', 20), totals: busiest('total', 20), props: busiest('pts', 30),
    };
    const sheet = JSON.parse(readFileSync(sheetPath, 'utf8'));
    writeFileSync(sheetPath, JSON.stringify({ ...sheet, moneyFlow }, null, 1));
    console.log(`money flow added to ${sheetPath}`);
  }
}
