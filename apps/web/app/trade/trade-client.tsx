"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWallet, describeTxError } from "@/lib/wallet";
import { candles, prices, proceedsFor, sharesFor, toYocto, yocto } from "@/lib/odds-math";
import { NotLive, NotesCard, ODDS, Positions, ProposalCard, buyFee, sellFee, Rules, SEASON_NAMES, Ticket, Timeline, useDecimal, left, ms, nearFmt, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta } from "../odds/shared";
import "../odds/odds.css";

/* Trade (Binance daylight, Trade B), after the split Isaac chose on 24 Oct: season shares only.
   The home is the season's standings table (share price, change, sparkline, Sunday points); a pet
   opens as a pair (JUDGE-S1/NEAR) with candles, the season's events, a price ladder and a two-sided
   order form. There is no order book: the market maker always quotes, so the ladder lists the real
   price after buying or selling each size. Quick questions live on Predict. */

const BUCKETS = { "1H": 3.6e6, "4H": 1.44e7, "1D": 8.64e7 } as const;
type Bucket = keyof typeof BUCKETS;
const sym = (p?: PetMeta, id?: string, season = "S1") => `${(p?.name ?? `#${id}`).toUpperCase()}-${season}`;
const seasonOf = (m: Market) => (m.kind.kind === "season" ? m.kind.season : "S1");
type Standing = { id: string; points: number; titles: number; won: number; played: number; events: Array<{ week: string; text: string; points: number }> };
type SeasonInfo = { season: { id: string; name: string; start: number; end: number; sundays: number[] } | null; marketId?: string | null; rows?: Standing[]; played?: number; total?: number };

