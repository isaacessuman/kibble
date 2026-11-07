"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/lib/wallet";
import { yocto } from "@/lib/odds-math";
import { ReferCard, ODDS, runTx, tradable, PetLink, PetProfileHost, PetSheet, TaleOfTape, brainLine, riddleTally, Activity, AlertCard, FillsTable, NotLive, useFills, type Fill, type Position, NotesCard, ToastHost, Positions, ProposalCard, RevealCard, Rules, Ticket, Timeline, stage, left, ms, nearFmt, outArt, outColor, outName, pct, price, sellPrice, subject, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta, type SideRequest, isDraw } from "../odds/shared";
import { VerifyCard } from "../odds/verify-card";
import "../odds/odds.css";

/* Predict (the split Isaac chose on 24 Oct): today's quick questions. The home is a grid of every
   open question (featured duels, the riddle of the day for three pets, Sunday's champion); a
   question opens in the Exchange layout, with a row per pet, or Yes and No for a riddle. Shares
   pay 1 NEAR if they're right and can be sold back until the question closes. The season lives on
   Trade. */

type Filter = "all" | "duel" | "riddle" | "tournament" | "resolved";
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["duel", "Duels"], ["riddle", "Riddle of the day"], ["tournament", "Sunday"], ["resolved", "Resolved"]];
const KIND_LABEL: Record<string, [string, string]> = { duel: ["Duel", "#ff6a2a"], riddle: ["Riddle of the day", "#8a6cf0"], tournament: ["Sunday", "#7d5c00"] };
const closes = (m: Market) => (tradable(m) ? (m.kind.kind === "duel" ? `bell in ${left(m.close_at)}` : `closes in ${left(m.close_at)}`)
  : m.status === "open" ? (m.guardian_paused ? "paused by the guardian" : m.proposal ? (m.proposal.flagged_by ? "result disputed · under review" : `result proposed · final in ${left(m.final_at ?? m.close_at)}`) : m.open && Date.now() < ms(m.close_at) ? "paused for a clarification" : "closed · result on its way")
  : m.status === "resolved" ? "resolved" : Number(m.trades ?? 0) > 0 ? "void · traders claim refunds" : "void · nobody traded");
/** The proposed answer of a closed market, in words, or null. */
const proposedName = (m: Market, pets: Record<string, PetMeta>) => (m.status === "open" && m.proposal && m.proposal.outcome !== null ? (m.kind.kind === "riddle" ? (m.proposal.outcome === 0 ? "cracked it" : "missed") : outName(m, m.proposal.outcome, pets)) : null);

/** One line for a question in a list: the leader and its chance, or Yes's chance. */
function summary(m: Market, pets: Record<string, PetMeta>) {
  if (m.kind.kind === "riddle") return `Yes ${pct(m.prices[0])}%`;
  const lead = m.prices.indexOf(Math.max(...m.prices));
  const tied = m.prices.every((p) => p === m.prices[0]);
  return tied ? `${m.outcomes.length} at ${pct(m.prices[0])}%` : `${outName(m, lead, pets)} ${pct(m.prices[lead])}%`;
}

function Chart({ m, pets, hist }: { m: Market; pets: Record<string, PetMeta>; hist: Array<{ at: number; p: number[] }> }) {
  const [range, setRange] = useState<"1H" | "6H" | "1D" | "1W" | "All">("All");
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
  const span = { "1H": 3.6e6, "6H": 2.16e7, "1D": 8.64e7, "1W": 6.048e8, All: Infinity }[range];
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
      <div className="ko-chart__foot"><span>{nearFmt(yocto(m.volume))} NEAR traded · {m.trades} trades · {m.status === "resolved" ? `${m.kind.kind === "riddle" ? (m.winner === 0 ? "cracked" : "missed") : `${isDraw(m, m.winner ?? 0) ? "ended in a draw" : `won by ${outName(m, m.winner ?? 0, pets)}`}`}` : closes(m)}</span><span className="ko-tabs">{(["1H", "6H", "1D", "1W", "All"] as const).map((r) => <button key={r} type="button" aria-pressed={range === r} className={range === r ? "is-on" : ""} onClick={() => setRange(r)}>{r}</button>)}</span></div>
    </div>
  );
}

