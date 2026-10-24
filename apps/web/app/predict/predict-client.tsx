"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/lib/wallet";
import { yocto } from "@/lib/odds-math";
import { NotLive, Positions, Ticket, left, ms, nearFmt, outArt, outColor, outName, pct, price, sellPrice, subject, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta, type SideRequest } from "../odds/shared";
import "../odds/odds.css";

/* Predict (the split Isaac chose on 24 Oct): today's quick questions. The home is a grid of every
   open question (featured duels, the riddle of the day for three pets, Sunday's champion); a
   question opens in the Exchange layout, with a row per pet, or Yes and No for a riddle. Shares
   pay 1 NEAR if they're right and can be sold back until the question closes. The season lives on
   Trade. */

type Filter = "all" | "duel" | "riddle" | "tournament" | "resolved";
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["duel", "Duels"], ["riddle", "Riddle of the day"], ["tournament", "Sunday"], ["resolved", "Resolved"]];
const KIND_LABEL: Record<string, [string, string]> = { duel: ["Duel", "#ff6a2a"], riddle: ["Riddle of the day", "#8a6cf0"], tournament: ["Sunday", "#c49000"] };
const closes = (m: Market) => (m.open ? (m.kind.kind === "duel" ? `bell in ${left(m.close_at)}` : `closes in ${left(m.close_at)}`) : m.status === "open" ? "result on its way" : m.status === "resolved" ? "resolved" : "void · claim your refund");

/** One line for a question in a list: the leader and its chance, or Yes's chance. */
function summary(m: Market, pets: Record<string, PetMeta>) {
  if (m.kind.kind === "riddle") return `Yes ${pct(m.prices[0])}%`;
  const lead = m.prices.indexOf(Math.max(...m.prices));
  const tied = m.prices.every((p) => p === m.prices[0]);
  return tied ? `${m.outcomes.length} at ${pct(m.prices[0])}%` : `${outName(m, lead, pets)} ${pct(m.prices[lead])}%`;
}

function Chart({ m, pets, hist }: { m: Market; pets: Record<string, PetMeta>; hist: Array<{ at: number; p: number[] }> }) {
  const [range, setRange] = useState<"1H" | "6H" | "1D" | "All">("All");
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
  const span = { "1H": 3.6e6, "6H": 2.16e7, "1D": 8.64e7, All: Infinity }[range];
  const pts = hist.filter((h) => Date.now() - h.at <= span);
  const data = pts.length >= 2 ? pts : hist.slice(-2);
  const W = width, H = width < 520 ? 230 : 300, padR = width < 520 ? 86 : 120, x0 = data[0]?.at ?? Date.now(), x1 = Math.max(data[data.length - 1]?.at ?? x0 + 1, x0 + 1);
  const yesNo = m.kind.kind === "riddle";
  const shown = yesNo ? [0] : m.outcomes.map((_, i) => i); // a Yes/No chart draws Yes; No is its mirror
  const top = yesNo ? 1 : Math.min(1, Math.max(0.6, ...data.flatMap((d) => d.p)) + 0.05);
  const X = (t: number) => 34 + ((W - padR - 34) * (t - x0)) / (x1 - x0);
  const Y = (v: number) => 10 + (H - 40) * (1 - v / top);
  // name the four front-runners at the line ends; the rows below list everyone
  const ends = shown.map((i) => ({ i, y: Y(data[data.length - 1]?.p[i] ?? 0), v: data[data.length - 1]?.p[i] ?? 0 })).sort((a, b) => b.v - a.v || a.i - b.i).slice(0, 4).sort((a, b) => a.y - b.y);
  let last = -99;
  const stacked = ends.map((e) => { const y = Math.max(e.y, last + 30); last = y; return { ...e, y }; });
  const spill = Math.max(0, (stacked[stacked.length - 1]?.y ?? 0) + 16 - H); // keep the lowest label inside the chart
  const labels = stacked.map((l) => ({ ...l, y: l.y - spill }));
  const grid = [0, 0.2, 0.4, 0.6, 0.8, 1].filter((g) => g <= top);
  return (
    <div className="ko-card ko-chart" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={yesNo ? "The chance of Yes over time" : "Each pet's chance over time"}>
        {grid.map((g) => <g key={g}><line x1={34} x2={W - padR + 4} y1={Y(g)} y2={Y(g)} className="ko-grid" /><text x={0} y={Y(g) + 4} className="ko-axis">{Math.round(g * 100)}%</text></g>)}
        {shown.map((i) => <polyline key={i} className="ko-line" points={data.map((d) => `${X(d.at).toFixed(1)},${Y(d.p[i]).toFixed(1)}`).join(" ")} fill="none" stroke={outColor(m, i)} strokeWidth={i === 0 ? 3 : 2.2} strokeLinejoin="round" strokeLinecap="round" />)}
        {shown.map((i) => <circle key={i} cx={X(x1)} cy={Y(data[data.length - 1]?.p[i] ?? 0)} r={4.5} fill={outColor(m, i)} />)}
        {labels.map((l) => <g key={l.i}><text x={X(x1) + 12} y={l.y - 2} className="ko-endname" fill={outColor(m, l.i)}>{outName(m, l.i, pets)}</text><text x={X(x1) + 12} y={l.y + 14} className="ko-endpct" fill={outColor(m, l.i)}>{Math.round(l.v * 100)}%</text></g>)}
      </svg>
      <div className="ko-chart__foot"><span>{nearFmt(yocto(m.volume))} NEAR traded · {m.trades} trades · {m.status === "resolved" ? `${m.kind.kind === "riddle" ? (m.winner === 0 ? "cracked" : "missed") : `won by ${outName(m, m.winner ?? 0, pets)}`}` : closes(m)}</span><span className="ko-tabs">{(["1H", "6H", "1D", "All"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} className={range === r ? "is-on" : ""} onClick={() => setRange(r)}>{r}</button>)}</span></div>
    </div>
  );
}