function useSeason() {
  const [s, setS] = useState<SeasonInfo | null>(null);
  useEffect(() => { const load = () => fetch("/api/odds/season").then((r) => r.json()).then((d) => { if (!d.error) setS(d); }).catch(() => undefined); load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  return s;
}

function Spark({ pts, w = 120, h = 34 }: { pts: number[]; w?: number; h?: number }) {
  if (pts.length < 2) return <svg width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const Y = (v: number) => 3 + (h - 6) * (1 - (v - lo) / Math.max(hi - lo, 1e-6));
  const up = pts[pts.length - 1] >= pts[0];
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><polyline points={pts.map((v, i) => `${((i * w) / (pts.length - 1)).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} fill="none" stroke={up ? "#2ebd85" : "#f6465d"} strokeWidth={1.8} /></svg>;
}

function Candles({ series, vols, bucket }: { series: Array<{ at: number; p: number }>; vols: Array<{ at: number; v: number }>; bucket: Bucket }) {
  const to = Date.now();
  const from = Math.max(series[0]?.at ?? to - 86_400_000, to - BUCKETS[bucket] * 48);
  const pts = series.map((s) => ({ at: s.at, p: s.p, v: vols.find((v) => v.at === s.at)?.v ?? 0 }));
  const cs = candles(pts, BUCKETS[bucket], from, to);
  // drawn at its real width, so the price labels stay readable on a phone
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(820);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 520 ? 300 : 380, volH = W < 520 ? 54 : 70, ch = H - volH - 20;
  const lo = Math.max(0, Math.min(...cs.map((c) => c.l)) - 0.02), hi = Math.min(1, Math.max(...cs.map((c) => c.h)) + 0.02);
  const Y = (v: number) => 8 + ch * (1 - (v - lo) / Math.max(hi - lo, 0.01));
  const cw = (W - 64) / Math.max(cs.length, 1);
  const vmax = Math.max(...cs.map((c) => c.v), 0.0001);
  const ma = (per: number) => cs.map((_, i) => { const s = cs.slice(Math.max(0, i - per + 1), i + 1); return s.reduce((a, c) => a + c.c, 0) / s.length; });
  const last = cs[cs.length - 1]?.c ?? 0;
  return (
    <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Price candles with moving averages and volume">
      {[0, 1, 2, 3, 4].map((k) => { const v = lo + ((hi - lo) * k) / 4; return <g key={k}><line x1={0} x2={W - 60} y1={Y(v)} y2={Y(v)} className="kt-grid" /><text x={W - 56} y={Y(v) + 4} className="kt-axis">{v.toFixed(3)}</text></g>; })}
      {cs.map((c, i) => { const x = i * cw + cw / 2; const up = c.c >= c.o; return <g key={i} className={up ? "kt-up" : "kt-dn"}><line x1={x} x2={x} y1={Y(c.h)} y2={Y(c.l)} strokeWidth={1} /><rect x={x - cw * 0.33} y={Y(Math.max(c.o, c.c))} width={cw * 0.66} height={Math.max(1.5, Math.abs(Y(c.o) - Y(c.c)))} /><rect x={x - cw * 0.33} y={H - 8 - (c.v / vmax) * (volH - 10)} width={cw * 0.66} height={(c.v / vmax) * (volH - 10)} opacity={0.5} /></g>; })}
      <polyline points={ma(3).map((v, i) => `${i * cw + cw / 2},${Y(v)}`).join(" ")} fill="none" stroke="#f0b90b" strokeWidth={1.4} />
      <polyline points={ma(7).map((v, i) => `${i * cw + cw / 2},${Y(v)}`).join(" ")} fill="none" stroke="#c46cf0" strokeWidth={1.4} />
      <line x1={0} x2={W - 60} y1={Y(last)} y2={Y(last)} stroke="#2ebd85" strokeDasharray="3 3" />
      <rect x={W - 60} y={Y(last) - 9} width={58} height={18} fill="#2ebd85" rx={2} /><text x={W - 56} y={Y(last) + 4} className="kt-tag">{last.toFixed(3)}</text>
      <line x1={0} x2={W - 60} y1={H - volH - 12} y2={H - volH - 12} className="kt-grid" />
    </svg></div>
  );
}

function Ladder({ m, o }: { m: Market; o: number }) {
  const q = m.shares.map(yocto), b = yocto(m.b), now = m.prices[o] / 1e6;
  const asks = [8, 5, 3, 2, 1, 0.5].map((n) => { const sh = sharesFor(q, b, o, n - buyFee(n, now)); const a = q.slice(); a[o] += sh; return { price: prices(a, b)[o], size: sh, near: n }; });
  // sells can only return shares people hold; once the size reaches all of them, stop
  const bids = [0.5, 1, 2, 3, 5, 8].map((n) => { const sh = Math.min(q[o], n / Math.max(now, 0.01)); const a = q.slice(); a[o] -= sh; return { price: prices(a, b)[o], size: sh, near: (() => { const g = proceedsFor(q, b, o, sh); return g - sellFee(g, sh); })() }; })
    .filter((x, i, all) => x.size > 1e-9 && (i === 0 || x.size > all[i - 1].size + 1e-9));
  const maxS = Math.max(...asks.map((a) => a.size), ...bids.map((x) => x.size), 0.0001);
  const row = (r: { price: number; size: number; near: number }, cls: string) => <div key={`${cls}${r.near}`} className="kt-lrow"><i className={cls} style={{ width: `${(r.size / maxS) * 100}%` }} /><span className={cls}>{r.price.toFixed(3)}</span><span>{nearFmt(r.size)}</span><span>{nearFmt(r.near)}</span></div>;
  return (
    <div className="kt-panel kt-ladder">
      <div className="kt-ptitle">Price ladder</div>
      <div className="kt-lrow kt-lhead"><span>Price</span><span>Shares</span><span>NEAR</span></div>
      {asks.map((a) => row(a, "is-dn"))}
      <div className="kt-mid"><b>{now.toFixed(3)}</b><span>{Math.round(now * 100)}% chance</span></div>
      {bids.length ? bids.map((x) => row(x, "is-up")) : <p className="kt-note">Nobody holds these shares yet, so there is nothing to sell back.</p>}
      <p className="kt-note">The market maker’s live quotes: the price after buying (red) or selling (green) each size. Always fills, no waiting.</p>
    </div>
  );
}

function OrderForm({ m, o, pet, holding, fresh, onDone }: { m: Market; o: number; pet?: PetMeta; holding: number; fresh: boolean; onDone: () => void }) {
  const wallet = useWallet();
  const spendBox = useDecimal(1), sellBox = useDecimal(0);
  const spend = spendBox.value, setSpend = spendBox.set, sell = sellBox.value, setSell = sellBox.set;
  const [busy, setBusy] = useState<"buy" | "sell" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setSell(holding), [holding]);
  const q = m.shares.map(yocto), b = yocto(m.b);
  const avail = Math.max(0, spend - (fresh ? 0.002 : 0));
  const getSh = sharesFor(q, b, o, avail - buyFee(avail, m.prices[o] / 1e6));
  const sellGross = proceedsFor(q, b, o, Math.min(sell, holding));
  const getNear = sellGross - sellFee(sellGross, Math.min(sell, holding));
  const go = async (side: "buy" | "sell") => {
    setBusy(side); setNote(null);
    try {
      if (side === "buy") await wallet.call(ODDS, "buy", { market_id: m.id, outcome: o, min_shares: toYocto(getSh * 0.97) }, toYocto(spend), "100000000000000");
      else await wallet.call(ODDS, "sell", { market_id: m.id, outcome: o, shares: toYocto(Math.min(sell, holding)), min_near: toYocto(getNear * 0.97) }, "0", "60000000000000");
      setNote(side === "buy" ? `Bought ${nearFmt(getSh)} shares.` : `Sold for ${nearFmt(getNear)} NEAR.`);
      onDone();
    } catch (e) { setNote(describeTxError(e, "The order did not go through")); } finally { setBusy(null); }
  };
  const S = sym(pet, m.outcomes[o], seasonOf(m));
  return (
    <div className="kt-panel kt-form">
      <div className="kt-ftabs"><b>Spot</b><span className="kt-fsub">Market order · always fills · pay from another chain below</span></div>
      <div className="kt-sides">
        <div className="kt-side">
          <div className="kt-field"><span>Price</span><span>Market ({(m.prices[o] / 1e6).toFixed(3)})</span></div>
          <label className="kt-field"><span>Spend</span><input inputMode="decimal" value={spendBox.text} onChange={(e) => spendBox.onChange(e.target.value)} aria-label="NEAR to spend" /><em>NEAR</em></label>
          <div className="kt-pcts">{[0.1, 0.5, 1, 5].map((v) => <button key={v} type="button" onClick={() => setSpend(v)}>{v}</button>)}</div>
          <div className="kt-hint"><span>Get ≈ {nearFmt(getSh)} shares</span><span>pays {nearFmt(getSh)} if it tops the season</span></div>
          {!wallet.account ? <button type="button" className="kt-buy" onClick={() => wallet.connect()}>Connect wallet</button> : <button type="button" className="kt-buy" disabled={!m.open || busy !== null || spend < 0.01} onClick={() => go("buy")}>{busy === "buy" ? "Sign in your wallet" : `Buy ${S}`}</button>}
        </div>
        <div className="kt-side">
          <div className="kt-field"><span>Price</span><span>Market ({((m.prices[o] / 1e6) * (1 - 0.04 * (1 - m.prices[o] / 1e6))).toFixed(3)} after fees)</span></div>
          <label className="kt-field"><span>Sell</span><input inputMode="decimal" value={sellBox.text} onChange={(e) => sellBox.onChange(e.target.value)} aria-label="Shares to sell" /><em>shares</em></label>
          <div className="kt-pcts">{[0.25, 0.5, 0.75, 1].map((v) => <button key={v} type="button" onClick={() => setSell(+(holding * v).toFixed(4))}>{v * 100}%</button>)}</div>
          <div className="kt-hint"><span>Get ≈ {nearFmt(getNear)} NEAR</span><span>hold {nearFmt(holding)}</span></div>
          <button type="button" className="kt-sell" disabled={!m.open || busy !== null || holding <= 0 || sell <= 0 || !wallet.account} onClick={() => go("sell")}>{busy === "sell" ? "Sign in your wallet" : `Sell ${S}`}</button>
        </div>
      </div>
      {note && <p className="kt-note">{note}</p>}
      {!m.open ? <p className="kt-note">This market has closed; trading is over.</p>
        : spend > 0 && spend < 0.01 ? <p className="kt-note">The smallest buy is 0.01 NEAR.</p>
        : wallet.account && holding <= 0 ? <p className="kt-note">Sell unlocks once you hold {S} shares.</p> : null}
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
  const list = m.outcomes.map((id, i) => ({ id, i, p: pets[id], now: m.prices[i] / 1e6, week: (m.prices[i] / 1e6 - base(i)) * 100, season: start(i) ? ((m.prices[i] / 1e6 - start(i)) / start(i)) * 100 : 0, st: byId.get(id), spark: [...(before && before.at < weekAgo ? [before] : []), ...hist.filter((h) => h.at >= weekAgo)].map((h) => h.p[i]) }))
    .sort((a, b) => b.now - a.now);
  const shown = tab === "up" ? list.filter((r) => r.week > 0).sort((a, b) => b.week - a.week) : tab === "down" ? list.filter((r) => r.week < 0).sort((a, b) => a.week - b.week) : list;
  const s = info?.season;
  const daysLeft = Math.max(0, Math.ceil((ms(m.close_at) - Date.now()) / 86_400_000));
  const top = list[0];
  const climber = [...list].sort((a, b) => b.week - a.week)[0];
  return (
    <>
      <div className="kt-shead">
        <div><span className="kt-eyebrow">Kibble Odds · Trade</span><h1>{s?.name ?? SEASON_NAMES[seasonOf(m)] ?? "Season"} standings</h1><p>{s ? `${new Date(s.start).toUTCString().slice(5, 11)} – ${new Date(s.end).toUTCString().slice(5, 11)} · ${info?.played ?? 0} of ${info?.total ?? 4} Sundays played · ` : ""}the pet that tops the season pays 1 NEAR a share. Sell any time before.</p></div>
        <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade" className="is-on is-trade"><b>Trade</b><span>season shares · candles</span></Link><a href="#holdings"><b>Mine</b><span>holdings</span></a></nav>
      </div>
      <div className="kt-tiles">
        <div className="kt-panel kt-tile"><em>Season volume</em><b>{nearFmt(yocto(m.volume))} NEAR</b><span>{m.trades} trades</span></div>
        <div className="kt-panel kt-tile"><em>Favourite</em><b>{top?.p?.name ?? "–"}</b><span>{top ? `${Math.round(top.now * 100)}% to top the season` : ""}</span></div>
        <div className="kt-panel kt-tile"><em>Biggest climber this week</em><b>{climber && climber.week > 0 ? climber.p?.name : "–"}</b><span className="is-up">{climber && climber.week > 0 ? `+${climber.week.toFixed(1)} pts` : "no moves yet"}</span></div>
        <div className="kt-panel kt-tile"><em>Days left</em><b>{daysLeft}</b><span>pays {new Date(ms(m.close_at)).toUTCString().slice(0, 11)}</span></div>
      </div>
      <div className="kt-panel kt-table">
        <div className="kt-htabs" role="group" aria-label="Show">{([["all", "All pets"], ["up", "Climbers"], ["down", "Sliders"]] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{t}</button>)}</div>
        <div className="kt-srow kt-lhead"><span>#</span><span>Pet</span><span>Share price</span><span>Since open</span><span>Last 7 days</span><span>Points</span><span>Sundays</span><span /></div>
        {shown.map((r, k) => (
          <div key={r.id} className="kt-srow" role="button" tabIndex={0} aria-label={`Open ${r.p?.name ?? r.id}`} onClick={() => onOpen(r.i)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(r.i); } }}>
            <span className="kt-rank">{tab === "all" ? k + 1 : ""}</span>
            <span className="kt-spet">{r.p && <img src={r.p.art} alt="" width={34} height={34} />}<span><b>{r.p?.name ?? `#${r.id}`}</b><em>{sym(r.p, r.id, seasonOf(m))} · level {r.p?.level ?? "?"}</em></span></span>
            <b className="kt-mono">{r.now.toFixed(3)}</b>
            <span className={`kt-mono ${r.season >= 0 ? "is-up" : "is-dn"}`}>{r.season >= 0 ? "+" : ""}{r.season.toFixed(1)}%</span>
            <span className="kt-spark"><Spark pts={r.spark} /></span>
            <span className="kt-mono">{r.st?.points ?? 0}</span>
            <span className="kt-mono kt-sund">{r.st?.titles ? `${r.st.titles} title${r.st.titles > 1 ? "s" : ""}` : r.st?.played ? `played ${r.st.played}` : "–"}</span>
            <span className="kt-sbtns"><button type="button" className="kt-mbuy" onClick={(e) => { e.stopPropagation(); onOpen(r.i); }}>Buy</button><button type="button" className="kt-msell" onClick={(e) => { e.stopPropagation(); onOpen(r.i); }}>Sell</button></span>
          </div>
        ))}
        {!shown.length && <p className="kt-note">{tab === "up" ? "Nobody has climbed this week yet." : "Nobody has slid this week."}</p>}
      </div>
      <div className="kt-panel kt-how"><b>How a season pays</b><span>Each price is the market’s chance that the pet finishes the season with the most Sunday-tournament points: 1 for playing, 1 for each riddle won, 1 more for the title. Sundays are run by the house with no owner whispers, so nobody can farm points. Ties go to more titles, more riddles won, then the higher level. At the end the top pet’s shares pay 1 NEAR each; if no pet scores, everyone is refunded.</span></div>
    </>
  );
}

