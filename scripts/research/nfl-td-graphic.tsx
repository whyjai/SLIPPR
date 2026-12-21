/**
 * Render the week's anytime-TD slips (tracked by `nfl-td.mts --track`), or prop parlays (any slip whose
 * legs aren't all anytime TDs; an optional `name` field labels each), as one 1080x1350 card: each slip's
 * book and price, its legs with each player's chance, and the realistic hit rate.
 *
 *   npx tsx scripts/research/nfl-td-graphic.tsx <out.png> "<week label>" <slip.json> ...
 */
/* eslint-disable */
import React from 'react';
import { readFileSync, writeFileSync } from 'node:fs';
import { ImageResponse } from 'next/og';
import { BOOK_NAME } from '../../lib/research/nfl-pinnacle';

const [OUT, WEEK, ...FILES] = process.argv.slice(2);
if (!OUT || !FILES.length) throw new Error('usage: nfl-td-graphic.tsx <out.png> "<week label>" <slip.json> ...');
type Leg = { game: string; kickoff: string; player: string; team: string; ours: number; price: number; book: string; stat: string; side: string; line: number };
type Slip = { id: string; name?: string; payout: { multiplier: number }; combined: { ours: number }; legs: Leg[] };
const slips = FILES.map((f) => JSON.parse(readFileSync(f, 'utf8')) as Slip);
const FONT = (f: string) => readFileSync(`${process.cwd()}/assets/fonts/${f}`);
const fonts = [500, 600, 700, 800].map((w) => ({ name: 'Geist', data: FONT(`Geist-${w}.ttf`), weight: w as 500, style: 'normal' as const }))
  .concat([500, 600].map((w) => ({ name: 'Geist Mono', data: FONT(`GeistMono-${w}.ttf`), weight: w as 500, style: 'normal' as const })));
const BG = '#070709', FG = '#fafafa', MUTED = '#a1a1aa', DIM = '#71717a', GREEN = '#34d399', AMBER = '#fbbf24';
const am = (p: number) => `${p > 0 ? '+' : ''}${p}`;
const american = (m: number) => (m >= 2 ? `+${Math.round((m - 1) * 100)}` : `${Math.round(-100 / (m - 1))}`);
const NAME: Record<string, string> = { safer: 'Safer', three: 'Three-leg', lotto: 'Lotto' };
const kind = (id: string) => id.split('-').pop()!;
const TD = slips.every((s) => s.legs.every((l) => l.stat === 'anytimeTd'));
const STAT: Record<string, string> = { receptions: 'Rec', recYds: 'Rec Yds', passYds: 'Pass Yds', passTd: 'Pass TD', rushYds: 'Rush Yds', carries: 'Rush Att' };
const pick = (l: Leg) => `${l.side === 'over' ? 'O' : 'U'} ${l.line} ${STAT[l.stat] ?? l.stat}`;
const et = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });

const el = (
  <div style={{ display: 'flex', flexDirection: 'column', width: 1080, height: 1350, background: BG, backgroundImage: 'radial-gradient(ellipse at top, rgba(16,185,129,0.16), transparent 55%)', color: FG, fontFamily: 'Geist', padding: '52px 60px 40px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ display: 'flex', width: 46, height: 46, borderRadius: 12, background: 'linear-gradient(180deg,#34d399,#059669)', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 800, color: '#022c22' }}>S</div>
      <span style={{ fontSize: 28, fontWeight: 800, letterSpacing: 1 }}>SLIPPR</span>
    </div>
    <span style={{ marginTop: 30, fontSize: 20, fontWeight: 700, letterSpacing: 3, color: GREEN }}>{`NFL ${WEEK} · ${TD ? 'ANYTIME TD SLIPS' : 'PROP PARLAYS'}`.toUpperCase()}</span>
    <span style={{ marginTop: 6, fontSize: 52, fontWeight: 800 }}>{TD ? 'Touchdown slips' : 'Parlay picks'}</span>
    <span style={{ marginTop: 10, fontSize: 18, color: MUTED, lineHeight: 1.4 }}>{TD ? "Every leg at one book, one player per game, no player on two slips. Each chance averages our TD model with the book's price. Hit rate is the honest chance the whole slip cashes." : "Every leg at one book, each one a play our model rates above the market. Chance averages our model with the no-vig market. Hit rate is the honest chance the whole slip cashes."}</span>
    {slips.map((s) => (
      <div key={s.id} style={{ display: 'flex', flexDirection: 'column', marginTop: 24, padding: '18px 22px', borderRadius: 16, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: 30, fontWeight: 800 }}>{`${s.name ?? NAME[kind(s.id)] ?? kind(s.id)} · ${BOOK_NAME[s.legs[0].book] ?? s.legs[0].book}`}</span>
          <span style={{ fontFamily: 'Geist Mono', fontSize: 28, color: GREEN }}>{american(s.payout.multiplier)}</span>
        </div>
        <span style={{ fontSize: 19, fontWeight: 700, color: AMBER, marginTop: 4 }}>{`Hits about ${Math.round(100 * s.combined.ours)}% of the time · pays ${s.payout.multiplier}x`}</span>
        {s.legs.map((l) => (
          <div key={l.player} style={{ display: 'flex', alignItems: 'baseline', marginTop: 10, fontSize: 22 }}>
            <span style={{ display: 'flex', flex: 1, fontWeight: 700 }}>{l.player}</span>
            <span style={{ display: 'flex', width: TD ? 300 : 420, fontSize: 17, color: DIM }}>{TD ? `${l.team} · ${l.game} · ${et(l.kickoff)}` : `${pick(l)} · ${l.game} · ${et(l.kickoff)}`}</span>
            <span style={{ display: 'flex', width: 90, justifyContent: 'flex-end', fontFamily: 'Geist Mono', fontSize: 19, color: MUTED }}>{am(l.price)}</span>
            <span style={{ display: 'flex', width: 70, justifyContent: 'flex-end', fontFamily: 'Geist Mono', fontSize: 19 }}>{`${Math.round(100 * l.ours)}%`}</span>
          </div>
        ))}
      </div>
    ))}
    <span style={{ marginTop: 'auto', fontSize: 19, color: DIM }}>Research, not betting advice · every slip tracked win or lose</span>
  </div>
);

new ImageResponse(el, { width: 1080, height: 1350, fonts }).arrayBuffer().then((b) => { writeFileSync(OUT, Buffer.from(b)); console.log(`wrote ${OUT}`); });