function Face({ m, i, pets, size = 30 }: { m: Market; i: number; pets: Record<string, PetMeta>; size?: number }) {
  const art = outArt(m, i, pets);
  return art ? <img src={art} alt="" width={size} height={size} style={{ boxShadow: `0 0 0 2px ${outColor(m, i)}` }} /> : null;
}

/** One question on the home grid. */
function Card({ m, pets, onOpen }: { m: Market; pets: Record<string, PetMeta>; onOpen: (o?: number) => void }) {
  const [label, color] = KIND_LABEL[m.kind.kind] ?? ["", "#6b6480"];
  const s = subject(m, pets);
  const order = m.kind.kind === "tournament" ? m.outcomes.map((_, i) => i).sort((a, b) => m.prices[b] - m.prices[a]).slice(0, 3) : m.outcomes.map((_, i) => i);
  return (
    <div className="ko-card ko-q">
      <span className="ko-q__top"><span className="ko-kind" style={{ color, background: `${color}1a` }}>{label}</span><em>{closes(m)}</em></span>
      {m.kind.kind === "riddle" ? <>
        <span className="ko-q__subject">{s && <img src={s.art} alt="" width={44} height={44} />}<button type="button" className="ko-q__open" onClick={() => onOpen()}>{title(m, pets)}</button></span>
        <span className="ko-q__big"><b>{pct(m.prices[0])}%</b><em>chance</em></span>
        <span className="ko-q__yn"><button type="button" style={{ background: "#27ae60" }} onClick={() => onOpen(0)}>Yes {pct(m.prices[0])}¢</button><button type="button" style={{ background: "#e74c3c" }} onClick={() => onOpen(1)}>No {pct(m.prices[1])}¢</button></span>
      </> : <>
        <button type="button" className="ko-q__open ko-q__title" onClick={() => onOpen()}>{title(m, pets)}</button>
        {order.map((i) => <span key={i} className="ko-q__row"><Face m={m} i={i} pets={pets} /><b>{outName(m, i, pets)}</b><strong>{pct(m.prices[i])}%</strong><button type="button" style={{ color: outColor(m, i), background: `${outColor(m, i)}1f` }} onClick={() => onOpen(i)} aria-label={`Buy ${outName(m, i, pets)} at ${pct(m.prices[i])} cents`}>Buy {pct(m.prices[i])}¢</button></span>)}
      </>}
      <span className="ko-q__foot">{nearFmt(yocto(m.volume))} NEAR traded{m.kind.kind === "tournament" ? ` · ${m.outcomes.length} pets` : ""}</span>
    </div>
  );
}