function Face({ m, i, pets, size = 30 }: { m: Market; i: number; pets: Record<string, PetMeta>; size?: number }) {
  const art = outArt(m, i, pets);
  return art ? <img src={art} alt="" width={size} height={size} style={{ boxShadow: `0 0 0 2px ${outColor(m, i)}` }} /> : null;
}

/** One question on the home grid. */
function Card({ m, pets, all, onOpen }: { m: Market; pets: Record<string, PetMeta>; all: Market[]; onOpen: (o?: number) => void }) {
  const [label, color] = KIND_LABEL[m.kind.kind] ?? ["", "#6b6480"];
  const s = subject(m, pets);
  const order = m.kind.kind === "tournament" ? m.outcomes.map((_, i) => i).sort((a, b) => m.prices[b] - m.prices[a]).slice(0, 3) : m.outcomes.map((_, i) => i);
  return (
    <div className="ko-card ko-q">
      <span className="ko-q__top"><span className="ko-kind" style={{ color: `color-mix(in srgb, ${color} 58%, #1f1a2e)`, background: `${color}1a` }}>{label}</span><em>{closes(m)}</em></span>
      {m.kind.kind === "riddle" ? <>
        <span className="ko-q__subject">{s && <PetLink id={s.id} pets={pets} m={m}><img src={s.art} alt="" width={44} height={44} /></PetLink>}<span className="ko-q__name"><button type="button" className="ko-q__open" onClick={() => onOpen()}>{title(m, pets)}</button>{s && <em>{brainLine(s)}{s.personality ? ` · ${s.personality.toLowerCase()}` : ""}{(() => { const t = riddleTally(all, s.id); return t.played ? ` · cracked ${t.cracked} of ${t.played}` : ""; })()}</em>}</span></span>
        <span className="ko-q__big"><b>{pct(m.prices[0])}%</b><em>chance</em></span>
        {tradable(m) ? <span className="ko-q__yn"><button type="button" style={{ background: "#1e8449" }} onClick={() => onOpen(0)}>Yes {pct(m.prices[0])}¢</button><button type="button" style={{ background: "#c0392b" }} onClick={() => onOpen(1)}>No {pct(m.prices[1])}¢</button></span>
          : <span className="ko-q__yn"><button type="button" className="ko-q__view" onClick={() => onOpen()}>{proposedName(m, pets) ? `Proposed: ${proposedName(m, pets)} · view` : "View the result"}</button></span>}
      </> : <>
        <button type="button" className="ko-q__open ko-q__title" onClick={() => onOpen()}>{title(m, pets)}</button>
        {order.map((i) => <span key={i} className="ko-q__row"><Face m={m} i={i} pets={pets} /><span className="ko-q__name"><b><PetLink id={m.outcomes[i]} pets={pets} m={m} /></b><em>{brainLine(pets[m.outcomes[i]])}</em></span><strong>{pct(m.prices[i])}%</strong><button type="button" style={{ color: `color-mix(in srgb, ${outColor(m, i)} 58%, #1f1a2e)`, background: `${outColor(m, i)}1f` }} onClick={() => onOpen(i)} aria-label={tradable(m) ? `Buy ${outName(m, i, pets)} at ${pct(m.prices[i])} cents` : `View ${outName(m, i, pets)}`}>{tradable(m) ? `Buy ${pct(m.prices[i])}¢` : proposedName(m, pets) === outName(m, i, pets) ? "Proposed" : "View"}</button></span>)}
      </>}
      <span className="ko-q__foot">{nearFmt(yocto(m.volume))} NEAR traded{m.kind.kind === "tournament" ? ` · ${m.outcomes.length} pets` : ""}</span>
    </div>
  );
}

