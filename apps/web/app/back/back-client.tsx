"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet, describeTxError } from "@/lib/wallet";
import { toYocto, yocto } from "@/lib/odds-math";

/* Back the market (design A, "the vault"): what the pool holds, how much is free and how much backs
   open markets, and a deposit / withdraw box that says exactly what you get. Every number is read
   from odds.kibble.near (pool_info, backer, quote_deposit, quote_withdraw). */

const ODDS = "odds.kibble.near";
const MIN = 1;
type Pool = { total_shares: string; value: string; value_low: string; value_high: string; free: string; reserved: string; max_loss_open: string; open_markets: number };
type Backer = { shares: string; share_ppm: number; deposited: string; withdrawn: string; value_now: string; value: string; pnl: string };
type Data = { pool: Pool | null; backer: Backer | null; depositShares: string | null; withdrawNear: string | null };

const fmt = (y: string | bigint | null | undefined, d = 3) => (y == null ? "–" : yocto(y).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (ppm: number) => `${(ppm / 10_000).toFixed(ppm < 10_000 ? 2 : 1)}%`;
const signed = (y: string) => {
  const n = BigInt(y);
  return `${n >= 0n ? "+" : "−"}${fmt(n >= 0n ? n : -n, 4)}`;
};

export function BackClient() {
  const wallet = useWallet();
  const account = wallet.account;
  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1");
  const [sharesIn, setSharesIn] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const amountNum = Number(amount);
  const amountYocto = Number.isFinite(amountNum) && amountNum > 0 ? toYocto(amountNum) : "";
  const sharesNum = Number(sharesIn);
  const sharesYocto = Number.isFinite(sharesNum) && sharesNum > 0 ? toYocto(sharesNum) : "";

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (account) q.set("account", account);
    if (tab === "deposit" && amountYocto) q.set("amount", amountYocto);
    if (tab === "withdraw" && sharesYocto) q.set("shares", sharesYocto);
    const r = await fetch(`/api/odds/pool?${q}`, { cache: "no-store" });
    const j = (await r.json()) as Data & { error?: string };
    if (!r.ok) throw new Error(j.error ?? "The pool did not answer");
    setData(j);
  }, [account, tab, amountYocto, sharesYocto]);

  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => setError(e instanceof Error ? e.message : "The pool did not answer")), 250);
    return () => clearTimeout(t);
  }, [load]);

  const pool = data?.pool;
  const backer = data?.backer;
  const free = pool ? BigInt(pool.free) : 0n;
  const reserved = pool ? BigInt(pool.reserved) : 0n;
  const total = free + reserved;
  const freePct = total > 0n ? Number((free * 1000n) / total) / 10 : 100;
  const sharePrice = pool && BigInt(pool.total_shares) > 0n ? Number(BigInt(pool.value) * 1_000_000n / BigInt(pool.total_shares)) / 1_000_000 : 1;

  const newShares = data?.depositShares ? BigInt(data.depositShares) : 0n;
  const totalAfter = pool ? BigInt(pool.total_shares) + newShares : 0n;
  const mineAfter = (backer ? BigInt(backer.shares) : 0n) + newShares;
  const shareAfter = totalAfter > 0n ? Number((mineAfter * 1_000_000n) / totalAfter) : 0;
  const payout = data?.withdrawNear ? BigInt(data.withdrawNear) : 0n;
  const tooMuch = tab === "withdraw" && payout > free;
  const overHeld = tab === "withdraw" && backer && sharesYocto ? BigInt(sharesYocto) > BigInt(backer.shares) : false;

  async function submit() {
    setError(null);
    setDone(null);
    try {
      const who = account ?? (await wallet.connect());
      if (!who) return;
      setBusy(true);
      if (tab === "deposit") {
        if (!(amountNum >= MIN)) throw new Error("Back the market with at least 1 NEAR");
        await wallet.call(ODDS, "deposit", {}, amountYocto, "30000000000000");
        setDone(`You backed the market with ${amountNum} NEAR.`);
      } else {
        if (!sharesYocto) throw new Error("How many pool shares?");
        await wallet.call(ODDS, "withdraw", { shares: sharesYocto }, "0", "50000000000000");
        setDone(`You took ${fmt(payout, 4)} NEAR out of the pool.`);
        setSharesIn("");
      }
      await load();
    } catch (e) {
      setError(describeTxError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bk-grid">
      <section className="bk-left">
        <div className="bk-head">
          <span className="bk-lbl">Back the market · Kibble Odds</span>
          <h1>Be part of the house. Earn the house&apos;s fees.</h1>
          <p>Your NEAR joins the pool that backs every Kibble market. You get pool shares. When markets make money, each share is worth more; when they lose, less. Backers earn the house&apos;s half of every trading fee; pets keep theirs.</p>
        </div>

        <div className="bk-stats">
          <div className="bk-card"><span className="bk-lbl">Pool value</span><b className="bk-big">{fmt(pool?.value, 2)} Ⓝ</b><span className="bk-muted">read from the contract</span></div>
          <div className="bk-card"><span className="bk-lbl">One share is worth</span><b className="bk-big">{sharePrice.toFixed(4)} Ⓝ</b><span className="bk-muted">started at 1.0000</span></div>
          <div className="bk-card"><span className="bk-lbl">Open markets</span><b className="bk-big">{pool?.open_markets ?? "–"}</b><span className="bk-muted">most they can still lose: {fmt(pool?.max_loss_open, 3)} Ⓝ</span></div>
        </div>

        <div className="bk-card">
          <div className="bk-row"><span className="bk-lbl">Where the pool&apos;s money is right now</span><Link className="bk-link" href="/predict">see the markets</Link></div>
          <div className="bk-bar" role="img" aria-label={`${fmt(free, 2)} NEAR free, ${fmt(reserved, 2)} NEAR locked`}>
            <span className="bk-free" style={{ width: `${freePct}%` }} />
            <span className="bk-locked" style={{ width: `${100 - freePct}%` }} />
          </div>
          <div className="bk-row bk-small">
            <span><b className="bk-ok">{fmt(free, 2)} Ⓝ free</b> · you can withdraw from this</span>
            <span><b className="bk-warn">{fmt(reserved, 2)} Ⓝ locked</b> · set aside so every open market can pay out; it comes back as they end</span>
          </div>
        </div>

        {backer && BigInt(backer.shares) > 0n && (
          <div className="bk-card bk-mine">
            <span className="bk-lbl">Your position · {account}</span>
            <div className="bk-minegrid">
              <div><span className="bk-muted">Share of the pool</span><b>{pct(backer.share_ppm)}</b></div>
              <div><span className="bk-muted">Worth now</span><b>{fmt(backer.value, 4)} Ⓝ</b></div>
              <div><span className="bk-muted">Put in</span><b>{fmt(backer.deposited, 4)} Ⓝ</b></div>
              <div><span className="bk-muted">Profit so far</span><b className={BigInt(backer.pnl) >= 0n ? "bk-ok" : "bk-bad"}>{signed(backer.pnl)} Ⓝ</b></div>
            </div>
          </div>
        )}

        <ul className="bk-how">
          <li><b>Every bet has someone on the other side.</b> The pool sets aside each market&apos;s worst case before it opens, so winners are always paid.</li>
          <li><b>Fair to whoever stays.</b> While markets are open, deposits are priced at the pool&apos;s best case and withdrawals at its worst, so nobody can jump in ahead of a known win or out ahead of a known loss.</li>
          <li><b>Results are provable.</b> Riddle markets settle only on the AI referee&apos;s signed verdict, checked by the contract.</li>
        </ul>
      </section>

      <aside className="bk-box">
        <div className="bk-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "deposit"} className={tab === "deposit" ? "on" : ""} onClick={() => { setTab("deposit"); setDone(null); setError(null); }}>Deposit</button>
          <button role="tab" aria-selected={tab === "withdraw"} className={tab === "withdraw" ? "on" : ""} onClick={() => { setTab("withdraw"); setDone(null); setError(null); }}>Withdraw</button>
        </div>

        {tab === "deposit" ? (
          <>
            <label className="bk-lbl" htmlFor="bk-amount">Amount (at least 1 NEAR)</label>
            <div className="bk-input"><input id="bk-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /><span>NEAR</span></div>
            <dl className="bk-dl">
              <div><dt>You get</dt><dd>{newShares > 0n ? `${fmt(newShares, 4)} pool shares` : "–"}</dd></div>
              <div><dt>Your share of the pool after</dt><dd>{newShares > 0n ? pct(shareAfter) : "–"}</dd></div>
              <div><dt>Your share of the house&apos;s fees</dt><dd>{newShares > 0n ? pct(shareAfter) : "–"}</dd></div>
              <div><dt>Withdraw</dt><dd>any time, from the free part</dd></div>
            </dl>
            <button className="bk-go" disabled={busy || !(amountNum >= MIN)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect a wallet to back the market" : `Back the market with ${amountNum >= MIN ? amountNum : 1} NEAR`}</button>
          </>
        ) : (
          <>
            <label className="bk-lbl" htmlFor="bk-shares">Pool shares to burn</label>
            <div className="bk-input"><input id="bk-shares" inputMode="decimal" value={sharesIn} placeholder="0" onChange={(e) => setSharesIn(e.target.value.replace(/[^\d.]/g, ""))} />
              {backer && <button type="button" className="bk-max" onClick={() => setSharesIn(String(yocto(backer.shares)))}>Max</button>}</div>
            <dl className="bk-dl">
              <div><dt>You hold</dt><dd>{backer ? `${fmt(backer.shares, 4)} shares` : account ? "no shares yet" : "connect to see"}</dd></div>
              <div><dt>You get</dt><dd>{payout > 0n ? `${fmt(payout, 4)} NEAR` : "–"}</dd></div>
              <div><dt>Free to withdraw now</dt><dd>{fmt(free, 3)} NEAR</dd></div>
            </dl>
            {tooMuch && <p className="bk-note bk-warn">Only {fmt(free, 3)} NEAR is free right now; the rest unlocks as open markets end. Try fewer shares.</p>}
            {overHeld && <p className="bk-note bk-bad">You don&apos;t hold that many shares.</p>}
            <button className="bk-go" disabled={busy || !sharesYocto || tooMuch || Boolean(overHeld)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect a wallet" : "Withdraw"}</button>
          </>
        )}
        {done && <p className="bk-note bk-ok" role="status">{done}</p>}
        {error && <p className="bk-note bk-bad" role="alert">{error}</p>}
        <p className="bk-risk">You can lose part of what you put in if markets go against the house. Pets never move your money. <Link href="/odds/rules">How the markets work</Link></p>
      </aside>
    </div>
  );
}
