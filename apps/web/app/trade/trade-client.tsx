"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWallet, describeTxError } from "@/lib/wallet";
import { candles, prices, proceedsFor, sharesFor, toYocto, yocto } from "@/lib/odds-math";
import { NotLive, ODDS, FEE, left, ms, nearFmt, title, useHistory, useMarket, useOdds, usePositions, type Market, type PetMeta } from "../odds/shared";
import "../odds/odds.css";

/* Trade (Binance daylight, Trade B): the same shares as Predict, shown as pairs (JUDGE-WIN/NEAR)
   with candles, a price ladder and a two-sided order form. There is no order book: the market
   maker always quotes, so the ladder lists the real price after buying or selling each size. */

const BUCKETS = { "15m": 9e5, "1H": 3.6e6, "4H": 1.44e7, "1D": 8.64e7 } as const;
type Bucket = keyof typeof BUCKETS;
const sym = (p?: PetMeta, id?: string) => `${(p?.name ?? `#${id}`).toUpperCase()}-WIN`;

function Candles({ series, vols, bucket }: { series: Array<{ at: number; p: number }>; vols: Array<{ at: number; v: number }>; bucket: Bucket }) {
  const to = Date.now();
  const from = Math.max(series[0]?.at ?? to - 86_400_000, to - BUCKETS[bucket] * 48);
  const pts = series.map((s) => ({ at: s.at, p: s.p, v: vols.find((v) => v.at === s.at)?.v ?? 0 }));
  const cs = candles(pts, BUCKETS[bucket], from, to);
  const W = 820, H = 380, volH = 70, ch = H - volH - 20;
  const lo = Math.max(0, Math.min(...cs.map((c) => c.l)) - 0.02), hi = Math.min(1, Math.max(...cs.map((c) => c.h)) + 0.02);
  const Y = (v: number) => 8 + ch * (1 - (v - lo) / Math.max(hi - lo, 0.01));
  const cw = (W - 64) / Math.max(cs.length, 1);
  const vmax = Math.max(...cs.map((c) => c.v), 0.0001);
  const ma = (per: number) => cs.map((_, i) => { const s = cs.slice(Math.max(0, i - per + 1), i + 1); return s.reduce((a, c) => a + c.c, 0) / s.length; });
  const last = cs[cs.length - 1]?.c ?? 0;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Price candles with moving averages and volume">
      {[0, 1, 2, 3, 4].map((k) => { const v = lo + ((hi - lo) * k) / 4; return <g key={k}><line x1={0} x2={W - 60} y1={Y(v)} y2={Y(v)} className="kt-grid" /><text x={W - 56} y={Y(v) + 4} className="kt-axis">{v.toFixed(3)}</text></g>; })}
      {cs.map((c, i) => { const x = i * cw + cw / 2; const up = c.c >= c.o; return <g key={i} className={up ? "kt-up" : "kt-dn"}><line x1={x} x2={x} y1={Y(c.h)} y2={Y(c.l)} strokeWidth={1} /><rect x={x - cw * 0.33} y={Y(Math.max(c.o, c.c))} width={cw * 0.66} height={Math.max(1.5, Math.abs(Y(c.o) - Y(c.c)))} /><rect x={x - cw * 0.33} y={H - 8 - (c.v / vmax) * (volH - 10)} width={cw * 0.66} height={(c.v / vmax) * (volH - 10)} opacity={0.5} /></g>; })}
      <polyline points={ma(3).map((v, i) => `${i * cw + cw / 2},${Y(v)}`).join(" ")} fill="none" stroke="#f0b90b" strokeWidth={1.4} />
      <polyline points={ma(7).map((v, i) => `${i * cw + cw / 2},${Y(v)}`).join(" ")} fill="none" stroke="#c46cf0" strokeWidth={1.4} />
      <line x1={0} x2={W - 60} y1={Y(last)} y2={Y(last)} stroke="#2ebd85" strokeDasharray="3 3" />
      <rect x={W - 60} y={Y(last) - 9} width={58} height={18} fill="#2ebd85" rx={2} /><text x={W - 56} y={Y(last) + 4} className="kt-tag">{last.toFixed(3)}</text>
      <line x1={0} x2={W - 60} y1={H - volH - 12} y2={H - volH - 12} className="kt-grid" />
    </svg>
  );
}