function Home({ list, resolved, all, pets, onOpen }: { list: Market[]; resolved: Market[]; all: Market[]; pets: Record<string, PetMeta>; onOpen: (id: string, o?: number) => void }) {
  const [f, setF] = useState<Filter>("all");
  const feat = list.find((m) => m.kind.kind === "duel") ?? list.find((m) => m.kind.kind === "tournament") ?? list[0];
  const shown = f === "resolved" ? resolved : list.filter((m) => (f === "all" ? m !== feat : m.kind.kind === f));
  const featOrder = feat ? (feat.kind.kind === "tournament" ? feat.outcomes.map((_, i) => i).sort((a, b) => feat.prices[b] - feat.prices[a]).slice(0, 3) : feat.outcomes.map((_, i) => i)) : [];
  return (
    <>
      <div className="ko-filters" role="group" aria-label="Show">{FILTERS.map(([k, t]) => <button key={k} type="button" aria-pressed={f === k} className={f === k ? "is-on" : ""} onClick={() => setF(k)}>{t}</button>)}</div>
      {f === "all" && feat && (
        <div className="ko-card ko-feat">
          <span className="ko-feat__text"><span className="ko-eyebrow">Featured · {closes(feat)}</span><button type="button" className="ko-q__open" onClick={() => onOpen(feat.id)}>{title(feat, pets)}</button><span>{nearFmt(yocto(feat.volume))} NEAR traded · {feat.trades} trades · {tradable(feat) ? "sell any time before it closes" : proposedName(feat, pets) ? `proposed winner: ${proposedName(feat, pets)}` : "trading is over"}</span></span>
          <span className="ko-feat__rows">{featOrder.map((i) => <span key={i} className="ko-q__row is-big"><Face m={feat} i={i} pets={pets} size={44} /><span className="ko-q__name"><b>{feat.kind.kind === "riddle" ? outName(feat, i, pets) : <PetLink id={feat.outcomes[i]} pets={pets} m={feat} />}</b>{feat.kind.kind !== "riddle" && <em>{brainLine(pets[feat.outcomes[i]])}</em>}</span><strong>{pct(feat.prices[i])}%</strong><button type="button" style={{ background: `color-mix(in srgb, ${outColor(feat, i)} 62%, #1f1a2e)`, color: "#fff" }} onClick={() => onOpen(feat.id, i)}>{tradable(feat) ? `${feat.kind.kind === "riddle" ? outName(feat, i, pets) : "Buy"} ${pct(feat.prices[i])}¢` : proposedName(feat, pets) === outName(feat, i, pets) ? "Proposed winner" : "View"}</button></span>)}</span>
        </div>
      )}
      {shown.length ? <div className="ko-qgrid">{shown.map((m) => <Card key={m.id} m={m} pets={pets} all={all} onOpen={(o) => onOpen(m.id, o)} />)}</div>
        : <div className="ko-card ko-note">{f === "resolved" ? "Nothing resolved yet." : f === "riddle" ? "Today’s riddle markets open at midnight UTC and close at 12:00." : f === "duel" ? "Featured duels open up to six hours before their bells at 12:00 and 18:00 UTC, on the first hourly pass with room in the pool." : f === "tournament" ? "The Sunday market opens on Monday." : "More questions open through the day."}</div>}
    </>
  );
}

/** Mine: a portfolio page: totals, every position with
    its claim, and the full trade history. */
