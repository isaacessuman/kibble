"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";
import { useWallet, describeTxError } from "@/lib/wallet";
import { candles, cost as lmsrCost, prices, proceedsFor, sharesFor, toYocto, yocto } from "@/lib/odds-math";
import { TvChart, type ChartEvent, type ChartTrade } from "./tv-chart";
import { AlertCard, FEE_RATE, tradable, FillsTable, NotLive, NotesCard, ODDS, useFills, ToastHost, ImpactNote, SlippagePicker, impactLevel, impactPct, runTx, useQuoteFlash, useSlippage, Positions, ProposalCard, buyFee, sellFee, Rules, SEASON_NAMES, Ticket, Timeline, useDecimal, left, ms, nearFmt, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta, type Trade , brainOf } from "../odds/shared";
import { refFor } from "@/lib/referral-client";
import { num } from "@/lib/odds-rules";
import { PetLink, PetProfileHost, maxProfitableBuy, pauseWhy, pricedQ, quickAmounts, storageDue, useFirstTrade } from "../odds/shared";
import "../odds/odds.css";

/* Trade (daylight, Trade B), after the split Isaac chose on 24 Oct: season shares only.
   The home is the season's standings table (share price, change, sparkline, Sunday points); a pet
   opens as a pair (JUDGE-S1/NEAR) with candles, the season's events, a price ladder and a two-sided
   order form. There is no order book: the market maker always quotes, so the ladder lists the real
   price after buying or selling each size. Quick questions live on Predict. */

const BUCKETS = { "1H": 3.6e6, "4H": 1.44e7, "1D": 8.64e7 } as const;
type Bucket = keyof typeof BUCKETS;
const sym = (p?: PetMeta, id?: string, season = "S1") => `${(p?.name ?? `#${id}`).toUpperCase()}-${season}`;
const seasonOf = (m: Market) => (m.kind.kind === "season" ? m.kind.season : "S1");
type Standing = { id: string; points: number; titles: number; won: number; played: number; events: Array<{ week: string; text: string; points: number }> };
type SeasonInfo = { season: { id: string; name: string; start: number; end: number; sundays: number[]; countsFrom?: number } | null; marketId?: string | null; rows?: Standing[]; played?: number; total?: number };

/** 10:00 UTC on the Sunday of an ISO week key like 2026-W44 (when that week's tournament runs). */
function sundayOf(week: string): number {
  const [y, w] = week.split("-W").map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const monday = Date.UTC(y, 0, 4 - ((jan4.getUTCDay() || 7) - 1) + (w - 1) * 7);
  return monday + 6 * 86_400_000 + 10 * 3_600_000;
}

/** Green/red, or a colour-vision palette (blue/orange), remembered on this device. */
const PALETTES = { classic: { up: "#2ebd85", dn: "#f6465d" }, cvd: { up: "#2f80ed", dn: "#f2994a" } } as const;
function usePalette() {
  const [name, setName] = useState<keyof typeof PALETTES>("classic");
  useEffect(() => {
    const read = () => { try { const v = localStorage.getItem("kt-palette"); if (v === "cvd" || v === "classic") { setName(v); document.documentElement.dataset.ktPalette = v; } } catch { /* private mode */ } };
    read();
    window.addEventListener("kt-palette", read);
    return () => window.removeEventListener("kt-palette", read);
  }, []);
  return PALETTES[name];
}
function setPalette(name: "classic" | "cvd") {
  try { localStorage.setItem("kt-palette", name); } catch { /* private mode */ }
  document.documentElement.dataset.ktPalette = name;
  window.dispatchEvent(new Event("kt-palette"));
}

