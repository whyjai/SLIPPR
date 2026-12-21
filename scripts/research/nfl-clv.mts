/**
 * Closing-line value (CLV) of every tracked NFL pick (data/research/slips/*.json): did the price we
 * posted beat the market's last price before kickoff? Beating the close is the earliest reliable sign
 * that picks are good; win-loss records take hundreds of bets to say the same thing.
 *
 *   npx tsx scripts/research/nfl-clv.mts close [--td]
 *     snapshot now → data/research/lines/nfl-close-{stamp}.json: Pinnacle's props (free feed) and, with
 *     --td, anytime-TD prices for games kicking off within 30 minutes that have tracked TD legs (1 credit a game)
 *   npx tsx scripts/research/nfl-clv.mts watch
 *     stays running: 10 minutes before each upcoming kickoff with tracked legs, takes a close snapshot (TD included)
 *   npx tsx scripts/research/nfl-clv.mts report
 *     CLV for each tracked leg with a snapshot in the 3 hours before its kickoff → data/research/slips/clv.json
 *
 * CLV of a prop leg = Pinnacle's no-vig closing chance of our side at our line × the decimal price we
 * posted − 1, i.e. the bet's expected value at the close (Pinnacle's line moved along the model's curve
 * when it closed on a different number, as on the board). A TD leg (one-way market, no no-vig price) uses
 * the same book's closing price: our decimal price ÷ its closing decimal price − 1.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { PinnaclePlayerProp } from '../../lib/prop-edges';
import { NFL_BOOKS, pinnacleIndex, pinnacleNfl, pinnacleOverAt } from '../../lib/research/nfl-pinnacle';
import type { PropStat } from '../../lib/research/nfl-props';
import { usageChanceOver } from '../../lib/research/nfl-usage';
import { nameKey, TEAM_NAMES } from '../../lib/research/nflverse';

const LINES = 'data/research/lines', SLIPS = 'data/research/slips';
const env = Object.fromEntries(
  ['.env.local', '.env'].flatMap((f) => { try { return readFileSync(f, 'utf8').split('\n'); } catch { return []; } })
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2].replace(/^"|"$/g, '')]),
);
const API = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl';
const decimal = (a: number) => (a > 0 ? a / 100 + 1 : 100 / -a + 1);
const stampOf = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

type Leg = { sport: string; game: string; kickoff?: string; player: string; stat: string; side: 'over' | 'under'; line: number; price?: number; book?: string; market?: number };
type Slip = { id: string; board?: string; legs: Leg[] };
type Outcome = { name: string; description?: string; price: number };
type Event = { id: string; commence_time: string; home_team: string; away_team: string; bookmakers?: Array<{ key: string; markets: Array<{ key: string; outcomes: Outcome[] }> }> };
type Snapshot = { savedAt: string; pinnacle: PinnaclePlayerProp[]; attd: Event[] };

const slips = () => readdirSync(SLIPS).filter((f) => f.endsWith('.json') && f !== 'track.json' && f !== 'clv.json')
  .map((f) => JSON.parse(readFileSync(`${SLIPS}/${f}`, 'utf8')) as Slip).filter((s) => s.legs?.some((l) => l.sport === 'NFL'));
const nflLegs = () => slips().flatMap((s) => s.legs.filter((l) => l.sport === 'NFL' && l.kickoff).map((l) => ({ slip: s, leg: l })));

/** Odds API events for tracked TD legs kicking off before `until` (matched by kickoff and team nicknames). */
async function tdEvents(KEY: string, until: number) {
  const legs = nflLegs().filter(({ leg }) => leg.stat === 'anytimeTd' && Date.parse(leg.kickoff!) > Date.now() && Date.parse(leg.kickoff!) <= until);
  if (!legs.length) return [];
  const events = (await fetch(`${API}/events?apiKey=${KEY}`).then((r) => r.json())) as Event[];
  const nick = (abbr: string) => TEAM_NAMES[abbr]?.nickname ?? abbr;
  return events.filter((e) => legs.some(({ leg }) => Date.parse(leg.kickoff!) === Date.parse(e.commence_time) && leg.game.split(' @ ').every((t) => `${e.away_team} ${e.home_team}`.includes(nick(t)))));
}

async function close(withTd: boolean, windowMin = 30) {
  const pinnacle = await pinnacleNfl();
  const attd: Event[] = [];
  let left = '';
  if (withTd) {
    const KEY = process.env.ODDS_API_KEY ?? env.ODDS_API_KEY;
    if (!KEY) throw new Error('ODDS_API_KEY missing');
    for (const e of await tdEvents(KEY, Date.now() + windowMin * 60_000)) {
      const res = await fetch(`${API}/events/${e.id}/odds?apiKey=${KEY}&bookmakers=${NFL_BOOKS.join(',')}&markets=player_anytime_td&oddsFormat=american`);
      left = res.headers.get('x-requests-remaining') ?? left;
      if (res.ok) attd.push(await res.json());
    }
  }
  const path = `${LINES}/nfl-close-${stampOf()}.json`;
  if (existsSync(path)) throw new Error(`${path} exists`);
  writeFileSync(path, JSON.stringify({ savedAt: new Date().toISOString(), pinnacle, attd } satisfies Snapshot));
  console.log(`${new Date().toISOString()} · Pinnacle ${pinnacle.length} NFL props · TD prices for ${attd.length} games${left ? ` · credits left ${left}` : ''} · ${path}`);
}