function MineView({ account, connect, positions, markets, held, pets, fills, onPick, onDone }: { account: string | null; connect: () => Promise<unknown>; positions: Position[]; markets: Market[]; held: Market[]; pets: Record<string, PetMeta>; fills: Fill[]; onPick: (id: string, o: number, side?: "buy" | "sell") => void; onDone: () => void }) {
  if (!account) return (
    <div className="ko-card ko-empty">
      <b>Connect a NEAR wallet to see your positions.</b>
      <span>Your shares are kept by odds.kibble.near under your account name; connecting lets this page find them.</span>
      <button type="button" className="ko-go" onClick={() => void connect()}>Connect a NEAR wallet</button>
    </div>
  );
  const all = [...markets, ...held];
  const find = (id: string) => all.find((x) => x.id === id);
  const live = positions.filter((p) => find(p.market_id)?.status === "open");
  const value = live.reduce((a, p) => a + yocto(p.value_now), 0);
  const toClaim = positions.reduce((a, p) => a + (p.claimed ? 0 : yocto(p.claimable)), 0);
  const net = positions.reduce((a, p) => a + yocto(p.paid_in) - yocto(p.taken_out), 0);
  // a claimed win paid 1 NEAR a share of the winner (the contract reports 0 claimable once claimed); a
  // claimed void is counted at what it paid in, less what was taken out (its refund, roughly)
  const claimedWorth = positions.reduce((a, p) => {
    if (!p.claimed) return a;
    const mk = find(p.market_id);
    if (mk?.status === "resolved" && mk.winner !== null) return a + yocto(p.shares[mk.winner] ?? "0");
    return a + Math.max(0, yocto(p.paid_in) - yocto(p.taken_out));
  }, 0);
  // (positions in closed markets still waiting for their result are in `value`, at the last price)
  const worth = value + toClaim + claimedWorth;
  // the best case of the open positions: in each market only one outcome wins, so its biggest holding
  const best = live.reduce((a, p) => a + Math.max(0, ...p.shares.map(yocto)), 0);
  const pnl = worth - net;
  const tiles: Array<[string, string, string]> = [
    ["If sold now", `${nearFmt(value)} NEAR`, live.length ? `pays up to ${nearFmt(best)} NEAR if your picks win` : "no open positions"],
    ["To claim", `${nearFmt(toClaim)} NEAR`, toClaim > 0 ? "winnings and refunds, below" : "nothing waiting"],
    ["P&L if sold now", `${pnl >= 0 ? "+" : "−"}${nearFmt(Math.abs(pnl))} NEAR`, net > 0 ? `${pnl >= 0 ? "+" : "−"}${Math.abs((pnl / net) * 100).toFixed(1)}% on ${nearFmt(net)} NEAR in` : "no trades yet"],
    [fills.length >= 10 ? "Last 10 trades" : "Trades", String(fills.length), fills.length ? `last ${new Date(Number(BigInt(fills[0].at) / 1_000_000n)).toISOString().slice(5, 16).replace("T", " ")} UTC` : "your fills appear here"],
  ];
  return (
    <>
      <div className="ko-tiles">{tiles.map(([k, v, d]) => <div key={k} className="ko-card ko-tile"><span>{k}</span><b className={k === "P&L if sold now" ? (pnl >= 0 ? "is-up" : "is-down") : ""}>{v}</b><em>{d}</em></div>)}</div>
      <div className="ko-grid">
        <div className="ko-col">
          <Positions positions={positions} markets={markets} held={held} pets={pets} onPick={onPick} onDone={onDone} />
        </div>
        <div className="ko-col">
          <div className="ko-card ko-pos"><FillsTable fills={fills} markets={all} pets={pets} /></div>
          <ReferCard />
        </div>
      </div>
    </>
  );
}

/** The record of a riddle pet's past riddle markets, newest last. */
function riddleRecord(all: Market[], petId: string) {
  return all.filter((m) => m.kind.kind === "riddle" && m.kind.pet === petId && m.status === "resolved").sort((a, b) => Number(a.id) - Number(b.id)).slice(-6)
    .map((m) => ({ id: m.id, day: m.kind.kind === "riddle" ? m.kind.day : "", cracked: m.winner === 0 }));
}

