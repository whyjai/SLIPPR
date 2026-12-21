/**
 * Track tonight's NBA cards (lib/research/nba-tiers.ts) as singles cards for grade-slips.mts:
 * data/research/slips/{date}-nba-top.json (the plays we post) and {date}-nba-paper.json (points, rebounds and
 * threes unders that qualified: tracked, not posted). Prints the top plays to put on the graphic.
 *
 *   npx tsx scripts/research/nba-track-tiers.mts <nba-board-YYYY-MM-DD.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { nbaTiers, type NbaRow } from '../../lib/research/nba-tiers';

const FILE = process.argv[2];
if (!FILE) throw new Error('usage: nba-track-tiers.mts <nba-board-YYYY-MM-DD.json>');
const date = FILE.match(/(\d{4}-\d{2}-\d{2})/)![1];
const { top, paper } = nbaTiers(JSON.parse(readFileSync(FILE, 'utf8')) as NbaRow[]);

const toLeg = (r: NbaRow) => ({
  sport: 'NBA', game: r.game, gameDate: date, player: r.name, team: r.team, stat: r.stat, side: r.side, line: r.line,
  ours: Math.round(r.blend * 1000) / 1000, price: r.price, book: r.book, ev: r.ev, l10: r.l10, l5avg: r.l5avg,
});
function track(id: string, title: string, rows: NbaRow[]) {
  const path = `data/research/slips/${id}.json`;
  writeFileSync(path, JSON.stringify({ id, title, createdAt: new Date().toISOString(), board: FILE, payout: { type: 'singles', multiplier: 0 }, combined: { ours: 0 }, legs: rows.map(toLeg) }, null, 1));
  console.log(`${path}: ${rows.length} legs`);
  for (const r of rows) console.log(`  ${r.name} ${r.side} ${r.line} ${r.stat} · ${r.book} ${r.price} · EV ${(100 * r.ev).toFixed(1)}% · L10 ${r.l10} · L5 ${r.l5avg}`);
}
if (top.length) track(`${date}-nba-top`, `NBA ${date} top plays (assists, threes overs), singles`, top);
else console.log('no publishable NBA plays tonight (assists / threes overs): post game lines and money flow only');
if (paper.length) track(`${date}-nba-paper`, `NBA ${date} points / rebounds / threes unders, paper only (unpublished), singles`, paper);