/** The season's table for the market on screen (seasons run back to back, so it asks for that market's season). */
function useSeason(id?: string) {
  const [s, setS] = useState<SeasonInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/odds/season${id ? `?season=${encodeURIComponent(id)}` : ""}`).then((r) => r.json()).then((d) => { if (alive && !d.error) setS(d); }).catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);
  return s && (!id || s.season?.id === id) ? s : null;
}

/* The standings' "Last 7 days": one small candle a day (12 Nov, Isaac: candles, not lines), from the same
   price history as the pet's own chart. A quiet day is a flat bar at the last price. */
function Spark({ pts, now, w = 120, h = 34 }: { pts: Array<{ at: number; p: number }>; now: number; w?: number; h?: number }) {
  const DAY = 86_400_000, from = Math.floor((now - 6 * DAY) / DAY) * DAY;
  const cs = pts.length ? candles([...pts.map((x) => ({ at: x.at, p: x.p, v: 0 })), { at: now, p: pts[pts.length - 1].p, v: 0 }], DAY, from, now + 1) : [];
  if (!cs.length) return <svg width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...cs.map((c) => c.l)), hi = Math.max(...cs.map((c) => c.h));
  const Y = (v: number) => 3 + (h - 6) * (1 - (v - lo) / Math.max(hi - lo, 1e-6));
  const step = w / cs.length, bw = Math.max(3, step * 0.55);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {cs.map((c, i) => {
        const x = step * i + step / 2, col = c.c >= c.o ? "#2ebd85" : "#f6465d", top = Y(Math.max(c.o, c.c)), body = Math.max(1.5, Y(Math.min(c.o, c.c)) - top);
        return <g key={c.t}><line x1={x} x2={x} y1={Y(c.h)} y2={Y(c.l)} stroke={col} strokeWidth={1} /><rect x={x - bw / 2} y={top} width={bw} height={body} fill={col} rx={0.5} /></g>;
      })}
    </svg>
  );
}

function Ladder({ m, o }: { m: Market; o: number }) {
  const q = pricedQ(m), b = yocto(m.b), now = m.prices[o] / 1e6;
  const asks = [8, 5, 3, 2, 1, 0.5].map((n) => { const sh = sharesFor(q, b, o, n - buyFee(n, now)); const a = q.slice(); a[o] += sh; return { price: prices(a, b)[o], size: sh, near: n }; });
  // sells can only return shares people hold; once the size reaches all of them, stop
  const bids = [0.5, 1, 2, 3, 5, 8].map((n) => { const sh = Math.min(yocto(m.shares[o]), n / Math.max(now, 0.01)); const a = q.slice(); a[o] -= sh; return { price: prices(a, b)[o], size: sh, near: (() => { const g = proceedsFor(q, b, o, sh); return g - sellFee(g, sh); })() }; })
    .filter((x, i, all) => x.size > 1e-9 && (i === 0 || x.size > all[i - 1].size + 1e-9));
  const [cum, setCum] = useState(false);
  const maxS = Math.max(...asks.map((a) => a.size), ...bids.map((x) => x.size), 0.0001);
  const row = (r: { price: number; size: number; near: number }, cls: string) => <div key={`${cls}${r.near}`} className="kt-lrow"><i className={cls} style={{ width: `${(r.size / maxS) * 100}%` }} /><span className={cls}>{r.price.toFixed(3)}</span><span>{nearFmt(r.size)}</span><span>{nearFmt(r.near)}</span></div>;
  return (
    <div className="kt-panel kt-ladder">
      <div className="kt-ptitle kt-ladhead"><span>Price ladder</span><span className="kt-seg" role="group" aria-label="Ladder sizes"><button type="button" aria-pressed={!cum} className={!cum ? "is-on" : ""} onClick={() => setCum(false)}>Each</button><button type="button" aria-pressed={cum} className={cum ? "is-on" : ""} onClick={() => setCum(true)}>Step</button></span></div>
      <div className="kt-lrow kt-lhead"><span>Price after</span><span>Shares</span><span>NEAR</span></div>
      {(cum ? asks.map((a, k) => ({ ...a, size: a.size - (asks[k + 1]?.size ?? 0), near: a.near - (asks[k + 1]?.near ?? 0) })) : asks).map((a) => row(a, "is-dn"))}
      <div className="kt-mid"><b>{now.toFixed(3)}</b><span>{Math.round(now * 100)}% chance</span></div>
      {bids.length ? (cum ? bids.map((x, k) => ({ ...x, size: x.size - (bids[k - 1]?.size ?? 0), near: x.near - (bids[k - 1]?.near ?? 0) })) : bids).map((x) => row(x, "is-up")) : <p className="kt-note">Nobody holds these shares yet, so there is nothing to sell back.</p>}
      <p className="kt-note">No order book: the market maker always quotes. Each row is the price after buying (red) or selling (green) that much in one trade{cum ? "; Step shows what each row adds to the one before" : ""}. No other trader is needed: the pool takes the other side.</p>
    </div>
  );
}

function OrderForm({ m, o, pet, holding, fresh, onDone, exact = false, demo = false }: { m: Market; o: number; pet?: PetMeta; holding: number; fresh: boolean; onDone: () => void; exact?: boolean; demo?: boolean }) {
  const wallet = useWallet();
  // the contract refuses a barred owner and any trade while paused: say so before the wallet opens
  const barredMe = !!wallet.account && (m.barred ?? []).includes(wallet.account);
  const blocked = barredMe || !tradable(m);
  const spendBox = useDecimal(1), sellBox = useDecimal(0), qtyBox = useDecimal(1);
  // two buy inputs: Total (spend NEAR) or Amount (exact shares, contract upgrade 5)
  const [mode, setMode] = useState<"near" | "shares">("near");
  const byShares = exact && mode === "shares";
  const spend = spendBox.value, setSpend = spendBox.set, sell = sellBox.value, setSell = sellBox.set;
  const [busy, setBusy] = useState<"buy" | "sell" | null>(null);
  const [armed, setArmed] = useState<"buy" | "sell" | null>(null);
  useEffect(() => setSell(holding), [holding]);
  useEffect(() => setArmed(null), [spend, sell, o]);
  const slip = useSlippage();
  const q = pricedQ(m), b = yocto(m.b), p0 = m.prices[o] / 1e6;
  // buy: the quote rows from the market maker's own maths
  const firstTrade = useFirstTrade();
  const storage = storageDue(m.id, fresh, firstTrade);
  // the contract needs at least 0.01 NEAR, and more than the storage it takes first
  const minBuy = Math.max(0.01, storage + 0.002);
  // spend mode: shares for the NEAR; shares mode: NEAR for the shares (fee = FEE_RATE (1 - p) on the cost)
  const wantSh = qtyBox.value;
  const exactCost = byShares && wantSh > 0 ? (() => { const a = q.slice(); a[o] += wantSh; return lmsrCost(a, b) - lmsrCost(q, b); })() : 0;
  const exactFee = exactCost * FEE_RATE * (1 - p0);
  const exactTotal = exactCost + exactFee + (byShares ? storage : 0);
  const avail = byShares ? exactCost + exactFee : Math.max(0, spend - storage);
  const buyFeeAmt = byShares ? exactFee : buyFee(avail, p0);
  const getSh = byShares ? wantSh : sharesFor(q, b, o, avail - buyFeeAmt);
  const buyAvg = getSh > 0 ? (avail - buyFeeAmt) / getSh : 0;
  const payNear = byShares ? exactTotal : spend;
  const buyAfter = (() => { const a = q.slice(); a[o] += getSh; return prices(a, b)[o]; })();
  const buyImpact = impactPct(p0, buyAvg, "buy");
  // a buy that would pay less than it costs even if this pet tops the season is refused
  const maxWin = useMemo(() => maxProfitableBuy(m, o, fresh, firstTrade), [m, o, fresh, firstTrade]);
  const losing = payNear >= minBuy && getSh <= payNear;
  // sell
  const sh = Math.min(sell, holding);
  const sellGross = proceedsFor(q, b, o, sh);
  const sellFeeAmt = sellFee(sellGross, sh);
  const getNear = sellGross - sellFeeAmt;
  const sellAvg = sh > 0 ? sellGross / sh : 0;
  const sellImpact = impactPct(p0, sellAvg, "sell");
  const flash = useQuoteFlash(m.shares.join(","), getSh + getNear);
  const S = sym(pet, m.outcomes[o], seasonOf(m));
  const go = async (side: "buy" | "sell") => {
    if (side === "buy" && losing) return;
    const lvl = impactLevel(side === "buy" ? buyImpact : sellImpact);
    if (lvl === 2 && armed !== side) { setArmed(side); return; }
    setBusy(side);
    const cap = exactTotal * (1 + slip.pct / 100);
    const ok = side === "buy"
      ? byShares
        ? await runTx(() => undefined, () => wallet.call(ODDS, "buy_shares", { market_id: m.id, outcome: o, shares: toYocto(wantSh), max_cost: toYocto(cap), ...(refFor(wallet.account) ? { referrer: refFor(wallet.account) } : {}) }, toYocto(cap), "100000000000000"), `Bought ${nearFmt(wantSh)} ${S} for about ${nearFmt(exactTotal)} NEAR (any change comes back).`)
        : await runTx(() => undefined, () => wallet.call(ODDS, "buy", { market_id: m.id, outcome: o, min_shares: toYocto(getSh * (1 - slip.pct / 100)), ...(refFor(wallet.account) ? { referrer: refFor(wallet.account) } : {}) }, toYocto(spend), "100000000000000"), `Bought ${nearFmt(getSh)} ${S} for ${nearFmt(spend)} NEAR.`)
      : await runTx(() => undefined, () => wallet.call(ODDS, "sell", { market_id: m.id, outcome: o, shares: toYocto(sh), min_near: toYocto(getNear * (1 - slip.pct / 100)) }, "0", "60000000000000"), `Sold ${nearFmt(sh)} ${S} for about ${nearFmt(getNear)} NEAR.`);
    setBusy(null); setArmed(null);
    if (ok) onDone();
  };
  // the shortcut presses the side's own button, so it is refused exactly when the button is disabled
  const submitOnKey = (side: "buy" | "sell") => (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    const btn = (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>(side === "buy" ? "button.kt-buy" : "button.kt-sell");
    if (wallet.account && btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  };
  const row = (k: string, v: string, cls = "", tip?: string) => <div className="kt-qrow" title={tip}><span>{k}</span><b className={cls}>{v}</b></div>;
  return (
    <div className="kt-panel kt-form">
      <div className="kt-ftabs"><b>Spot</b><span className="kt-fsub">Market order · no waiting · ⌘/Ctrl+Enter to send · pay from another chain below</span>{flash && <span className="ko-flash" role="status">Quote updated</span>}</div>
      <div className="kt-sides">
        <div className="kt-side" onKeyDown={submitOnKey("buy")}>
          <div className="kt-field"><span>Price</span><span>Market ({p0.toFixed(3)})</span></div>
          {exact && <div className="kt-seg kt-mode" role="group" aria-label="Buy by"><button type="button" aria-pressed={mode === "near"} className={mode === "near" ? "is-on" : ""} onClick={() => setMode("near")}>Spend NEAR</button><button type="button" aria-pressed={mode === "shares"} className={mode === "shares" ? "is-on" : ""} onClick={() => setMode("shares")}>Shares</button></div>}
          {byShares ? <>
            <label className="kt-field"><span>Shares</span><input inputMode="decimal" value={qtyBox.text} onChange={(e) => qtyBox.onChange(e.target.value)} aria-label="Shares to buy" /><em>shares</em></label>
            <div className="kt-pcts">{[1, 5, 10, 25].map((v) => <button key={v} type="button" onClick={() => qtyBox.set(v)}>{v}</button>)}</div>
          </> : <>
            <label className="kt-field"><span>Spend</span><input inputMode="decimal" value={spendBox.text} onChange={(e) => spendBox.onChange(e.target.value)} aria-label="NEAR to spend" /><em>NEAR</em></label>
            <div className="kt-pcts">{quickAmounts(m).map((v) => <button key={v} type="button" onClick={() => setSpend(v)}>{v}</button>)}</div>
            {losing && <p className="kt-warn" role="alert">This pays {nearFmt(getSh)} NEAR if {S.split("/")[0]} tops the season: less than the {nearFmt(payNear)} NEAR it costs. The market isn&rsquo;t deep enough for a buy this big. {maxWin > 0 ? `Buy ${nearFmt(maxWin)} NEAR or less.` : "No buy here can profit right now."}</p>}
          </>}
          <div className="kt-quote">
            {byShares ? <>
              {row("You pay (est.)", `${nearFmt(exactTotal, 3)} NEAR`)}
              {row("Pay at most", `${nearFmt(exactTotal * (1 + slip.pct / 100), 3)} NEAR`, "", "You attach this much; what the shares don’t cost comes straight back. If the price moves past it, nothing trades.")}
            </> : <>
              {row("You receive (est.)", `${nearFmt(getSh)} shares`)}
              {row("Receive at least", `${nearFmt(getSh * (1 - slip.pct / 100))} shares`, "", "If the price moves past your max slippage before the trade lands, it doesn’t go through and your NEAR stays with you.")}
            </>}
            {row("Avg price · after", `${buyAvg.toFixed(3)} · ${buyAfter.toFixed(3)}`)}
            {row("Price impact", `${buyImpact.toFixed(2)}%`, impactLevel(buyImpact) ? "is-warn" : "")}
            {row("Fee", `${nearFmt(buyFeeAmt + storage, 3)} NEAR${fresh ? " incl. storage" : ""}`)}
            {row("Pays if it tops the season", `${nearFmt(getSh)} NEAR`, "is-up")}
          </div>
          {impactLevel(buyImpact) > 0 && <ImpactNote pct={buyImpact} side="buy" />}
          {demo ? <button type="button" className="kt-buy" disabled>Opens with Season 1</button> : !wallet.account ? <button type="button" className="kt-buy" onClick={() => { void Promise.resolve(wallet.connect()).catch(() => undefined); }}>Connect wallet</button> : <button type="button" className="kt-buy" disabled={!m.open || blocked || busy !== null || payNear < minBuy || losing} onClick={() => go("buy")}>{busy === "buy" ? "Confirm in your wallet…" : armed === "buy" ? `Buy anyway (${buyImpact.toFixed(1)}% price difference)` : `Buy ${S}`}</button>}
        </div>
        <div className="kt-side" onKeyDown={submitOnKey("sell")}>
          <div className="kt-field"><span>Price</span><span>Market ({(p0 * (1 - FEE_RATE * (1 - p0))).toFixed(3)} after fees)</span></div>
          <label className="kt-field"><span>Sell</span><input inputMode="decimal" value={sellBox.text} onChange={(e) => sellBox.onChange(e.target.value)} aria-label="Shares to sell" /><em>shares</em></label>
          <div className="kt-pcts">{[0.25, 0.5, 0.75, 1].map((v) => <button key={v} type="button" onClick={() => setSell(v === 1 ? holding : +(holding * v).toFixed(6))}>{v === 1 ? "All" : `${v * 100}%`}</button>)}</div>
          <div className="kt-quote">
            {row("You get (est.)", `${nearFmt(getNear)} NEAR`)}
            {row("Receive at least", `${nearFmt(getNear * (1 - slip.pct / 100))} NEAR`, "", "If the price moves past your max slippage before the trade lands, it doesn’t go through and you keep your shares.")}
            {row("Avg price", sellAvg ? sellAvg.toFixed(3) : "–")}
            {row("Price impact", `${sellImpact.toFixed(2)}%`, impactLevel(sellImpact) ? "is-warn" : "")}
            {row("Fee", `${nearFmt(sellFeeAmt, 3)} NEAR`)}
            {row("You hold", `${nearFmt(holding)} shares`)}
          </div>
          {impactLevel(sellImpact) > 0 && <ImpactNote pct={sellImpact} side="sell" />}
          {/* the contract refuses a partial sell under 0.001 NEAR; selling everything is always allowed */}
          {(() => { const dust = sell > 0 && sell < holding - 1e-9 && getNear < 0.001; return (
          <button type="button" className="kt-sell" disabled={demo || blocked || busy !== null || holding <= 0 || sell <= 0 || !wallet.account || dust} onClick={() => go("sell")}>{demo ? "Opens with Season 1" : dust ? `Sell at least ${num("minSell")} worth, or All` : busy === "sell" ? "Confirm in your wallet…" : armed === "sell" ? `Sell anyway (${sellImpact.toFixed(1)}% price difference)` : `Sell ${S}`}</button>
          ); })()}
        </div>
      </div>
      <SlippagePicker />
      {demo ? <p className="kt-note">Preview: these are sample prices, and nothing here can be traded until Season 1 opens.</p>
        : m.guardian_paused ? <p className="kt-note">{m.kind.kind === "season" && m.kind.season === "S1" ? "This first Season 1 market is being voided, because the contract couldn't check its result: once the void is carried out, everyone can claim a refund. Season 1 carries on as S1b, counting the 15 and 22 Nov Sundays." : "The admin (kibble.near) has paused this market while its result is reviewed: no more trading. The admin settles it, or voids it and refunds everyone."}</p>
        : !tradable(m) && !(m.paused_until && Number(BigInt(m.paused_until) / 1_000_000n) > Date.now()) ? <p className="kt-note">This market has closed; trading is over.</p>
        : barredMe ? <p className="kt-note">{wallet.account} owns a pet in this season, so it can’t trade it: owners never bet on their own pets.</p>
        : m.paused_until ? <p className="kt-note">Trading is paused {pauseWhy(m)}.</p>
        : payNear > 0 && payNear < minBuy ? <p className="kt-note">The smallest buy here is {nearFmt(minBuy, 3)} NEAR{storage ? " (it includes the one-off storage)" : ""}.</p>
        : wallet.account && holding <= 0 ? <p className="kt-note">You can sell once you hold {S} shares.</p> : null}
    </div>
  );
}

function Standings({ m, pets, info, hist, onOpen }: { m: Market; pets: Record<string, PetMeta>; info: SeasonInfo | null; hist: Array<{ at: number; p: number[] }>; onOpen: (o: number) => void }) {
  const [tab, setTab] = useState<"all" | "up" | "down">("all");
  const rows = info?.rows ?? [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const before = [...hist].reverse().find((h) => h.at <= weekAgo) ?? hist[0]; // the price a week ago
  const base = (i: number) => before?.p[i] ?? 1 / m.outcomes.length;
  const start = (i: number) => hist[0]?.p[i] ?? 1 / m.outcomes.length;
  const list = m.outcomes.map((id, i) => ({ id, i, p: pets[id], now: m.prices[i] / 1e6, week: (m.prices[i] / 1e6 - base(i)) * 100, season: start(i) ? ((m.prices[i] / 1e6 - start(i)) / start(i)) * 100 : 0, st: byId.get(id), spark: [...(before && before.at < weekAgo ? [before] : []), ...hist.filter((h) => h.at >= weekAgo)].map((h) => ({ at: h.at, p: h.p[i] })) }))
    .sort((a, b) => b.now - a.now);
  const shown = tab === "up" ? list.filter((r) => r.week > 0).sort((a, b) => b.week - a.week) : tab === "down" ? list.filter((r) => r.week < 0).sort((a, b) => a.week - b.week) : list;
  const s = info?.season;
  const daysLeft = Math.max(0, Math.ceil((ms(m.close_at) - Date.now()) / 86_400_000));
  // a favourite only when one price leads by half a point or more: at even prices the first in the list isn't one
  const top = list[0] && (!list[1] || list[0].now - list[1].now >= 0.005) ? list[0] : undefined;
  const climber = [...list].sort((a, b) => b.week - a.week)[0];
  return (
    <>
      <div className="kt-shead">
        <div><span className="kt-eyebrow">Kibble Odds · Trade</span><h1>{s?.name ?? SEASON_NAMES[seasonOf(m)] ?? "Season"} standings</h1><p>{s ? `${new Date(s.countsFrom ?? s.start).toUTCString().slice(5, 11)} – ${new Date(s.end).toUTCString().slice(5, 11)} · ${info?.played ?? 0} of ${info?.total ?? 4} Sundays played · ` : ""}{m.status === "void" && m.kind.kind === "season" && m.kind.season === "S1" ? "This first Season 1 market was voided, and everyone can claim a refund. Season 1 carries on as S1b, counting the 15 and 22 Nov Sundays." : m.guardian_paused && m.kind.kind === "season" && m.kind.season === "S1" ? "This first Season 1 market is being voided, because the contract couldn't check its result: no trading, and once the void is carried out, everyone can claim a refund. Season 1 carries on as S1b, counting the 15 and 22 Nov Sundays." : m.guardian_paused ? "This market is paused while its result is reviewed: no trading for now." : "The pet that tops the season pays 1 NEAR a share. Sell any time before the close, except on Sundays from 10:00 UTC to midnight, while the tournament is played."}</p></div>
        <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade" className="is-on is-trade"><b>Trade</b><span>season shares · candles</span></Link><Link href="/predict?view=mine"><b>Mine</b><span>positions and claims</span></Link></nav>
      </div>
      <div className="kt-tiles">
        <div className="kt-panel kt-tile"><em>Season volume</em><b>{nearFmt(yocto(m.volume))} NEAR</b><span>{m.trades} {Number(m.trades) === 1 ? "trade" : "trades"}</span></div>
        <div className="kt-panel kt-tile"><em>Favourite</em><b>{top?.p?.name ?? "–"}</b><span>{top ? `${Math.round(top.now * 100)}% to top the season` : "none yet: no pet leads by half a point"}</span></div>
        <div className="kt-panel kt-tile"><em>Biggest climber this week</em><b>{climber && climber.week > 0 ? climber.p?.name : "–"}</b><span className="is-up">{climber && climber.week > 0 ? `+${climber.week.toFixed(1)} pts` : "no moves yet"}</span></div>
        <div className="kt-panel kt-tile"><em>Days left</em><b>{daysLeft}</b><span>closes {new Date(ms(m.close_at)).toUTCString().slice(0, 11)}</span></div>
      </div>
      <div className="kt-panel kt-table">
        <div className="kt-htabs" role="group" aria-label="Show">{([["all", "All pets"], ["up", "Climbers"], ["down", "Sliders"]] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{t}</button>)}</div>
        <div className="kt-srow kt-lhead"><span>#</span><span>Pet</span><span>Share price</span><span>Since open</span><span>Last 7 days</span><span>Points</span><span>Sundays</span><span /></div>
        {shown.map((r, k) => (
          <div key={r.id} className="kt-srow" onClick={() => onOpen(r.i)} title="The row opens the market; keyboards use Buy and Sell">
            <span className="kt-rank">{tab === "all" ? k + 1 : ""}</span>
            <span className="kt-spet">{r.p && <img src={r.p.art} alt="" width={34} height={34} />}<span><b><PetLink id={r.id} pets={pets} m={m} /></b><em>{sym(r.p, r.id, seasonOf(m))} · level {r.p?.level ?? "?"} · {r.p ? `${brainOf(r.p.level).tier} brain` : ""}{r.p?.personality ? ` · ${r.p.personality.toLowerCase()}` : ""}</em></span></span>
            <b className="kt-mono">{r.now.toFixed(3)}</b>
            <span className={`kt-mono ${Math.abs(r.season) < 0.05 ? "" : r.season > 0 ? "is-up" : "is-dn"}`}>{Math.abs(r.season) < 0.05 ? "0.0" : `${r.season > 0 ? "+" : ""}${r.season.toFixed(1)}`}%</span>
            <span className="kt-spark"><Spark pts={r.spark} now={Date.now()} /></span>
            <span className="kt-mono">{r.st?.points ?? 0}</span>
            <span className="kt-mono kt-sund">{r.st?.titles ? `${r.st.titles} title${r.st.titles > 1 ? "s" : ""}` : r.st?.played ? `played ${r.st.played}` : "–"}</span>
            <span className="kt-sbtns">{tradable(m) && <><button type="button" className="kt-mbuy" aria-label={`Buy ${r.p?.name ?? r.id}`} onClick={(e) => { e.stopPropagation(); onOpen(r.i); }}>Buy</button><button type="button" className="kt-msell" aria-label={`Sell ${r.p?.name ?? r.id}`} onClick={(e) => { e.stopPropagation(); onOpen(r.i); }}>Sell</button></>}</span>
          </div>
        ))}
        {!shown.length && <p className="kt-note">{tab === "up" ? "Nobody has climbed this week yet." : "Nobody has slid this week."}</p>}
      </div>
      <div className="kt-panel kt-how"><b>How a season pays</b><span>Each price is the market’s chance that the pet finishes the season with the most Sunday-tournament points: 1 for playing, 1 for each match won, 1 more for the title. Every season pet plays every Sunday, with no owner whispers; each Sunday's matches are signed and committed on chain, and the season's result comes from that table on chain, and anyone can dispute it. Ties go to more titles, more matches won, the higher level when the season opened, then the older pet. At the end the top pet’s shares pay 1 NEAR each; if no pet scores or a Sunday ends void, everyone is refunded.</span></div>
    </>
  );
}

/** One decimal with its sign, and no "-0.0" for a change that rounds to nothing (7 Nov scan). */
const signed1 = (x: number) => { const t = x.toFixed(1); return t === "-0.0" || t === "0.0" ? "0.0" : x > 0 ? `+${t}` : t; };

export function TradeClient() {
  const params = useSearchParams();
  const { data, error, reload } = useOdds();
  const wallet = useWallet();
  const { positions, markets: held, reload: reloadPos } = usePositions(wallet.account);
  const fills = useFills(wallet.account);
  const [o, setO] = useState<number | null>(params.get("o") !== null && params.get("m") ? Number(params.get("o")) || 0 : null);
  const [bucket, setBucket] = useState<Bucket>("4H");
  // the chart full screen (Isaac, 27 Oct): its own layer over the page, closed with Esc or the button
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!big) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBig(false); };
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("keydown", esc); document.body.style.overflow = was; };
  }, [big]);
  const [search, setSearch] = useState("");
  const [chain, setChain] = useState(false);
  const pets = data?.pets ?? {};
  const seasons = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind === "season"), [data]);
  // the market asked for, else the season being traded (open), else the latest
  const real = seasons.find((m) => m.id === params.get("m")) ?? seasons.find((m) => m.status === "open") ?? seasons[0];
  const info = useSeason(real ? seasonOf(real) : undefined);
  // Until Season 1 opens (the house pool is being funded), the page shows itself with sample prices,
  // clearly labelled, and every trade button off. The real market replaces it the moment it exists.
  const [sample, setSample] = useState<{ market: Market; trades: Trade[]; notes?: never[] } | null>(null);
  useEffect(() => {
    if (!data?.live || real || sample) return;
    import("../odds/preview").then((x) => {
      const mk = x.PREVIEW.markets.find((k) => k.kind.kind === "season");
      // the sample ends when Season 1 really does (22 Nov, 10:00 UTC), so the dates on the page agree
      if (mk) setSample({ market: { ...mk, id: "preview", close_at: (BigInt(Date.UTC(2026, 10, 22, 10)) * 1_000_000n).toString() }, trades: x.PREVIEW_TRADES[mk.id] ?? [] });
    }).catch(() => undefined);
  }, [data?.live, real, sample]);
  const demo = !real && !!sample;
  const sm = real ?? sample?.market;
  const { data: realMd, reload: reloadM } = useMarket(real?.id ?? null);
  const md = demo ? sample : realMd;
  const m = md?.market ?? sm;
  const hist = useHistory(m, md?.trades ?? []);
  const done = () => { reload(); reloadM(); reloadPos(); };
  const oi = o ?? 0;
  const minute = Math.floor(Date.now() / 60_000) * 60_000; // the chart redraws once a minute, not every refresh
  const tradeList = md?.trades;
  const chartTrades = useMemo<ChartTrade[]>(() => {
    const list = tradeList ?? [];
    // hist has a start point, one point per trade, then "now"
    return list.map((t, k) => ({ at: ms(t.at), p: hist[k + (hist.length - list.length - 1)]?.p[oi] ?? t.price_after / 1e6, v: t.outcome === oi ? yocto(t.near) : 0, buy: t.buy, own: t.outcome === oi }));
  }, [tradeList, hist, oi]);
  const rowEvents = info?.rows?.find((r) => r.id === m?.outcomes[oi])?.events;
  const chartEvents = useMemo<ChartEvent[]>(() => (rowEvents ?? []).map((e) => ({ at: sundayOf(e.week), text: e.text, good: e.points >= 3 })), [rowEvents]);
  const palette = usePalette();
  useEffect(() => { if (m && o !== null && (o < 0 || o >= m.outcomes.length)) setO(0); }, [m, o]);
  // /trade?pet=ID opens that pet's season shares (links from a pet's page and the markets' pet sheets)
  const petParam = params.get("pet");
  useEffect(() => {
    if (!m || !petParam || o !== null) return;
    const k = m.outcomes.indexOf(petParam);
    if (k >= 0) setO(k);
  }, [m, petParam, o]);
  const go = (next: number | null) => {
    setO(next);
    const u = new URL(window.location.href);
    if (next === null) { u.searchParams.delete("m"); u.searchParams.delete("o"); } else { u.searchParams.set("m", m?.id ?? ""); u.searchParams.set("o", String(next)); }
    window.history.replaceState(null, "", u);
    window.scrollTo({ top: 0 });
  };

  // a failed refresh keeps what is on screen; only a first load that fails replaces the page
  if (error && !data) return <div className="kt-panel kt-note">{error}</div>;
  if (!data) return <div className="kt-panel kt-note">Reading the markets…</div>;
  if (!data.live) return <NotLive />;
  if (!m) return (
    <div className="kt-wrap"><div className="kt-panel kt-empty"><nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade" className="is-on is-trade"><b>Trade</b><span>season shares · candles</span></Link><Link href="/predict?view=mine"><b>Mine</b><span>positions and claims</span></Link></nav><span className="kt-eyebrow">Kibble Odds · Trade</span><h1>{info?.season?.name ?? "Season 1"} opens soon</h1><p>Season shares: one per pet, priced all season by every Sunday result, paying 1 NEAR a share for the pet that tops the season. The market opens on its own within the hour once the house pool can fund it.</p><Link href="/predict">Today’s questions are on Predict ›</Link></div></div>
  );

  const holdings = (
    <div className="kt-holdings" id="holdings">
      <Positions positions={positions} markets={data.markets} held={held} pets={pets} only={(x) => x.kind.kind === "season"} onPick={(id, i) => { if (id === m.id) go(i); }} onDone={done} accent="#2ebd85" />
      {wallet.account && fills.supported && <div className="kt-panel kt-fillbox"><FillsTable fills={fills.fills} markets={[...data.markets, ...held]} pets={pets} only={(x) => x?.kind.kind === "season"} /></div>}
    </div>
  );

  // any pet name opens its profile; its Buy opens this page's order form on that pet
  const host = (node: React.ReactNode) => <PetProfileHost pets={pets} markets={data?.markets ?? []} onBuy={(_, i) => go(i)}>{node}</PetProfileHost>;
  if (o === null) {
    return host(
      <div className="kt-wrap">
        <ToastHost />
        {demo && <div className="kt-demo" role="status"><b>Preview with sample prices.</b> The season opens as soon as the pool can fund it. Until then nothing here can be traded, and the numbers are examples. Today’s real markets are on <Link href="/predict">Predict</Link>.</div>}
        <Standings m={m} pets={pets} info={info} hist={hist} onOpen={(i) => go(i)} />
        {holdings}
        <p className="kt-foot">Real NEAR, no limits; you can lose what you put in. 18+, and only where this is legal for you. <Link href="/odds/rules">How Kibble Odds works</Link></p>
      </div>
    );
  }

  if (o >= m.outcomes.length) return null; // a link to an outcome this market doesn't have: reset below
  const pet = pets[m.outcomes[o]];
  const series = hist.map((h) => ({ at: h.at, p: h.p[o] ?? 0 }));
  const now = m.prices[o] / 1e6, start = series[0]?.p ?? now;
  const hi = Math.max(...series.map((s) => s.p)), lo = Math.min(...series.map((s) => s.p));
  // a rolling 24h ticker, from the trade log
  const dayAgo = Date.now() - 86_400_000;
  const day = series.filter((s) => s.at >= dayAgo);
  const open24 = [...series].reverse().find((s) => s.at <= dayAgo)?.p ?? series[0]?.p ?? now;
  const ch24 = (now - open24) * 100, ch24pct = open24 > 0 ? ((now - open24) / open24) * 100 : 0;
  const hi24 = Math.max(now, ...day.map((s) => s.p)), lo24 = Math.min(now, ...day.map((s) => s.p));
  const own24 = (md?.trades ?? []).filter((t) => t.outcome === o && ms(t.at) >= dayAgo);
  const vol24 = own24.reduce((a, t) => a + yocto(t.near), 0), sh24 = own24.reduce((a, t) => a + yocto(t.shares), 0);
  // the contract keeps the last 60 trades of a market: once full, a log that starts inside the last day
  // can't say what the price was 24 h ago, so the 24 h figures are hidden instead of guessed (audit 28 Oct)
  const log = md?.trades ?? [];
  const cut = log.length >= 60 && log.length > 0 && ms(log[0].at) > dayAgo;
  const na = "not enough history";
  const pos = positions.find((p) => p.market_id === m.id);
  const st = info?.rows?.find((r) => r.id === m.outcomes[o]);
  const pairs = m.outcomes.map((id, i) => ({ i, id, p: pets[id], pts: info?.rows?.find((r) => r.id === id)?.points ?? 0 })).filter((r) => !search || (r.p?.name ?? r.id).toLowerCase().includes(search.toLowerCase())).sort((a, b) => m.prices[b.i] - m.prices[a.i]);
  const chg = (now - start) * 100;
  return host(
    <div className="kt-wrap">
      <ToastHost />
      {demo && <div className="kt-demo" role="status"><b>Preview with sample prices.</b> The season opens as soon as the pool can fund it. Until then nothing here can be traded, and the numbers are examples. Today’s real markets are on <Link href="/predict">Predict</Link>.</div>}
      <button type="button" className="kt-back" onClick={() => go(null)}>‹ {info?.season?.name ?? "Season"} standings</button>
      <div className="kt-panel kt-ticker">
        <span className="kt-pair">{pet && <img src={pet.art} alt="" width={30} height={30} />}<span><b>{sym(pet, m.outcomes[o], seasonOf(m))}/NEAR</b><em>{title(m, pets)} · ends {new Date(ms(m.close_at)).toUTCString().slice(5, 11)}{pet ? <> · <PetLink id={m.outcomes[o]} pets={pets} m={m}>About {pet.name}</PetLink></> : null}</em></span></span>
        <span className="kt-big"><b className={chg >= 0 ? "is-up" : "is-dn"}>{now.toFixed(3)}</b><em>{Math.round(now * 100)}% chance to top the season</em></span>
        {[["24h change", cut ? na : `${signed1(ch24)} pts · ${signed1(ch24pct)}%`, cut || Math.abs(ch24) < 0.05 ? "" : ch24 > 0 ? "is-up" : "is-dn"], ["24h high", cut ? na : hi24.toFixed(3), ""], ["24h low", cut ? na : lo24.toFixed(3), ""], ["24h vol (shares · NEAR)", cut ? na : `${nearFmt(sh24)} · ${nearFmt(vol24)}`, ""], ["24h trades", cut ? na : String(own24.length), ""], ["Season change", `${chg >= 0 ? "+" : ""}${chg.toFixed(1)} pts`, chg >= 0 ? "is-up" : "is-dn"], ["Season high · low", `${hi.toFixed(3)} · ${lo.toFixed(3)}`, ""], ["Points", String(st?.points ?? 0), ""], ["Closes", m.open ? `in ${left(m.close_at)}` : "closed", ""]].map(([k, v, c]) => <span key={k} className="kt-stat"><em>{k}</em><b className={c}>{v}</b></span>)}
        <span className="kt-stat kt-rolling"><em>24h is rolling, times UTC</em><button type="button" className="kt-link" onClick={() => setPalette(palette.up === "#2ebd85" ? "cvd" : "classic")}>{palette.up === "#2ebd85" ? "Colour-blind colours" : "Green/red colours"}</button></span>
      </div>
      <div className="kt-main">
        <Ladder m={m} o={o} />
        <div className="kt-center">
          {(() => {
            const chartPanel = (
          <div className={`kt-panel${big ? " kt-max" : ""}`} role={big ? "dialog" : undefined} aria-modal={big || undefined} aria-label={big ? `${sym(pet, m.outcomes[o], seasonOf(m))} chart, full screen` : undefined}>
            <div className="kt-ctabs"><b>Chart</b>{chartTrades.length > 0 && <span className="kt-ma"><i style={{ color: "#f0b90b" }}>MA(3)</i><i style={{ color: "#c46cf0" }}>MA(7)</i></span>}<span className="kt-buckets">{(Object.keys(BUCKETS) as Bucket[]).map((k) => <button key={k} type="button" className={bucket === k ? "is-on" : ""} onClick={() => setBucket(k)}>{k}</button>)}</span><button type="button" className="kt-maxbtn" onClick={() => setBig(!big)} aria-label={big ? "Close the full-screen chart" : "Open the chart full screen"} title={big ? "Close full screen (Esc)" : "Full screen"}>{big
              ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
              : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>}</button></div>
            <div className="kt-chartbox"><TvChart trades={chartTrades} startPrice={series[0]?.p ?? 1 / m.outcomes.length} now={minute} bucketMs={BUCKETS[bucket]} events={chartEvents} palette={palette} /></div>
            <div className="kt-events">{st?.events.length ? st.events.map((e) => <span key={e.week} className={e.points >= 3 ? "is-up" : ""}>{e.week.slice(5)} · {e.text} · +{e.points}</span>) : <span>No Sunday played yet this season. Sundays start at 10:00 UTC; points count once each Sunday&rsquo;s result is on chain.</span>}</div>
          </div>
            );
            return big ? <>
              <div className="kt-panel kt-maxghost">The chart is open full screen. <button type="button" className="kt-link" onClick={() => setBig(false)}>Close it</button></div>
              {createPortal(<div className="kt-page kt-maxwrap">{chartPanel}</div>, document.body)}
            </> : chartPanel;
          })()}
          <OrderForm demo={demo} exact={fills.supported && !demo} m={m} o={o} pet={pet} holding={pos ? yocto(pos.shares[o] ?? "0") : 0} fresh={!pos} onDone={done} />
          {!demo && <div className="kt-panel kt-chainbox">
            <button type="button" className="kt-link" onClick={() => setChain(!chain)}>{chain ? "Hide" : "Pay from another chain"} ›</button>
            {chain && <Ticket key={`${m.id}-${o}`} m={m} i={o} pet={pet} pets={pets} holding={0} fresh={!pos} onDone={done} accent="#2ebd85" compact buyOnly />}
          </div>}
        </div>
        <div className="kt-right">
          <div className="kt-panel kt-pairs">
            <input className="kt-search" placeholder="Search pets" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pets" />
            <div className="kt-prow kt-lhead"><span>Pair</span><span>Price</span><span>Points</span></div>
            {pairs.map((r) => <button key={r.id} type="button" className={`kt-prow${r.i === o ? " is-on" : ""}`} onClick={() => go(r.i)}><span>{r.p && <img src={r.p.art} alt="" width={18} height={18} />}<b>{sym(r.p, r.id, seasonOf(m))}</b></span><span>{(m.prices[r.i] / 1e6).toFixed(3)}</span><span>{r.pts}</span></button>)}
          </div>
          {!demo && <div className="kt-alertbox"><AlertCard m={m} i={o} pets={pets} /></div>}
          <div className="kt-panel kt-tape">
            <div className="kt-ptitle">Market trades</div>
            <div className="kt-trow kt-lhead"><span>Price</span><span>NEAR</span><span>Time</span></div>
            {(md?.trades ?? []).filter((t) => t.outcome === o).slice(-14).reverse().map((t, k) => <div key={k} className="kt-trow"><span className={t.buy ? "is-up" : "is-dn"}>{(t.price_after / 1e6).toFixed(3)}</span><span>{nearFmt(yocto(t.near))}</span><span>{new Date(ms(t.at)).toISOString().slice(5, 16).replace("T", " ")}</span></div>)}
            {!(md?.trades ?? []).some((t) => t.outcome === o) && <p className="kt-note">No trades on this pet yet.</p>}
          </div>
        </div>
      </div>
      {holdings}
      <div className="kt-rules"><div className="ko-card"><Timeline m={m} /></div><ProposalCard m={m} pets={pets} onDone={done} /><NotesCard notes={md?.notes ?? []} /><Rules m={m} pets={pets} /></div>
      <p className="kt-foot">Real NEAR, no limits; you can lose what you put in. 18+, and only where this is legal for you. <Link href="/odds/rules">How Kibble Odds works</Link></p>
    </div>
  );
}