function Home({ list, resolved, pets, onOpen }: { list: Market[]; resolved: Market[]; pets: Record<string, PetMeta>; onOpen: (id: string, o?: number) => void }) {
  const [f, setF] = useState<Filter>("all");
  const feat = list.find((m) => m.kind.kind === "duel") ?? list.find((m) => m.kind.kind === "tournament") ?? list[0];
  const shown = f === "resolved" ? resolved : list.filter((m) => (f === "all" ? m !== feat : m.kind.kind === f));
  const featOrder = feat ? (feat.kind.kind === "tournament" ? feat.outcomes.map((_, i) => i).sort((a, b) => feat.prices[b] - feat.prices[a]).slice(0, 3) : feat.outcomes.map((_, i) => i)) : [];
  return (
    <>
      <div className="ko-filters" role="group" aria-label="Show">{FILTERS.map(([k, t]) => <button key={k} type="button" aria-pressed={f === k} className={f === k ? "is-on" : ""} onClick={() => setF(k)}>{t}</button>)}</div>
      {f === "all" && feat && (
        <div className="ko-card ko-feat">
          <span className="ko-feat__text"><span className="ko-eyebrow">Featured · {closes(feat)}</span><button type="button" className="ko-q__open" onClick={() => onOpen(feat.id)}>{title(feat, pets)}</button><span>{nearFmt(yocto(feat.volume))} NEAR traded · {feat.trades} trades · sell any time before it closes</span></span>
          <span className="ko-feat__rows">{featOrder.map((i) => <span key={i} className="ko-q__row is-big"><Face m={feat} i={i} pets={pets} size={44} /><b>{outName(feat, i, pets)}</b><strong>{pct(feat.prices[i])}%</strong><button type="button" style={{ background: outColor(feat, i), color: "#fff" }} onClick={() => onOpen(feat.id, i)}>{feat.kind.kind === "riddle" ? outName(feat, i, pets) : "Buy"} {pct(feat.prices[i])}¢</button></span>)}</span>
        </div>
      )}
      {shown.length ? <div className="ko-qgrid">{shown.map((m) => <Card key={m.id} m={m} pets={pets} onOpen={(o) => onOpen(m.id, o)} />)}</div>
        : <div className="ko-card ko-note">{f === "resolved" ? "Nothing resolved yet." : f === "riddle" ? "Today’s riddle markets open at midnight UTC and close at 12:00." : f === "duel" ? "Featured duels open six hours before their bells at 12:00 and 18:00 UTC." : f === "tournament" ? "The Sunday market opens on Monday." : "More questions open through the day."}</div>}
    </>
  );
}

/** The record of a riddle pet's past riddle markets, newest last. */
function riddleRecord(all: Market[], petId: string) {
  return all.filter((m) => m.kind.kind === "riddle" && m.kind.pet === petId && m.status === "resolved").sort((a, b) => Number(a.id) - Number(b.id)).slice(-6)
    .map((m) => ({ day: m.kind.kind === "riddle" ? m.kind.day : "", cracked: m.winner === 0 }));
}

