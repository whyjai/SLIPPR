/**
 * Render graded slips (from data/research/slips/track.json, written by grade-slips.mts) as a 1080x1350
 * results card: each slip's legs with the final stat and hit / miss.
 *
 *   npx tsx scripts/research/results-graphic.tsx <out.png> "<date label>" "<title>" <slip id>[,<star id>][=<label>] ...
 *
 * A singles card shows hits and units; a parlay shows won / lost and its price. "id,starId" marks the
 * legs of the first slip that also appear in the second (e.g. confirmed props, marking the best bets).
 */
/* eslint-disable */
import React from 'react';
import { readFileSync, writeFileSync } from 'node:fs';
import { ImageResponse } from 'next/og';

const [OUT, DATE_LABEL, TITLE, ...SPECS] = process.argv.slice(2);
if (!OUT || !SPECS.length) throw new Error('usage: results-graphic.tsx <out.png> "<date label>" "<title>" <slip id>[,<star id>] ...');
const track = JSON.parse(readFileSync('data/research/slips/track.json', 'utf8'));
type Leg = { player: string; game: string; stat: string; label?: string; side: string; line: number; actual: number | null; result: string };
type Graded = { id: string; title: string; multiplier: number; result: string; legs: Leg[] };
const graded = new Map<string, Graded>(track.graded.map((g: Graded) => [g.id, g]));
const cards = new Map<string, { settled: number; hit: number; units: number }>(track.singlesCards.map((c: any) => [c.id, c]));
const FONT = (f: string) => readFileSync(`${process.cwd()}/assets/fonts/${f}`);
const fonts = [500, 600, 700, 800].map((w) => ({ name: 'Geist', data: FONT(`Geist-${w}.ttf`), weight: w as 500, style: 'normal' as const }))
  .concat([500, 600].map((w) => ({ name: 'Geist Mono', data: FONT(`GeistMono-${w}.ttf`), weight: w as 500, style: 'normal' as const })));
const BG = '#070709', FG = '#fafafa', MUTED = '#a1a1aa', DIM = '#71717a', GREEN = '#34d399', RED = '#f87171', AMBER = '#fbbf24';
const LABEL: Record<string, string> = { anytimeTd: 'Anytime TD', rushYds: 'Rush Yds', recYds: 'Rec Yds', receptions: 'Receptions', carries: 'Carries', passYds: 'Pass Yds', passTd: 'Pass TD', passAtt: 'Pass Att', targets: 'Targets', tackAst: 'Tackles+Ast', solo: 'Solo Tackles', sacks: 'Sacks' };
const legKey = (l: Leg) => `${l.player}|${l.stat}|${l.side}|${l.line}`;