function Ladder({ m, o }: { m: Market; o: number }) {
  const q = m.shares.map(yocto), b = yocto(m.b), now = m.prices[o] / 1e6;
  const asks = [8, 5, 3, 2, 1, 0.5].map((n) => { const sh = sharesFor(q, b, o, n * (1 - FEE)); const a = q.slice(); a[o] += sh; return { price: prices(a, b)[o], size: sh, near: n }; });
  // sells can only return shares people hold; once the size reaches all of them, stop
  const bids = [0.5, 1, 2, 3, 5, 8].map((n) => { const sh = Math.min(q[o], n / Math.max(now, 0.01)); const a = q.slice(); a[o] -= sh; return { price: prices(a, b)[o], size: sh, near: proceedsFor(q, b, o, sh) * (1 - FEE) }; })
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
  const [spend, setSpend] = useState(1);
  const [sell, setSell] = useState(0);
  const [busy, setBusy] = useState<"buy" | "sell" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setSell(holding), [holding]);
  const q = m.shares.map(yocto), b = yocto(m.b);
  const getSh = sharesFor(q, b, o, Math.max(0, spend * (1 - FEE) - (fresh ? 0.002 : 0)));
  const getNear = proceedsFor(q, b, o, Math.min(sell, holding)) * (1 - FEE);
  const go = async (side: "buy" | "sell") => {
    setBusy(side); setNote(null);
    try {
      if (side === "buy") await wallet.call(ODDS, "buy", { market_id: m.id, outcome: o, min_shares: toYocto(getSh * 0.97) }, toYocto(spend), "100000000000000");
      else await wallet.call(ODDS, "sell", { market_id: m.id, outcome: o, shares: toYocto(Math.min(sell, holding)), min_near: toYocto(getNear * 0.97) }, "0", "60000000000000");
      setNote(side === "buy" ? `Bought ${nearFmt(getSh)} shares.` : `Sold for ${nearFmt(getNear)} NEAR.`);
      onDone();
    } catch (e) { setNote(describeTxError(e, "The order did not go through")); } finally { setBusy(null); }
  };
  const S = sym(pet, m.outcomes[o]);
  return (
    <div className="kt-panel kt-form">
      <div className="kt-ftabs"><b>Spot</b><Link href={`/predict`}>Predict view</Link><span className="kt-fsub">Market order · pay from any chain on Predict</span></div>
      <div className="kt-sides">
        <div className="kt-side">
          <div className="kt-field"><span>Price</span><span>Market ({(m.prices[o] / 1e6).toFixed(3)})</span></div>
          <label className="kt-field"><span>Spend</span><input inputMode="decimal" value={spend} onChange={(e) => setSpend(Math.max(0, Number(e.target.value) || 0))} aria-label="NEAR to spend" /><em>NEAR</em></label>
          <div className="kt-pcts">{[1, 2, 5, 10].map((v) => <button key={v} type="button" onClick={() => setSpend(v)}>{v}</button>)}</div>
          <div className="kt-hint"><span>Get ≈ {nearFmt(getSh)} shares</span><span>pays {nearFmt(getSh)} if it wins</span></div>
          {!wallet.account ? <button type="button" className="kt-buy" onClick={() => wallet.connect()}>Connect wallet</button> : <button type="button" className="kt-buy" disabled={!m.open || busy !== null || spend < 0.01} onClick={() => go("buy")}>{busy === "buy" ? "Sign in your wallet" : `Buy ${S}`}</button>}
        </div>
        <div className="kt-side">
          <div className="kt-field"><span>Price</span><span>Market ({Math.max(0, m.prices[o] / 1e6 - 0.005).toFixed(3)})</span></div>
          <label className="kt-field"><span>Sell</span><input inputMode="decimal" value={sell} onChange={(e) => setSell(Math.max(0, Number(e.target.value) || 0))} aria-label="Shares to sell" /><em>shares</em></label>
          <div className="kt-pcts">{[0.25, 0.5, 0.75, 1].map((v) => <button key={v} type="button" onClick={() => setSell(+(holding * v).toFixed(4))}>{v * 100}%</button>)}</div>
          <div className="kt-hint"><span>Get ≈ {nearFmt(getNear)} NEAR</span><span>hold {nearFmt(holding)}</span></div>
          <button type="button" className="kt-sell" disabled={!m.open || busy !== null || holding <= 0 || sell <= 0 || !wallet.account} onClick={() => go("sell")}>{busy === "sell" ? "Sign in your wallet" : `Sell ${S}`}</button>
        </div>
      </div>
      {note && <p className="kt-note">{note}</p>}
      {!m.open && <p className="kt-note">This market has closed; trading is over.</p>}
    </div>
  );
}