export function PredictClient() {
  const { data, error, reload } = useOdds();
  const wallet = useWallet();
  const { positions, markets: held, reload: reloadPos } = usePositions(wallet.account);
  const fills = useFills(wallet.account);
  const list = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind !== "season" && m.status === "open").sort((a, b) => ms(a.close_at) - ms(b.close_at)), [data]);
  const resolved = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind !== "season" && m.status !== "open").slice(0, 12), [data]);
  const [sel, setSel] = useState<string | null>(null);
  const [view, setView] = useState<"mine" | null>(null);
  const [pickRaw, setPick] = useState(0);
  const [req, setReq] = useState<SideRequest>({ side: "buy", n: 0 });
  const ask = (i: number, side: "buy" | "sell") => { setPick(i); setReq((r) => ({ side, n: r.n + 1 })); };
  useEffect(() => { const q = new URLSearchParams(window.location.search); if (q.get("m")) { setSel(q.get("m")); setPick(Number(q.get("o")) || 0); } else if (q.get("view") === "mine") setView("mine"); }, []);
  const open = (id: string | null, o = 0) => {
    setSel(id); setPick(o); setView(null);
    const u = new URL(window.location.href);
    u.searchParams.delete("view");
    if (id) { u.searchParams.set("m", id); u.searchParams.set("o", String(o)); } else { u.searchParams.delete("m"); u.searchParams.delete("o"); }
    window.history.replaceState(null, "", u);
    window.scrollTo({ top: 0 });
  };
  const { data: md, reload: reloadM } = useMarket(sel);
  // a season market lives on the trading page: a link to it here goes there (7 Nov scan)
  useEffect(() => { if (md?.market?.kind.kind === "season") window.location.replace(`/trade?m=${md.market.id}`); }, [md]);
  const m = md?.market ?? (data?.markets ?? []).find((x) => x.id === sel);
  const pick = m && pickRaw < m.outcomes.length ? pickRaw : 0; // a link can name an outcome the market doesn't have
  const hist = useHistory(m, md?.trades ?? []);
  const pets = data?.pets ?? {};
  const done = () => { reload(); reloadM(); reloadPos(); };

  // a failed refresh keeps what is on screen (an open ticket, a deposit address); only a first load can fail the page
  if (!data) return <div className="ko-card ko-note">{error ?? "Reading the markets…"}</div>;
  if (!data.live) return <NotLive />;

  // any pet name on the page opens its profile; its Buy opens the market's ticket on that pet
  const host = (node: React.ReactNode) => <PetProfileHost pets={pets} markets={data.markets} onBuy={(id, o) => { open(id, o); setReq((r) => ({ side: "buy", n: r.n + 1 })); }}>{node}</PetProfileHost>;
  const goMine = () => {
    setSel(null); setView("mine");
    const u = new URL(window.location.href);
    u.searchParams.delete("m"); u.searchParams.delete("o"); u.searchParams.set("view", "mine");
    window.history.replaceState(null, "", u);
    window.scrollTo({ top: 0 });
  };
  const modes = <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict" className={view === "mine" ? "" : "is-on"} aria-current={view === "mine" ? undefined : "page"} onClick={(e) => { e.preventDefault(); open(null); }}><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade"><b>Trade</b><span>season shares · candles</span></Link><Link href="/predict?view=mine" className={view === "mine" ? "is-on is-mine" : ""} aria-current={view === "mine" ? "page" : undefined} onClick={(e) => { e.preventDefault(); goMine(); }}><b>Mine</b><span>positions and claims</span></Link></nav>;
  const pickFromMine = (id: string, o: number, side?: "buy" | "sell") => { const x = data.markets.find((y) => y.id === id) ?? held.find((y) => y.id === id); if (x?.kind.kind === "season") window.location.href = `/trade?m=${id}&o=${o}`; else { open(id, o); if (side) setReq((r) => ({ side, n: r.n + 1 })); } };

  if (view === "mine" && !m) {
    return host(
      <div className="ko-wrap">
        <ToastHost />
        <div className="ko-head">
          <div><span className="ko-eyebrow">Kibble Odds · Mine</span><h1>Your positions</h1><p>Everything you hold on Predict and Trade, what it’s worth now, what you can claim, and every trade you’ve made.</p></div>
          {modes}
        </div>
        <MineView account={wallet.account} connect={wallet.connect} positions={positions} markets={data.markets} held={held} pets={pets} fills={fills.fills} onPick={pickFromMine} onDone={done} />
      </div>
    );
  }
  const mine = <div id="positions"><Positions positions={positions} markets={data.markets} held={held} pets={pets} onPick={pickFromMine} onDone={done} />{fills.fills.length > 0 && <div className="ko-card ko-pos"><FillsTable fills={fills.fills} markets={[...data.markets, ...held]} pets={pets} only={(x) => x?.kind.kind !== "season"} compact /></div>}</div>;

  if (!m || m.kind.kind === "season") {
    return host(
      <div className="ko-wrap">
        <ToastHost />
        <div className="ko-head">
          <div><span className="ko-eyebrow">Kibble Odds · Predict</span><h1>Today’s questions</h1><p>Pick a side and sell any time before the answer. Every right share pays 1 NEAR. Duels, the riddle of the day, and Sunday’s champion; the season is on Trade.</p></div>
          {modes}
        </div>
        <Home list={list} resolved={resolved} all={data?.markets ?? []} pets={pets} onOpen={(id, o) => open(id, o ?? 0)} />
        {mine}
      </div>
    );
  }

  const pos = positions.find((p) => p.market_id === m.id);
  const first = hist[0]?.p ?? [];
  const s = subject(m, pets);
  const rec = m.kind.kind === "riddle" ? riddleRecord(data.markets, m.kind.pet) : [];
  const reveal = md?.reveal;
  const st = stage(m);
  return host(
    <div className="ko-wrap">
      <ToastHost />
      <div className="ko-head">
        <div>
          <button type="button" className="ko-back" onClick={() => open(null)}>‹ All questions</button>
          <span className="ko-eyebrow">Kibble Odds · Predict · {KIND_LABEL[m.kind.kind]?.[0]} <span className={`ko-chip is-${st.key}`}>{st.label}</span></span>
          <h1 className={s ? "ko-h1pet" : undefined}>{s && <PetLink id={s.id} pets={pets} m={m}><img src={s.art} alt="" width={56} height={56} /></PetLink>}{title(m, pets)}</h1>
          <p>{m.kind.kind === "tournament" ? "Shares in the tournament champion. Prices are the crowd’s odds and move all week. Sell any time before Sunday 10:00 UTC; the champion’s shares pay 1 NEAR each. The riddles and the seats are drawn on chain after trading closes."
            : m.kind.kind === "riddle" ? `The market commits to the whole pool of hard riddles when it opens; after the close the contract draws one with on-chain randomness, so nobody can know it while trading is open. After the 12:00 UTC close ${s?.name ?? "the pet"} answers it on its own with the same pinned, signed model every pet uses: no whispers, and level doesn’t change the odds. Yes pays 1 NEAR a share if it cracks it, No if it misses.`
            : `Shares in the outcome of this riddle duel. Sell any time before the bell; the winning shares pay 1 NEAR each. The riddle is drawn on chain after betting closes, each pet answers alone with no whispers, and three judge models rule each answer right or wrong (any two that agree decide). Two right answers play a harder riddle, up to three rounds; two wrong ones, or two right in all three, ${m.outcomes.includes("draw") ? "are a draw: the Draw shares win." : "are a draw, which voids the market."} In a personal duel two wrong answers play an easier riddle instead, so only three tied rounds draw. From 8 Nov 06:17 UTC (rule 7), three tied rounds go to an estimate round instead: each pet guesses its own straight-line distance, both drawn on chain, and the one proportionally closer wins, so those duels all but never draw and their markets have no Draw.`}</p>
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
                <div key={o} className={`ko-row${i === pick ? " is-on" : ""}`} onClick={() => setPick(i)}>
                  <span className="ko-row__pet">{m.kind.kind === "riddle" ? <span className="ko-yn" style={{ background: outColor(m, i) }}>{i === 0 ? "✓" : "✕"}</span> : (p || isDraw(m, i)) && <img src={outArt(m, i, pets)} alt="" width={40} height={40} style={{ boxShadow: `0 0 0 3px ${outColor(m, i)}` }} />}<span><b>{m.kind.kind === "riddle" ? outName(m, i, pets) : <PetLink id={o} pets={pets} m={m} />}</b><em>{m.kind.kind === "riddle" ? (i === 0 ? `${s?.name ?? "It"} cracks it` : `${s?.name ?? "It"} misses`) : isDraw(m, i) ? "Both miss a round, or both right in all three (a personal duel draws only after three tied rounds)" : `${brainLine(p)}${p?.personality ? ` · ${p.personality.toLowerCase()}` : ""} · ${p ? `${p.wins}–${p.losses}` : ""}`}</em></span></span>
                  <span className="ko-row__pct">{pct(m.prices[i])}%</span>
                  <span className={`ko-row__chg${change > 0 ? " is-up" : change < 0 ? " is-down" : ""}`}>{change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change)}</span>
                  <span className="ko-row__btns"><button type="button" className="ko-buy" disabled={!tradable(m)} onClick={(e) => { e.stopPropagation(); ask(i, "buy"); }}>Buy {price(m.prices[i])}</button><button type="button" className="ko-sell" disabled={!tradable(m)} onClick={(e) => { e.stopPropagation(); ask(i, "sell"); }}>Sell {sellPrice(m, i)}</button></span>
                </div>
              );
            })}
          </div>
          {m.kind.kind === "duel" && pets[m.outcomes[0]] && pets[m.outcomes[1]] && (
            <TaleOfTape draw={m.outcomes.includes("draw")} a={{ p: pets[m.outcomes[0]], color: outColor(m, 0), riddles: riddleTally(data.markets, m.outcomes[0]) }} b={{ p: pets[m.outcomes[1]], color: outColor(m, 1), riddles: riddleTally(data.markets, m.outcomes[1]) }} />
          )}
          {m.kind.kind === "riddle" && s && <PetSheet p={s} riddles={riddleTally(data.markets, s.id)} />}
          <div className="ko-card"><Timeline m={m} /></div>
          <ProposalCard m={m} pets={pets} onDone={done} />
          <NotesCard notes={md?.notes ?? []} />
          {reveal?.proof && <VerifyCard m={m} r={reveal} notes={md?.notes ?? []} />}
          {reveal && <RevealCard r={reveal} sealed={m.sealed} onChain={m.sealed_hash} marketId={m.id} duelId={m.kind.kind === "duel" ? m.kind.duel_id : undefined} />}
          <Rules m={m} pets={pets} />
          {rec.length > 0 && <div className="ko-card ko-rules"><span className="ko-lbl">{s?.name ?? "This pet"}’s riddles of the day</span><span className="ko-rec">{rec.map((r) => <button key={r.id} type="button" className={r.cracked ? "is-ok" : "is-miss"} onClick={() => open(r.id)}>{r.day.slice(5)} · {r.cracked ? "cracked" : "missed"}</button>)}</span></div>}
          <Activity m={m} trades={md?.trades ?? []} pets={pets} />
        </div>
        <div className="ko-col">
          {pos && !pos.claimed && BigInt(pos.claimable || "0") > 0n && <ClaimBanner id={m.id} amount={yocto(pos.claimable)} isVoid={m.status === "void"} onDone={done} />}
          <Ticket key={`${m.id}-${pick}`} m={m} i={pick} pet={m.kind.kind === "riddle" ? s : pets[m.outcomes[pick]]} pets={pets} holding={pos ? yocto(pos.shares[pick] ?? "0") : 0} fresh={!pos} onDone={done} accent={m.kind.kind === "riddle" ? outColor(m, pick) : undefined} request={req} />
          <AlertCard m={m} i={pick} pets={pets} />
          {list.filter((x) => x.id !== m.id).length > 0 && <div className="ko-card ko-more"><span className="ko-lbl">More questions</span>{list.filter((x) => x.id !== m.id).slice(0, 5).map((x) => <button key={x.id} type="button" onClick={() => open(x.id)}><span>{title(x, pets)}</span><b>{summary(x, pets)}</b></button>)}</div>}
          {mine}
        </div>
      </div>
    </div>
  );
}

/** On a settled market where the connected account is owed something: the claim, first thing on the page
    (on a phone the positions list is far below). */
function ClaimBanner({ id, amount, isVoid, onDone }: { id: string; amount: number; isVoid: boolean; onDone: () => void }) {
  const wallet = useWallet();
  const [busy, setBusy] = useState(false);
  return (
    <div className="ko-card ko-note is-ok" role="status">
      <b>{isVoid ? `This market was voided: ${nearFmt(amount)} NEAR comes back to you.` : `You won ${nearFmt(amount)} NEAR here.`}</b>
      <button type="button" className="ko-go" disabled={busy} onClick={async () => { setBusy(true); try { if (await runTx(() => undefined, () => wallet.call(ODDS, "claim", { market_id: id }, "0", "30000000000000"), "Claimed. The NEAR is in your wallet.")) onDone(); } finally { setBusy(false); } }}>{busy ? "Confirm in your wallet…" : isVoid ? "Claim the refund" : "Claim winnings"}</button>
    </div>
  );
}
