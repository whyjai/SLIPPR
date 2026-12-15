/**
 * Grade every row of NFL boards (data/research/prop-sheets/nfl-board-*.json), not just the published
 * picks, against ESPN box scores, for checking which board signals predict hits.
 *
 *   OUT=graded.json npx tsx scripts/research/grade-nfl-boards.mts <nfl-board-*.json> ...
 *
 * Each output row is the board row plus actual and hit (1 if the board's side won; pushes skipped).
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- loose ESPN JSON and board rows */
import { readFileSync, writeFileSync } from 'node:fs';
import { nameKey } from '../../lib/research/nflverse';
const base = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const COL: Record<string, [string, string][]> = { receptions: [['receiving', 'REC']], recYds: [['receiving', 'YDS']], targets: [['receiving', 'TGTS']], rushYds: [['rushing', 'YDS']], carries: [['rushing', 'CAR']], passYds: [['passing', 'YDS']], passTd: [['passing', 'TD']], passAtt: [['passing', 'C/ATT']], passCmp: [['passing', 'C/ATT']], rushRecYds: [['rushing', 'YDS'], ['receiving', 'YDS']] };
const out: any[] = [];
for (const f of process.argv.slice(2)) {
  const b = JSON.parse(readFileSync(f, 'utf8'));
  const dates = [...new Set(b.rows.map((r: any) => new Date(r.kickoff).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replaceAll('-', '')))];
  const stats = new Map<string, Map<string, number>>(); // player -> "block|label" -> value
  const played = new Set<string>();
  for (const d of dates) {
    const board = await fetch(`${base}/scoreboard?dates=${d}`).then((r) => r.json());
    for (const ev of board.events ?? []) {
      if (!ev.status?.type?.completed) continue;
      const s = await fetch(`${base}/summary?event=${ev.id}`).then((r) => r.json());
      for (const t of s.boxscore?.players ?? []) for (const blk of t.statistics ?? []) for (const a of blk.athletes ?? []) {
        const k = nameKey(a.athlete?.displayName ?? ''); played.add(k);
        const m = stats.get(k) ?? stats.set(k, new Map()).get(k)!;
        blk.labels.forEach((l: string, i: number) => m.set(`${blk.name}|${l}`, l === 'C/ATT' ? Number(a.stats[i].split('/')[1]) : Number(a.stats[i]) || 0));
        if (blk.name === 'passing') m.set('passing|CMP', Number(a.stats[blk.labels.indexOf('C/ATT')].split('/')[0]));
      }
    }
  }
  for (const r of b.rows) {
    const k = nameKey(r.player), m = stats.get(k);
    if (!played.has(k) || !COL[r.stat]) continue;
    let v = 0;
    for (const [blk, l] of COL[r.stat]) v += m?.get(r.stat === 'passCmp' ? 'passing|CMP' : `${blk}|${l}`) ?? 0;
    if (v === r.line) continue;
    out.push({ board: f.split('/').pop(), ...r, actual: v, hit: (r.side === 'over') === (v > r.line) ? 1 : 0 });
  }
}
writeFileSync(process.env.OUT!, JSON.stringify(out));
console.log(out.length, 'graded rows');