const sections = SPECS.map((spec) => {
  const [ids, label] = spec.split('=');
  const [id, starId] = ids.split(',');
  const g = graded.get(id);
  if (!g) throw new Error(`${id} not in track.json (run grade-slips.mts)`);
  const stars = new Set((starId ? graded.get(starId)?.legs ?? [] : []).map(legKey));
  return { g, label: label ?? g.title.replace(/^NFL /, '').replace(/ \(.*$/, ''), stars, card: cards.get(id), starCard: starId ? cards.get(starId) : undefined };
});
const rows = sections.reduce((a, s) => a + s.g.legs.length + 2, 0);
const ROW = rows > 18 ? 44 : rows > 14 ? 50 : 58;
const fs = ROW >= 58 ? 26 : ROW >= 50 ? 23 : 21;
const units = (u: number) => `${u >= 0 ? '+' : ''}${u.toFixed(2)}u`;

const headline = (s: (typeof sections)[number]) => {
  if (s.card) {
    return { text: `${s.card.hit}/${s.card.settled} hit · ${units(s.card.units)}`, color: s.card.units >= 0 ? GREEN : RED };
  }
  const r = s.g.result;
  return { text: r === 'won' ? `WON · ${s.g.multiplier}x` : r === 'lost' ? `LOST · ${s.g.multiplier}x` : 'PENDING', color: r === 'won' ? GREEN : r === 'lost' ? RED : AMBER };
};

const el = (
  <div style={{ display: 'flex', flexDirection: 'column', width: 1080, height: 1350, background: BG, backgroundImage: 'radial-gradient(ellipse at top, rgba(16,185,129,0.16), transparent 55%)', color: FG, fontFamily: 'Geist', padding: '52px 60px 40px' }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{ display: 'flex', width: 46, height: 46, borderRadius: 12, background: 'linear-gradient(180deg,#34d399,#059669)', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800, color: '#022c22' }}>S</div>
        <span style={{ fontSize: 28, fontWeight: 800, letterSpacing: 1 }}>SLIPPR</span>
      </div>
      <span style={{ fontFamily: 'Geist Mono', fontSize: 20, color: DIM }}>{`${DATE_LABEL} · RESULTS`}</span>
    </div>
    <span style={{ marginTop: 30, fontSize: 52, fontWeight: 800 }}>{TITLE}</span>
    {sections.map((s) => {
      const h = headline(s);
      return (
        <div key={s.g.id} style={{ display: 'flex', flexDirection: 'column', marginTop: 26 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderBottom: '1px solid #27272a', paddingBottom: 8 }}>
            <span style={{ display: 'flex', flex: 1, fontSize: fs, fontWeight: 700, color: MUTED }}>{s.label}</span>
            <span style={{ display: 'flex', fontSize: fs, fontWeight: 800, color: h.color }}>{h.text}</span>
          </div>
          {s.starCard ? <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, fontSize: fs - 4, color: MUTED }}><div style={{ display: 'flex', width: 12, height: 12, borderRadius: 6, background: AMBER }} />{`Best bets ${s.starCard.hit}/${s.starCard.settled} hit · ${units(s.starCard.units)}`}</div> : null}
          {s.g.legs.map((l) => {
            const c = l.result === 'hit' ? GREEN : l.result === 'miss' ? RED : AMBER;
            const what = l.stat === 'anytimeTd' ? 'Anytime TD' : `${l.side === 'over' ? 'Over' : 'Under'} ${l.line} ${LABEL[l.stat] ?? l.label ?? l.stat}`;
            const got = l.actual == null ? '—' : l.stat === 'anytimeTd' ? (l.actual > 0 ? `${l.actual} TD` : 'no TD') : String(l.actual);
            return (
              <div key={legKey(l)} style={{ display: 'flex', alignItems: 'center', height: ROW, borderBottom: '1px solid #18181b' }}>
                <span style={{ display: 'flex', width: 34, alignItems: 'center' }}>{s.stars.has(legKey(l)) ? <div style={{ display: 'flex', width: 14, height: 14, borderRadius: 7, background: AMBER }} /> : null}</span>
                <span style={{ display: 'flex', flex: 1, fontSize: fs, fontWeight: 600 }}>{l.player}</span>
                <span style={{ display: 'flex', width: 330, fontSize: fs - 2, color: MUTED }}>{what}</span>
                <span style={{ display: 'flex', width: 110, justifyContent: 'flex-end', fontFamily: 'Geist Mono', fontSize: fs - 2 }}>{got}</span>
                <span style={{ display: 'flex', width: 90, justifyContent: 'flex-end', fontSize: fs - 2, fontWeight: 800, color: c }}>{l.result === 'hit' ? 'HIT' : l.result === 'miss' ? 'MISS' : 'TBD'}</span>
              </div>
            );
          })}
        </div>
      );
    })}
    <span style={{ marginTop: 'auto', fontSize: 19, color: DIM }}>{`Graded from official box scores.${sections.some((s) => s.starCard) ? ' Amber dot = best bet.' : ''}${sections.some((s) => s.card) ? ' Units: 1 unit risked per single at the posted price.' : ' Parlays show their payout multiple.'}`}</span>
  </div>
);

new ImageResponse(el, { width: 1080, height: 1350, fonts }).arrayBuffer().then((b) => { writeFileSync(OUT, Buffer.from(b)); console.log(`wrote ${OUT}`); });