export function TradeClient() {
  const params = useSearchParams();
  const { data, error, reload } = useOdds();
  const info = useSeason();
  const wallet = useWallet();
  const { positions, markets: held, reload: reloadPos } = usePositions(wallet.account);
  const [o, setO] = useState<number | null>(params.get("o") !== null && params.get("m") ? Number(params.get("o")) || 0 : null);
  const [bucket, setBucket] = useState<Bucket>("4H");
  const [search, setSearch] = useState("");
  const [chain, setChain] = useState(false);
  const pets = data?.pets ?? {};
  const seasons = useMemo(() => (data?.markets ?? []).filter((m) => m.kind.kind === "season"), [data]);
  const sm = seasons.find((m) => m.id === (params.get("m") ?? info?.marketId)) ?? seasons.find((m) => m.status === "open") ?? seasons[0];
  const { data: md, reload: reloadM } = useMarket(sm?.id ?? null);
  const m = md?.market ?? sm;
  const hist = useHistory(m, md?.trades ?? []);
  const done = () => { reload(); reloadM(); reloadPos(); };
  useEffect(() => { if (m && o !== null && (o < 0 || o >= m.outcomes.length)) setO(0); }, [m, o]);
  const go = (next: number | null) => {
    setO(next);
    const u = new URL(window.location.href);
    if (next === null) { u.searchParams.delete("m"); u.searchParams.delete("o"); } else { u.searchParams.set("m", m?.id ?? ""); u.searchParams.set("o", String(next)); }
    window.history.replaceState(null, "", u);
    window.scrollTo({ top: 0 });
  };

  if (error) return <div className="kt-panel kt-note">{error}</div>;
  if (!data) return <div className="kt-panel kt-note">Reading the markets…</div>;
  if (!data.live) return <NotLive />;
  if (!m) return (
    <div className="kt-wrap"><div className="kt-panel kt-empty"><nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today’s questions · pick and sell</span></Link><Link href="/trade" className="is-on is-trade"><b>Trade</b><span>season shares · candles</span></Link></nav><span className="kt-eyebrow">Kibble Odds · Trade</span><h1>{info?.season?.name ?? "Season 1"} opens soon</h1><p>Season shares: one per pet, priced all season by every Sunday result, paying 1 NEAR a share for the pet that tops the season. The market opens on its own within the hour once the house pool can fund it.</p><Link href="/predict">Today’s questions are on Predict ›</Link></div></div>
  );

  const holdings = (
    <div className="kt-holdings" id="holdings">
      <Positions positions={positions} markets={data.markets} held={held} pets={pets} only={(x) => x.kind.kind === "season"} onPick={(id, i) => { if (id === m.id) go(i); }} onDone={done} accent="#2ebd85" />
    </div>
  );

  if (o === null) {
    return (
      <div className="kt-wrap">
        <Standings m={m} pets={pets} info={info} hist={hist} onOpen={(i) => go(i)} />
        {holdings}
        <p className="kt-foot">Real NEAR, no limits; you can lose what you put in. 18+, and only where this is legal for you. <Link href="/odds/rules">How Kibble Odds works</Link></p>
      </div>
    );
  }

  if (o >= m.outcomes.length) return null; // a link to an outcome this market doesn't have: reset below
  const pet = pets[m.outcomes[o]];
  const series = hist.map((h) => ({ at: h.at, p: h.p[o] ?? 0 }));
  const vols = (md?.trades ?? []).filter((t) => t.outcome === o).map((t) => ({ at: ms(t.at), v: yocto(t.near) }));
  const now = m.prices[o] / 1e6, start = series[0]?.p ?? now;
  const hi = Math.max(...series.map((s) => s.p)), lo = Math.min(...series.map((s) => s.p));
  const pos = positions.find((p) => p.market_id === m.id);
  const st = info?.rows?.find((r) => r.id === m.outcomes[o]);
  const pairs = m.outcomes.map((id, i) => ({ i, id, p: pets[id], pts: info?.rows?.find((r) => r.id === id)?.points ?? 0 })).filter((r) => !search || (r.p?.name ?? r.id).toLowerCase().includes(search.toLowerCase())).sort((a, b) => m.prices[b.i] - m.prices[a.i]);
  const chg = (now - start) * 100;
  return (
    <div className="kt-wrap">
      <button type="button" className="kt-back" onClick={() => go(null)}>‹ {info?.season?.name ?? "Season"} standings</button>
      <div className="kt-panel kt-ticker">
        <span className="kt-pair">{pet && <img src={pet.art} alt="" width={30} height={30} />}<span><b>{sym(pet, m.outcomes[o], seasonOf(m))}/NEAR</b><em>{title(m, pets)} · ends {new Date(ms(m.close_at)).toUTCString().slice(5, 11)}</em></span></span>
        <span className="kt-big"><b className={chg >= 0 ? "is-up" : "is-dn"}>{now.toFixed(3)}</b><em>{Math.round(now * 100)}% chance to top the season</em></span>
        {[["Season change", `${chg >= 0 ? "+" : ""}${chg.toFixed(1)} pts`, chg >= 0 ? "is-up" : "is-dn"], ["Season high", hi.toFixed(3), ""], ["Season low", lo.toFixed(3), ""], ["Volume (NEAR)", nearFmt(yocto(m.volume)), ""], ["Points", String(st?.points ?? 0), ""], ["Closes", m.open ? `in ${left(m.close_at)}` : "closed", ""]].map(([k, v, c]) => <span key={k} className="kt-stat"><em>{k}</em><b className={c}>{v}</b></span>)}
      </div>
      <div className="kt-main">
        <Ladder m={m} o={o} />
        <div className="kt-center">
          <div className="kt-panel">
            <div className="kt-ctabs"><b>Chart</b><span className="kt-ma"><i style={{ color: "#f0b90b" }}>MA(3)</i><i style={{ color: "#c46cf0" }}>MA(7)</i></span><span className="kt-buckets">{(Object.keys(BUCKETS) as Bucket[]).map((k) => <button key={k} type="button" className={bucket === k ? "is-on" : ""} onClick={() => setBucket(k)}>{k}</button>)}</span></div>
            <div style={{ padding: "6px 8px 8px" }}><Candles series={series} vols={vols} bucket={bucket} /></div>
            <div className="kt-events">{st?.events.length ? st.events.map((e) => <span key={e.week} className={e.points >= 3 ? "is-up" : ""}>{e.week.slice(5)} · {e.text} · +{e.points}</span>) : <span>No Sunday played yet this season. Points arrive every Sunday at 10:00 UTC.</span>}</div>
          </div>
          <OrderForm m={m} o={o} pet={pet} holding={pos ? yocto(pos.shares[o] ?? "0") : 0} fresh={!pos} onDone={done} />
          <div className="kt-panel kt-chainbox">
            <button type="button" className="kt-link" onClick={() => setChain(!chain)}>{chain ? "Hide" : "Pay from another chain"} ›</button>
            {chain && <Ticket key={`${m.id}-${o}`} m={m} i={o} pet={pet} pets={pets} holding={0} fresh={!pos} onDone={done} accent="#2ebd85" compact buyOnly />}
          </div>
        </div>
        <div className="kt-right">
          <div className="kt-panel kt-pairs">
            <input className="kt-search" placeholder="Search pets" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pets" />
            <div className="kt-prow kt-lhead"><span>Pair</span><span>Price</span><span>Points</span></div>
            {pairs.map((r) => <button key={r.id} type="button" className={`kt-prow${r.i === o ? " is-on" : ""}`} onClick={() => go(r.i)}><span>{r.p && <img src={r.p.art} alt="" width={18} height={18} />}<b>{sym(r.p, r.id, seasonOf(m))}</b></span><span>{(m.prices[r.i] / 1e6).toFixed(3)}</span><span>{r.pts}</span></button>)}
          </div>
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