export function TradeClient() {
  const params = useSearchParams();
  const { data, error, reload } = useOdds();
  const wallet = useWallet();
  const { positions, reload: reloadPos } = usePositions(wallet.account);
  const [mid, setMid] = useState<string | null>(params.get("m"));
  const [o, setO] = useState(Number(params.get("o") ?? 0) || 0);
  const [bucket, setBucket] = useState<Bucket>("1H");
  const [search, setSearch] = useState("");
  const pets = data?.pets ?? {};
  const open = useMemo(() => (data?.markets ?? []).filter((m) => m.status === "open"), [data]);
  useEffect(() => { if (!mid && open[0]) setMid(open[0].id); }, [open, mid]);
  const { data: md, reload: reloadM } = useMarket(mid);
  const m = md?.market ?? open.find((x) => x.id === mid);
  const hist = useHistory(m, md?.trades ?? []);
  const done = () => { reload(); reloadM(); reloadPos(); };

  if (error) return <div className="kt-panel kt-note">{error}</div>;
  if (!data) return <div className="kt-panel kt-note">Reading the markets…</div>;
  if (!data.live) return <NotLive />;
  if (!m) return <div className="kt-panel kt-note">No open markets right now. Featured duels open six hours before 12:00 and 18:00 UTC; the Sunday market opens on Monday.</div>;

  const pet = pets[m.outcomes[o]];
  const series = hist.map((h) => ({ at: h.at, p: h.p[o] ?? 0 }));
  const vols = (md?.trades ?? []).filter((t) => t.outcome === o).map((t) => ({ at: ms(t.at), v: yocto(t.near) }));
  const now = m.prices[o] / 1e6, start = series[0]?.p ?? now;
  const hi = Math.max(...series.map((s) => s.p)), lo = Math.min(...series.map((s) => s.p));
  const pos = positions.find((p) => p.market_id === m.id);
  const pairs = open.flatMap((x) => x.outcomes.map((id, i) => ({ x, i, id, p: pets[id] }))).filter((r) => !search || (r.p?.name ?? r.id).toLowerCase().includes(search.toLowerCase()));
  const chg = (now - start) * 100;
  return (
    <div className="kt-wrap">
      <div className="kt-panel kt-ticker">
        <span className="kt-pair">{pet && <img src={pet.art} alt="" width={30} height={30} />}<span><b>{sym(pet, m.outcomes[o])}/NEAR</b><em>{title(m, pets)}</em></span></span>
        <span className="kt-big"><b className={chg >= 0 ? "is-up" : "is-dn"}>{now.toFixed(3)}</b><em>{Math.round(now * 100)}% chance</em></span>
        {[["Change", `${chg >= 0 ? "+" : ""}${chg.toFixed(1)} pts`, chg >= 0 ? "is-up" : "is-dn"], ["High", hi.toFixed(3), ""], ["Low", lo.toFixed(3), ""], ["Volume (NEAR)", nearFmt(yocto(m.volume)), ""], ["Pays if it wins", "1.000", ""], ["Closes", m.open ? `in ${left(m.close_at)}` : "closed", ""]].map(([k, v, c]) => <span key={k} className="kt-stat"><em>{k}</em><b className={c}>{v}</b></span>)}
      </div>
      <div className="kt-main">
        <Ladder m={m} o={o} />
        <div className="kt-center">
          <div className="kt-panel">
            <div className="kt-ctabs"><b>Chart</b><span className="kt-ma"><i style={{ color: "#f0b90b" }}>MA(3)</i><i style={{ color: "#c46cf0" }}>MA(7)</i></span><span className="kt-buckets">{(Object.keys(BUCKETS) as Bucket[]).map((k) => <button key={k} type="button" className={bucket === k ? "is-on" : ""} onClick={() => setBucket(k)}>{k}</button>)}</span></div>
            <div style={{ padding: "6px 8px 8px" }}><Candles series={series} vols={vols} bucket={bucket} /></div>
          </div>
          <OrderForm m={m} o={o} pet={pet} holding={pos ? yocto(pos.shares[o] ?? "0") : 0} fresh={!pos} onDone={done} />
        </div>
        <div className="kt-right">
          <div className="kt-panel kt-pairs">
            <input className="kt-search" placeholder="Search pets" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search pets" />
            <div className="kt-prow kt-lhead"><span>Pair</span><span>Price</span><span>Market</span></div>
            {pairs.map((r) => <button key={`${r.x.id}-${r.i}`} type="button" className={`kt-prow${r.x.id === m.id && r.i === o ? " is-on" : ""}`} onClick={() => { setMid(r.x.id); setO(r.i); }}><span>{r.p && <img src={r.p.art} alt="" width={18} height={18} />}<b>{sym(r.p, r.id)}</b></span><span>{(r.x.prices[r.i] / 1e6).toFixed(3)}</span><span>{r.x.kind.kind === "tournament" ? "Sunday" : `Duel #${r.x.kind.duel_id}`}</span></button>)}
          </div>
          <div className="kt-panel kt-tape">
            <div className="kt-ptitle">Market trades</div>
            <div className="kt-trow kt-lhead"><span>Price</span><span>NEAR</span><span>Time</span></div>
            {(md?.trades ?? []).filter((t) => t.outcome === o).slice(-14).reverse().map((t, k) => <div key={k} className="kt-trow"><span className={t.buy ? "is-up" : "is-dn"}>{(t.price_after / 1e6).toFixed(3)}</span><span>{nearFmt(yocto(t.near))}</span><span>{new Date(ms(t.at)).toISOString().slice(11, 19)}</span></div>)}
            {!(md?.trades ?? []).some((t) => t.outcome === o) && <p className="kt-note">No trades on this pet yet.</p>}
          </div>
        </div>
      </div>
      <div className="kt-panel kt-hold">
        <div className="kt-htabs"><b>Holdings</b><Link href="/predict#positions">Claims on Predict</Link></div>
        <div className="kt-hrow kt-lhead"><span>Pair</span><span>Shares</span><span>Value now</span><span>Paid</span><span>Status</span></div>
        {positions.flatMap((p) => { const x = data.markets.find((y) => y.id === p.market_id); if (!x) return []; return p.shares.map((s, i) => ({ p, x, i, sh: yocto(s) })).filter((r) => r.sh > 0.0001); }).map(({ p, x, i, sh }) => <div key={`${x.id}-${i}`} className="kt-hrow"><b>{sym(pets[x.outcomes[i]], x.outcomes[i])}/NEAR</b><span>{nearFmt(sh)}</span><span>{nearFmt(yocto(p.value_now))}</span><span>{nearFmt(yocto(p.paid_in))}</span><span>{x.open ? "open" : x.status === "resolved" ? (x.winner === i ? "won · claim on Predict" : "lost") : x.status === "void" ? "refund · claim on Predict" : "waiting for the result"}</span></div>)}
        {!wallet.account && <p className="kt-note">Connect a wallet to see your holdings.</p>}
      </div>
      <p className="kt-foot">Real NEAR, no limits; you can lose what you put in. 18+, and only where this is legal for you.</p>
    </div>
  );
}
