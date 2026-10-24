"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/lib/wallet";
import { yocto } from "@/lib/odds-math";
import { NotLive, Positions, Ticket, colorOf, left, ms, nearFmt, pct, price, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta } from "../odds/shared";
import "../odds/odds.css";

/* Predict (the Exchange layout Isaac chose): every open market as a tab; for the chosen one, each
   pet's chance over time, a row per pet with Buy and Sell, the ticket and your positions. Shares
   pay 1 NEAR if their pet wins and can be sold back any time before the market closes. */

function Chart({ m, pets, hist }: { m: Market; pets: Record<string, PetMeta>; hist: Array<{ at: number; p: number[] }> }) {
  const [range, setRange] = useState<"1H" | "6H" | "1D" | "All">("All");
  const span = { "1H": 3.6e6, "6H": 2.16e7, "1D": 8.64e7, All: Infinity }[range];
  const pts = hist.filter((h) => Date.now() - h.at <= span);
  const data = pts.length >= 2 ? pts : hist.slice(-2);
  // the chart draws at its real width, so its text stays the same size on a phone as on a desktop
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = width, H = width < 520 ? 230 : 300, padR = width < 520 ? 86 : 120, x0 = data[0]?.at ?? Date.now(), x1 = Math.max(data[data.length - 1]?.at ?? x0 + 1, x0 + 1);
  const top = Math.min(1, Math.max(0.6, ...data.flatMap((d) => d.p)) + 0.05);
  const X = (t: number) => 34 + ((W - padR - 34) * (t - x0)) / (x1 - x0);
  const Y = (v: number) => 10 + (H - 40) * (1 - v / top);
  // name the four front-runners at the line ends; the rows below list everyone
  const ends = m.outcomes.map((_, i) => ({ i, y: Y(data[data.length - 1]?.p[i] ?? 0), v: data[data.length - 1]?.p[i] ?? 0 })).sort((a, b) => b.v - a.v || a.i - b.i).slice(0, 4).sort((a, b) => a.y - b.y);
  let last = -99;
  const stacked = ends.map((e) => { const y = Math.max(e.y, last + 30); last = y; return { ...e, y }; });
  const spill = Math.max(0, (stacked[stacked.length - 1]?.y ?? 0) + 16 - H); // keep the lowest label inside the chart
  const labels = stacked.map((l) => ({ ...l, y: l.y - spill }));
  const grid = [0, 0.2, 0.4, 0.6, 0.8, 1].filter((g) => g <= top);
  return (
    <div className="ko-card ko-chart" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Each pet's chance over time">
        {grid.map((g) => <g key={g}><line x1={34} x2={W - padR + 4} y1={Y(g)} y2={Y(g)} className="ko-grid" /><text x={0} y={Y(g) + 4} className="ko-axis">{Math.round(g * 100)}%</text></g>)}
        {m.outcomes.map((_, i) => <polyline key={i} className="ko-line" points={data.map((d) => `${X(d.at).toFixed(1)},${Y(d.p[i]).toFixed(1)}`).join(" ")} fill="none" stroke={colorOf(i)} strokeWidth={i === 0 ? 3 : 2.2} strokeLinejoin="round" strokeLinecap="round" />)}
        {m.outcomes.map((_, i) => <circle key={i} cx={X(x1)} cy={Y(data[data.length - 1]?.p[i] ?? 0)} r={4.5} fill={colorOf(i)} />)}
        {labels.map((l) => <g key={l.i}><text x={X(x1) + 12} y={l.y - 2} className="ko-endname" fill={colorOf(l.i)}>{pets[m.outcomes[l.i]]?.name ?? `#${m.outcomes[l.i]}`}</text><text x={X(x1) + 12} y={l.y + 14} className="ko-endpct" fill={colorOf(l.i)}>{Math.round(l.v * 100)}%</text></g>)}
      </svg>
      <div className="ko-chart__foot"><span>{nearFmt(yocto(m.volume))} NEAR traded · {m.trades} trades · {m.open ? `closes in ${left(m.close_at)}` : m.status === "open" ? "closed, result on its way" : m.status === "resolved" ? `won by ${pets[m.outcomes[m.winner ?? 0]]?.name}` : "void, refunded"}</span><span className="ko-tabs">{(["1H", "6H", "1D", "All"] as const).map((r) => <button key={r} type="button" className={range === r ? "is-on" : ""} onClick={() => setRange(r)}>{r}</button>)}</span></div>
    </div>
  );
}