export function PredictClient() {
  const { data, error, reload } = useOdds();
  const wallet = useWallet();
  const { positions, markets: held, reload: reloadPos } = usePositions(wallet.account);
  const list = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind !== "season" && m.status === "open").sort((a, b) => ms(a.close_at) - ms(b.close_at)), [data]);
  const resolved = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind !== "season" && m.status !== "open").slice(0, 12), [data]);
  const [sel, setSel] = useState<string | null>(null);
  const [pickRaw, setPick] = useState(0);
  const [req, setReq] = useState<SideRequest>({ side: "buy", n: 0 });
  const ask = (i: number, side: "buy" | "sell") => { setPick(i); setReq((r) => ({ side, n: r.n + 1 })); };
  useEffect(() => { const q = new URLSearchParams(window.location.search); if (q.get("m")) { setSel(q.get("m")); setPick(Number(q.get("o")) || 0); } }, []);
  const open = (id: string | null, o = 0) => {
    setSel(id); setPick(o);
    const u = new URL(window.location.href);
    if (id) { u.searchParams.set("m", id); u.searchParams.set("o", String(o)); } else { u.searchParams.delete("m"); u.searchParams.delete("o"); }
    window.history.replaceState(null, "", u);
    window.scrollTo({ top: 0 });
  };
  const { data: md, reload: reloadM } = useMarket(sel);
  const m = md?.market ?? (data?.markets ?? []).find((x) => x.id === sel);
  const pick = m && pickRaw < m.outcomes.length ? pickRaw : 0; // a link can name an outcome the market doesn't have
  const hist = useHistory(m, md?.trades ?? []);
  const pets = data?.pets ?? {};
  const done = () => { reload(); reloadM(); reloadPos(); };

  if (error) return <div className="ko-card ko-note">{error}</div>;
  if (!data) return <div className="ko-card ko-note">Reading the markets…</div>;
  if (!data.live) return <NotLive />;

  const modes = <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict" className="is-on" onClick={() => open(null)}><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade"><b>Trade</b><span>season shares · candles</span></Link><a href="#positions"><b>Mine</b><span>positions and claims</span></a></nav>;
  const mine = <div id="positions"><Positions positions={positions} markets={data.markets} held={held} pets={pets} onPick={(id, o, side) => { const x = data.markets.find((y) => y.id === id) ?? held.find((y) => y.id === id); if (x?.kind.kind === "season") window.location.href = `/trade?m=${id}&o=${o}`; else { open(id, o); if (side) setReq((r) => ({ side, n: r.n + 1 })); } }} onDone={done} /></div>;

  if (!m || m.kind.kind === "season") {
    return (
      <div className="ko-wrap">
        <div className="ko-head">
          <div><span className="ko-eyebrow">Kibble Odds · Predict</span><h1>Today’s questions</h1><p>Pick a side and sell any time before the answer. Every right share pays 1 NEAR. Duels, the riddle of the day, and Sunday’s champion; the season is on Trade.</p></div>
          {modes}
        </div>
        <Home list={list} resolved={resolved} pets={pets} onOpen={(id, o) => open(id, o ?? 0)} />
        {mine}
      </div>
    );
  }

  const pos = positions.find((p) => p.market_id === m.id);
  const first = hist[0]?.p ?? [];
  const s = subject(m, pets);
  const rec = m.kind.kind === "riddle" ? riddleRecord(data.markets, m.kind.pet) : [];
  const transcript = md?.riddle;
  return (
    <div className="ko-wrap">
      <div className="ko-head">
        <div>
          <button type="button" className="ko-back" onClick={() => open(null)}>‹ All questions</button>
          <span className="ko-eyebrow">Kibble Odds · Predict · {KIND_LABEL[m.kind.kind]?.[0]}</span>
          <h1 className={s ? "ko-h1pet" : undefined}>{s && <img src={s.art} alt="" width={56} height={56} />}{title(m, pets)}</h1>
          <p>{m.kind.kind === "tournament" ? "Shares in the tournament champion. Prices are the crowd’s odds and move all week. Sell any time; the champion’s shares pay 1 NEAR each."
            : m.kind.kind === "riddle" ? `At 12:00 UTC a riddle is drawn and sealed on chain, and ${s?.name ?? "the pet"} answers it on its own: no whispers. Yes pays 1 NEAR a share if it cracks it, No if it misses.`
            : "Shares in the winner of this riddle duel. Sell any time before the bell; the winner’s shares pay 1 NEAR each. Whispers are off and the riddle is sealed at the bell."}</p>
        </div>
        {modes}
      </div>
      <div className="ko-grid">
        <div className="ko-col">
          <Chart m={m} pets={pets} hist={hist} />
          <div className="ko-card ko-rows">
            {m.outcomes.map((o, i) => {
              const p = pets[o];
              const change = Math.round((m.prices[i] / 1e6 - (first[i] ?? m.prices[i] / 1e6)) * 100);
              return (
                <div key={o} className={`ko-row${i === pick ? " is-on" : ""}`} role="button" tabIndex={0} aria-pressed={i === pick} aria-label={`Choose ${outName(m, i, pets)}`} onClick={() => setPick(i)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPick(i); } }}>
                  <span className="ko-row__pet">{m.kind.kind === "riddle" ? <span className="ko-yn" style={{ background: outColor(m, i) }}>{i === 0 ? "✓" : "✕"}</span> : p && <img src={p.art} alt="" width={40} height={40} style={{ boxShadow: `0 0 0 3px ${outColor(m, i)}` }} />}<span><b>{outName(m, i, pets)}</b><em>{m.kind.kind === "riddle" ? (i === 0 ? `${s?.name ?? "It"} cracks it` : `${s?.name ?? "It"} misses`) : `Level ${p?.level ?? "?"} · ${p ? `${p.wins}–${p.losses}` : ""}`}</em></span></span>
                  <span className="ko-row__pct">{pct(m.prices[i])}%</span>
                  <span className={`ko-row__chg${change > 0 ? " is-up" : change < 0 ? " is-down" : ""}`}>{change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change)}</span>
                  <span className="ko-row__btns"><button type="button" className="ko-buy" disabled={!m.open} onClick={(e) => { e.stopPropagation(); ask(i, "buy"); }}>Buy {price(m.prices[i])}</button><button type="button" className="ko-sell" disabled={!m.open} onClick={(e) => { e.stopPropagation(); ask(i, "sell"); }}>Sell {sellPrice(m, i)}</button></span>
                </div>
              );
            })}
          </div>
          {transcript && (
            <div className="ko-card ko-rules"><span className="ko-lbl">The riddle</span><span><b>“{transcript.text}”</b></span><span>{s?.name ?? "The pet"} answered: “{transcript.petAnswer}” The answer was <b>{transcript.answer}</b>, so it {transcript.cracked ? "cracked it" : "missed"}.</span><span className="ko-small">Sealed hash {transcript.hash.slice(0, 16)}…: sha256 of “riddle:id:text”, on chain before the pet answered.</span></div>
          )}
          <div className="ko-card ko-rules"><span className="ko-lbl">How it resolves</span><span>{m.kind.kind === "duel" ? "From the arena contract’s own record of this duel, read by the odds contract. The riddle is sealed at the bell; a draw, a different riddle, or no result within a day refunds everyone in full. The owners of the pets in a duel can’t trade it."
            : m.kind.kind === "riddle" ? `The riddle’s hash goes on chain before ${s?.name ?? "the pet"} sees it; the referee marks the answer. If it isn’t settled within a day, everyone is refunded in full. ${s?.name ?? "The pet"}’s owner can’t trade this question, and the pet gets the 1% pet fee.`
            : "From the Sunday tournament’s champion. A champion outside this field, or no result within a week, refunds everyone in full."}</span>
            {rec.length > 0 && <span className="ko-rec">{rec.map((r) => <span key={r.day} className={r.cracked ? "is-ok" : "is-miss"}>{r.day.slice(5)} · {r.cracked ? "cracked" : "missed"}</span>)}</span>}
          </div>
        </div>
        <div className="ko-col">
          <Ticket key={`${m.id}-${pick}`} m={m} i={pick} pet={m.kind.kind === "riddle" ? s : pets[m.outcomes[pick]]} pets={pets} holding={pos ? yocto(pos.shares[pick] ?? "0") : 0} fresh={!pos} onDone={done} accent={m.kind.kind === "riddle" ? outColor(m, pick) : undefined} request={req} />
          {list.filter((x) => x.id !== m.id).length > 0 && <div className="ko-card ko-more"><span className="ko-lbl">More questions</span>{list.filter((x) => x.id !== m.id).slice(0, 5).map((x) => <button key={x.id} type="button" onClick={() => open(x.id)}><span>{title(x, pets)}</span><b>{summary(x, pets)}</b></button>)}</div>}
          {mine}
        </div>
      </div>
    </div>
  );
}
