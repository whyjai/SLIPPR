/**
 * Grade every row of NBA prop boards (scripts/research/nba-board.mts) against box scores, so whole boards
 * (not just the posted picks) can be checked by stat, side and filter.
 *
 *   OUT=graded.json npx tsx scripts/research/grade-nba-boards.mts data/research/prop-sheets/nba-board-*.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { playerGames, seasonFor } from '../../lib/research/hoops-data';
import { nameKey } from '../../lib/research/nhl-data';

type Row = { name: string; stat: string; line: number; side: 'over' | 'under'; [k: string]: unknown };
const out: Array<Row & { board: string; date: string; actual: number | null; hit: boolean | null }> = [];
for (const file of process.argv.slice(2)) {
  const date = file.match(/(\d{4}-\d{2}-\d{2})/)![1];
  const games = await playerGames('nba', seasonFor('nba', new Date(`${date}T12:00:00Z`)));
  const today = games.filter((g) => g.date === date);
  for (const r of JSON.parse(readFileSync(file, 'utf8')) as Row[]) {
    const g = today.find((x) => nameKey(x.name) === nameKey(r.name));
    const actual = !g ? null : r.stat === 'pra' ? g.pts + g.reb + g.ast : Number(g[r.stat as 'pts']);
    const hit = actual == null || !g || !g.min ? null : r.side === 'over' ? actual > r.line : actual < r.line;
    out.push({ ...r, board: file, date, actual, hit });
  }
}
writeFileSync(process.env.OUT ?? 'nba-graded.json', JSON.stringify(out));
console.log(`${out.filter((x) => x.hit != null).length} of ${out.length} rows graded`);
