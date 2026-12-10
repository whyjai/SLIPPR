/* eslint-disable */
// SLIPPR NBA report pages for the Telegram channel, 1080x1350, each from JSON inputs. Run from the repo root (fonts).
//   games: preds.json [{time, away, home, wpA, wpH, hs, tot, sa, sh}] (Pinnacle no-vig; hs = home spread),
//          inj.json {TEAM: [[out...], [day-to-day...]]}, optional notes.json {"AWAY@HOME": "edge note"}
//   props: props.json {title?, section?, leansTitle?, sub, top: [{name, tag, pick, price, over, facts[], risk}], leans: [{name, pick, price, over, why}], parlay?: {title, note}}
//   money: a kalshi-flow-*.json (scripts/research/kalshi-flow.mts) and notes.json [{g, t, d}]
//
//   npx tsx scripts/research/nba-report-graphic.tsx games <preds.json> <inj.json> <out.png> <kicker> <stamp> [notes.json]
//   npx tsx scripts/research/nba-report-graphic.tsx props <props.json> <out.png> <kicker> <stamp>
//   npx tsx scripts/research/nba-report-graphic.tsx money <kalshi-flow.json> <notes.json> <out.png> <kicker> <stamp>
import { readFileSync, writeFileSync } from 'node:fs';
import React from 'react';
import { ImageResponse } from 'next/og';
const FONT = (f: string) => readFileSync(`${process.cwd()}/assets/fonts/${f}`);
const fonts = [500, 600, 700, 800].map((w) => ({ name: 'Geist', data: FONT(`Geist-${w}.ttf`), weight: w as 500, style: 'normal' as const }))
  .concat([500, 600].map((w) => ({ name: 'Geist Mono', data: FONT(`GeistMono-${w}.ttf`), weight: w as 500, style: 'normal' as const })));
const BG = '#070709', FG = '#fafafa', MUTED = '#a1a1aa', DIM = '#71717a', GREEN = '#34d399', SKY = '#7dd3fc', AMBER = '#fcd34d';
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const [mode, ...a] = process.argv.slice(2);