if (process.argv[2] === 'close') {
  await close(process.argv.includes('--td'));
} else if (process.argv[2] === 'watch') {
  // Re-reads the slips before each snapshot, so cards tracked after the watch started are covered too.
  const done = new Set<number>();
  for (;;) {
    const next = [...new Set(nflLegs().map(({ leg }) => Date.parse(leg.kickoff!)))].filter((t) => t > Date.now() + 2 * 60_000 && !done.has(t)).sort((a, b) => a - b)[0];
    if (next == null) { console.log('no upcoming kickoffs with tracked legs'); break; }
    const at = next - 10 * 60_000;
    console.log(`next close snapshot ${new Date(Math.max(at, Date.now())).toISOString()} for kickoff ${new Date(next).toISOString()}`);
    while (Date.now() < at) await new Promise((r) => setTimeout(r, Math.min(at - Date.now(), 10 * 60_000)));
    await close(true, 15).catch((e) => console.log(`snapshot failed: ${e}`));
    done.add(next);
  }
} else if (process.argv[2] === 'report') {
  const snaps = readdirSync(LINES).filter((f) => f.startsWith('nfl-close-')).map((f) => JSON.parse(readFileSync(`${LINES}/${f}`, 'utf8')) as Snapshot)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt));
  const boards = new Map<string, Array<{ player: string; stat: string; pos: string; proj: number }>>();
  const boardRow = (s: Slip, l: Leg) => {
    if (!s.board) return undefined;
    if (!boards.has(s.board)) boards.set(s.board, existsSync(s.board) ? JSON.parse(readFileSync(s.board, 'utf8')).rows : []);
    return boards.get(s.board)!.find((r) => r.player === l.player && r.stat === l.stat);
  };
  type Graded = { card: string; player: string; stat: string; side: string; line: number; price: number; book?: string; open?: number; close: number; clv: number; closeLine?: number };
  const out: Graded[] = [];
  for (const s of slips()) for (const l of s.legs) {
    if (l.sport !== 'NFL' || !l.kickoff || l.price == null) continue;
    const ko = Date.parse(l.kickoff);
    const snap = [...snaps].reverse().find((x) => Date.parse(x.savedAt) < ko && Date.parse(x.savedAt) > ko - 3 * 3600_000);
    if (!snap) continue;
    if (l.stat === 'anytimeTd') {
      const prices = snap.attd.flatMap((e) => (e.bookmakers ?? []).flatMap((b) => b.markets.flatMap((m) => m.outcomes.filter((o) => o.name === 'Yes' && nameKey(o.description ?? '') === nameKey(l.player)).map((o) => ({ book: b.key, price: o.price })))));
      const same = prices.find((p) => p.book === l.book);
      const ref = same?.price ?? (prices.length ? prices.reduce((a, p) => a + p.price, 0) / prices.length : null);
      if (ref == null) continue;
      out.push({ card: s.id, player: l.player, stat: l.stat, side: l.side, line: l.line, price: l.price, book: l.book, close: +(1 / decimal(ref)).toFixed(3), clv: +(decimal(l.price) / decimal(ref) - 1).toFixed(3) });
      continue;
    }
    const p = pinnacleIndex(snap.pinnacle).get(`${nameKey(l.player)}|${l.stat}`);
    if (!p || Math.abs(Date.parse(p.startTime) - ko) > 3600_000) continue;
    const row = boardRow(s, l);
    const curve = (line: number) => (row ? usageChanceOver(row.pos as never, l.stat as PropStat, row.proj, line) : null);
    const over = pinnacleOverAt(p, l.line, curve, Math.max(1, 0.1 * l.line));
    if (over == null) continue;
    const fair = l.side === 'over' ? over : 1 - over;
    out.push({ card: s.id, player: l.player, stat: l.stat, side: l.side, line: l.line, price: l.price, book: l.book, open: l.market, close: +fair.toFixed(3), clv: +(fair * decimal(l.price) - 1).toFixed(3), closeLine: p.line });
  }
  writeFileSync(`${SLIPS}/clv.json`, JSON.stringify({ updatedAt: new Date().toISOString(), legs: out }, null, 1));
  const pct = (x: number) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}%`;
  for (const card of [...new Set(out.map((x) => x.card))]) {
    const xs = out.filter((x) => x.card === card);
    console.log(`${card}: ${xs.length} legs · average CLV ${pct(xs.reduce((a, x) => a + x.clv, 0) / xs.length)} · beat the close ${xs.filter((x) => x.clv > 0).length}/${xs.length}`);
    for (const x of xs) console.log(`    ${x.player.padEnd(24)} ${x.stat === 'anytimeTd' ? 'anytime TD' : `${x.side} ${x.line} ${x.stat}`} @ ${x.price > 0 ? '+' : ''}${x.price} ${x.book ?? ''} · close ${(100 * x.close).toFixed(0)}%${x.closeLine != null && x.closeLine !== x.line ? ` (Pinnacle ${x.closeLine})` : ''} · CLV ${pct(x.clv)}`);
  }
  const all = out.filter((x) => !x.card.includes('paper'));
  if (all.length) console.log(`\nPublished picks: ${all.length} legs · average CLV ${pct(all.reduce((a, x) => a + x.clv, 0) / all.length)} · beat the close ${all.filter((x) => x.clv > 0).length}/${all.length}`);
  else console.log('No tracked legs with a closing snapshot yet (run `watch` before kickoffs).');
} else {
  throw new Error('usage: nfl-clv.mts <close [--td] | watch | report>');
}