export function PredictClient() {
  const { data, error, reload } = useOdds();
  const wallet = useWallet();
  const { positions, reload: reloadPos } = usePositions(wallet.account);
  const open = useMemo(() => (data?.markets ?? []).filter((m) => m.status === "open").sort((a, b) => (a.kind.kind === "tournament" ? -1 : 1) - (b.kind.kind === "tournament" ? -1 : 1) || ms(a.close_at) - ms(b.close_at)), [data]);
  const [sel, setSel] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  useEffect(() => { if (!sel && open[0]) setSel(open[0].id); }, [open, sel]);
  const { data: md, reload: reloadM } = useMarket(sel);
  const m = md?.market ?? open.find((x) => x.id === sel);
  const hist = useHistory(m, md?.trades ?? []);
  const pets = data?.pets ?? {};
  const done = () => { reload(); reloadM(); reloadPos(); };

  if (error) return <div className="ko-card ko-note">{error}</div>;
  if (!data) return <div className="ko-card ko-note">Reading the markets…</div>;
  if (!data.live) return <NotLive />;

  const pos = m ? positions.find((p) => p.market_id === m.id) : undefined;
  const first = (hist[0]?.p ?? []);
  return (
    <div className="ko-wrap">
      <div className="ko-head">
        <div><span className="ko-eyebrow">Kibble Odds · Predict</span><h1>{m ? title(m, pets) : "No open markets right now"}</h1><p>{m?.kind.kind === "tournament" ? "Shares in the tournament champion. Prices are the crowd’s odds and move all week. Sell any time; the champion’s shares pay 1 NEAR each." : "Shares in the winner of this riddle duel. Sell any time before the bell; the winner’s shares pay 1 NEAR each. Whispers are off and the riddle is sealed at the bell."}</p></div>
        <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict" className="is-on"><b>Predict</b><span>duels and Sunday · pick and sell</span></Link><Link href={m ? `/trade?m=${m.id}&o=${pick}` : "/trade"}><b>Trade</b><span>the same shares, with candles</span></Link><a href="#positions"><b>Mine</b><span>positions and claims</span></a></nav>
      </div>
      {open.length > 1 && <div className="ko-markets">{open.map((x) => <button key={x.id} type="button" className={x.id === sel ? "is-on" : ""} onClick={() => { setSel(x.id); setPick(0); }}><span className="ko-faces">{x.outcomes.slice(0, 3).map((o) => pets[o] && <img key={o} src={pets[o].art} alt="" width={26} height={26} />)}</span><span><b>{title(x, pets)}</b><em>{x.kind.kind === "tournament" ? `Sunday · ${left(x.close_at)}` : `bell in ${left(x.close_at)}`}</em></span></button>)}</div>}
      {!m ? <div className="ko-card ko-note">The next featured duels open six hours before their bells at 12:00 and 18:00 UTC, and the Sunday market opens on Monday.</div> : (
        <div className="ko-grid">
          <div className="ko-col">
            <Chart m={m} pets={pets} hist={hist} />
            <div className="ko-card ko-rows">
              {m.outcomes.map((o, i) => {
                const p = pets[o];
                const change = Math.round((m.prices[i] / 1e6 - (first[i] ?? m.prices[i] / 1e6)) * 100);
                return (
                  <div key={o} className={`ko-row${i === pick ? " is-on" : ""}`} onClick={() => setPick(i)}>
                    <span className="ko-row__pet">{p && <img src={p.art} alt="" width={40} height={40} style={{ boxShadow: `0 0 0 3px ${colorOf(i)}` }} />}<span><b>{p?.name ?? `#${o}`}</b><em>Level {p?.level ?? "?"} · {p ? `${p.wins}–${p.losses}` : ""}</em></span></span>
                    <span className="ko-row__pct">{pct(m.prices[i])}%</span>
                    <span className={`ko-row__chg${change > 0 ? " is-up" : change < 0 ? " is-down" : ""}`}>{change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change)}</span>
                    <span className="ko-row__btns"><button type="button" className="ko-buy" disabled={!m.open} onClick={(e) => { e.stopPropagation(); setPick(i); }}>Buy {price(m.prices[i])}</button><button type="button" className="ko-sell" disabled={!m.open} onClick={(e) => { e.stopPropagation(); setPick(i); }}>Sell {Math.max(0, m.prices[i] / 1e6 - 0.01).toFixed(2)}</button></span>
                  </div>
                );
              })}
            </div>
            <div className="ko-card ko-rules"><span className="ko-lbl">How it resolves</span><span>{m.kind.kind === "duel" ? "From the arena contract’s own record of this duel, read by the odds contract. The riddle is sealed at the bell; a draw, a different riddle, or no result within a day refunds everyone in full." : "From the Sunday tournament’s champion. A champion outside this field, or no result within a week, refunds everyone in full."} The owners of the pets in a duel can’t trade it.</span></div>
          </div>
          <div className="ko-col">
            <Ticket m={m} i={pick} pet={pets[m.outcomes[pick]]} holding={pos ? yocto(pos.shares[pick] ?? "0") : 0} fresh={!pos} onDone={done} />
            <div id="positions"><Positions positions={positions} markets={data.markets} pets={pets} onPick={(id, o) => { setSel(id); setPick(o); }} onDone={done} /></div>
          </div>
        </div>
      )}
    </div>
  );
}