function Frame({ kicker, title, sub, stamp, children }: any) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: 1080, height: 1350, background: BG, backgroundImage: 'radial-gradient(ellipse at top, rgba(16,185,129,0.16), transparent 55%)', color: FG, fontFamily: 'Geist', padding: '50px 56px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{ display: 'flex', width: 44, height: 44, borderRadius: 12, background: 'linear-gradient(180deg,#34d399,#059669)', alignItems: 'center', justifyContent: 'center', fontSize: 25, fontWeight: 800, color: '#022c22' }}>S</div>
        <span style={{ fontSize: 27, fontWeight: 800, letterSpacing: 1 }}>SLIPPR</span>
      </div>
      <span style={{ marginTop: 28, fontSize: 20, fontWeight: 600, color: GREEN, letterSpacing: 3 }}>{kicker}</span>
      <span style={{ marginTop: 6, fontSize: 50, fontWeight: 800, lineHeight: 1.05 }}>{title}</span>
      <span style={{ marginTop: 10, fontSize: 18, color: MUTED, lineHeight: 1.4 }}>{sub}</span>
      {children}
      <div style={{ display: 'flex', flex: 1 }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 14, fontSize: 16, color: DIM }}>
        <span>{`Research, not betting advice · ${stamp}`}</span>
        <span>slippr.vercel.app</span>
      </div>
    </div>
  );
}
const Note = ({ g, t, d }: any) => (
  <div style={{ display: 'flex', flexDirection: 'column', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
    <div style={{ display: 'flex' }}><span style={{ display: 'flex', width: 160, fontSize: 21, fontWeight: 800 }}>{g}</span><span style={{ fontSize: 21, fontWeight: 700, color: GREEN }}>{t}</span></div>
    <span style={{ fontSize: 17, color: MUTED, marginLeft: 160 }}>{d}</span>
  </div>
);

const TEAM: Record<string, string> = {
  'Atlanta Hawks': 'ATL', 'Boston Celtics': 'BOS', 'Brooklyn Nets': 'BKN', 'Charlotte Hornets': 'CHA', 'Chicago Bulls': 'CHI', 'Cleveland Cavaliers': 'CLE', 'Dallas Mavericks': 'DAL', 'Denver Nuggets': 'DEN', 'Detroit Pistons': 'DET', 'Golden State Warriors': 'GS', 'Houston Rockets': 'HOU', 'Indiana Pacers': 'IND', 'Los Angeles Clippers': 'LAC', 'Los Angeles Lakers': 'LAL', 'Memphis Grizzlies': 'MEM', 'Miami Heat': 'MIA', 'Milwaukee Bucks': 'MIL', 'Minnesota Timberwolves': 'MIN', 'New Orleans Pelicans': 'NO', 'New York Knicks': 'NY', 'Oklahoma City Thunder': 'OKC', 'Orlando Magic': 'ORL', 'Philadelphia 76ers': 'PHI', 'Phoenix Suns': 'PHX', 'Portland Trail Blazers': 'POR', 'Sacramento Kings': 'SAC', 'San Antonio Spurs': 'SA', 'Toronto Raptors': 'TOR', 'Utah Jazz': 'UTAH', 'Washington Wizards': 'WSH',
};

let page: any, out: string;
if (mode === 'games') {
  const [predsP, injP, o, kicker, stamp, notesP] = a; out = o;
  const P = J(predsP), INJ = J(injP), NOTE: Record<string, string> = notesP ? J(notesP) : {};
  const Team = ({ t }: any) => {
    const [o2, dtd] = INJ[t] ?? [[], []];
    return (
      <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 4 }}>
        <span style={{ display: 'flex', width: 70, fontSize: 18, fontWeight: 800 }}>{t}</span>
        <span style={{ display: 'flex', flex: 1, fontSize: 18, color: MUTED, lineHeight: 1.3 }}>{(o2.length ? `OUT: ${o2.join(', ')}` : 'No one out') + (dtd.length ? `  ·  GTD: ${dtd.join(', ')}` : '')}</span>
      </div>
    );
  };
  const Game = ({ r }: any) => {
    const x = TEAM[r.away] ?? r.away, h = TEAM[r.home] ?? r.home;
    const fav = r.wpH >= r.wpA ? h : x, wp = Math.max(r.wpH, r.wpA), spr = Math.abs(r.hs), note = NOTE[`${x}@${h}`];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', padding: '18px 24px', marginTop: 14, borderRadius: 16, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ display: 'flex', alignItems: 'baseline' }}>
          <span style={{ display: 'flex', width: 300, fontSize: 32, fontWeight: 800 }}>{`${x} @ ${h}`}</span>
          <span style={{ display: 'flex', flex: 1, fontFamily: 'Geist Mono', fontSize: 20, color: DIM }}>{`${r.time} PM ET`}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 8 }}>
          <span style={{ display: 'flex', width: 300, fontSize: 26, fontWeight: 800, color: GREEN }}>{`${fav} wins · ${wp}%`}</span>
          <span style={{ display: 'flex', width: 220, fontSize: 24, fontWeight: 700 }}>{`${fav} -${spr}`}</span>
          <span style={{ display: 'flex', flex: 1, justifyContent: 'flex-end', fontFamily: 'Geist Mono', fontSize: 22, color: SKY }}>{`O/U ${r.tot}`}</span>
        </div>
        <span style={{ fontSize: 19, color: FG, marginTop: 6 }}>{`Projected score: ${x} ${r.sa}, ${h} ${r.sh}`}</span>
        {note ? <span style={{ fontSize: 18, color: AMBER, marginTop: 4, fontWeight: 700 }}>{note}</span> : null}
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.06)' }}><Team t={x} /><Team t={h} /></div>
      </div>
    );
  };
  page = (
    <Frame kicker={kicker} title="Winner, spread, total and who's out" stamp={stamp}
      sub="Win odds, spread and total come from the sharpest market (Pinnacle, vig removed) and already count tonight's injuries. Projected score = total and spread split. GTD = day-to-day: recheck before lock.">
      {P.map((r: any, i: number) => <Game key={i} r={r} />)}
    </Frame>
  );
} else if (mode === 'props') {
  const [propsP, o, kicker, stamp] = a; out = o;
  const D = J(propsP); // { sub, top: Play[], leans: Lean[], parlay?: {title, note} }
  const Card = ({ p, i }: any) => (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '12px 24px', borderRadius: 16, background: 'rgba(52,211,153,0.06)', border: '1px solid rgba(52,211,153,0.4)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline' }}>
        <span style={{ display: 'flex', width: 34, fontFamily: 'Geist Mono', fontSize: 20, color: DIM }}>{`${i}`}</span>
        <div style={{ display: 'flex', flexDirection: 'column', width: 330 }}>
          <span style={{ fontSize: 30, fontWeight: 800 }}>{p.name}</span>
          <span style={{ fontSize: 16, color: DIM }}>{p.tag}</span>
        </div>
        <span style={{ display: 'flex', flex: 1, fontSize: 27, fontWeight: 800, color: p.over ? GREEN : SKY }}>{p.pick}</span>
        <span style={{ fontFamily: 'Geist Mono', fontSize: 24 }}>{p.price}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 10, marginLeft: 34 }}>
        {p.facts.map((f: string, j: number) => <span key={j} style={{ fontSize: 19, color: j === 0 ? FG : MUTED, lineHeight: 1.3 }}>{`+ ${f}`}</span>)}
        <span style={{ fontSize: 18, color: AMBER, lineHeight: 1.3 }}>{`Risk: ${p.risk}`}</span>
      </div>
    </div>
  );
  const Row = ({ l }: any) => (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '9px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline' }}>
        <span style={{ display: 'flex', width: 260, fontSize: 22, fontWeight: 700 }}>{l.name}</span>
        <span style={{ display: 'flex', flex: 1, fontSize: 22, fontWeight: 800, color: l.over ? GREEN : SKY }}>{l.pick}</span>
        <span style={{ fontFamily: 'Geist Mono', fontSize: 20 }}>{l.price}</span>
      </div>
      <span style={{ fontSize: 16, color: MUTED, marginTop: 2 }}>{l.why}</span>
    </div>
  );
  page = (
    <Frame kicker={kicker} title={D.title ?? "Tonight's top props"} sub={D.sub} stamp={stamp}>
      <span style={{ marginTop: 20, fontSize: 18, fontWeight: 700, color: GREEN, letterSpacing: 2 }}>{D.section ?? 'TOP PLAYS'}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>{D.top.map((p: any, i: number) => <Card key={i} p={p} i={i + 1} />)}</div>
      {D.leans?.length ? <span style={{ marginTop: 14, fontSize: 18, fontWeight: 700, color: AMBER, letterSpacing: 2 }}>{D.leansTitle ?? 'LEANS'}</span> : null}
      {D.leans?.length ? <div style={{ display: 'flex', flexDirection: 'column', marginTop: 2 }}>{D.leans.map((l: any, i: number) => <Row key={i} l={l} />)}</div> : null}
      {D.parlay ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 16, padding: '12px 22px', borderRadius: 14, border: '1px solid rgba(125,211,252,0.4)', background: 'rgba(125,211,252,0.06)' }}>
          <span style={{ fontSize: 17, fontWeight: 700, color: SKY, letterSpacing: 2 }}>ONE PARLAY THAT PASSES OUR RULES</span>
          <span style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{D.parlay.title}</span>
          <span style={{ fontSize: 16, color: MUTED, marginTop: 2 }}>{D.parlay.note}</span>
        </div>
      ) : null}
    </Frame>
  );
} else if (mode === 'money') {
  const [flowP, notesP, o, kicker, stamp] = a; out = o;
  const rows = J(flowP).markets, notes = J(notesP);
  const fmt = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : `$${Math.round(n / 1000)}k`);
  const pct = (x: number, y: number) => (x + y ? Math.round((100 * x) / (x + y)) : 0);
  const games = new Map<string, any>();
  for (const r of rows.filter((x: any) => x.kind === 'game')) {
    const team = r.ticker.split('-').pop(), opp = r.game.replace(team, '');
    const g = games.get(r.game) ?? { matched: 0, order: [] as string[], t: {} as any };
    const add = (t: string, x: number, b: number) => { if (!g.t[t]) { g.t[t] = { $: 0, big: 0 }; } g.t[t].$ += x; g.t[t].big += b; };
    add(team, r.yes$, r.bigYes$); add(opp, r.no$, r.bigNo$); g.matched += r.contracts; games.set(r.game, g);
  }
  const ML = ({ id, g }: any) => {
    const away = Object.keys(g.t).find((t) => id.startsWith(t))!, home = Object.keys(g.t).find((t) => t !== away)!;
    const x = g.t[away], h = g.t[home], pa = pct(x.$, h.$), ba = pct(x.big, h.big), bl = ba >= 50 ? away : home, bp = Math.max(ba, 100 - ba);
    return (
      <div style={{ display: 'flex', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
        <span style={{ display: 'flex', width: 190, fontSize: 23, fontWeight: 800 }}>{`${away} @ ${home}`}</span>
        <span style={{ display: 'flex', width: 120, fontFamily: 'Geist Mono', fontSize: 20, color: MUTED }}>{fmt(g.matched)}</span>
        <div style={{ display: 'flex', width: 300, height: 26, borderRadius: 6, overflow: 'hidden', background: 'rgba(125,211,252,0.25)' }}>
          <div style={{ display: 'flex', width: `${pa}%`, background: 'rgba(52,211,153,0.75)', alignItems: 'center', paddingLeft: 8, fontSize: 16, fontWeight: 700, color: '#022c22' }}>{pa >= 27 ? `${away} ${pa}%` : ''}</div>
          <div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingRight: 8, fontSize: 16, fontWeight: 700 }}>{100 - pa >= 27 ? `${home} ${100 - pa}%` : ''}</div>
        </div>
        <span style={{ display: 'flex', flex: 1, justifyContent: 'flex-end', fontSize: 19, fontWeight: 700, color: bp >= 75 ? AMBER : MUTED }}>{`Big $: ${bl} ${bp}% (${fmt(x.big + h.big)})`}</span>
      </div>
    );
  };
  page = (
    <Frame kicker={kicker} title="Real money on Kalshi" stamp={stamp}
      sub="Every trade on Kalshi's markets for these games. Bar = moneyline dollars from traders who took a side at market price. Big $ = trades of $500+, the closest thing to sharp money.">
      <span style={{ marginTop: 16, fontSize: 17, fontWeight: 700, color: GREEN, letterSpacing: 2 }}>MONEYLINE · $ TRADED · SPLIT</span>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 4 }}>{[...games].filter(([, g]) => Object.keys(g.t).length === 2).map(([id, g]) => <ML key={id} id={id} g={g} />)}</div>
      <span style={{ marginTop: 18, fontSize: 17, fontWeight: 700, color: AMBER, letterSpacing: 2 }}>WHAT STANDS OUT</span>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 2 }}>{notes.map((n: any, i: number) => <Note key={i} {...n} />)}</div>
    </Frame>
  );
} else throw new Error('mode: games | props | money');

(async () => {
  writeFileSync(out!, Buffer.from(await new ImageResponse(page, { width: 1080, height: 1350, fonts }).arrayBuffer()));
  console.log(out!);
})();
