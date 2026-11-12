"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet, describeTxError } from "@/lib/wallet";
import { toYocto, yocto } from "@/lib/odds-math";
import type { Exposure } from "@/lib/odds";
import { num, rule } from "@/lib/odds-rules";
import { RNearCard } from "./rnear-card";

/* Earn: the Kibble Liquidity Pool, KLP (Isaac's picks 4 Nov: A, B, A, C, B). The vault band; where the
   pool's money is, market by market; the receipt box to deposit or withdraw; your position in plain words;
   five things to know, each from a line of the contract, with an FAQ under them. Every number is read from
   odds.kibble.near (pool_info, backer, quote_deposit, quote_withdraw, lp_unlock_at, unsettled, upgrade_10). */

const ODDS = "odds.kibble.near";
/** The smallest deposit and Kibble's fee on gains (pool.rs MIN_DEPOSIT, PERF_FEE_BPS), from lib/odds-rules. */
const MIN = Number(rule("minDeposit").value);
const MIN_TXT = num("minDeposit");
const PERF = rule("perfFee").value;
/** The odds contract's source at the commit deployed (odds upgrade 20), so each link keeps pointing at its line. */
const SRC = "https://github.com/isaacessuman/kibble/blob/be247d7157647898b3db6592521bb8b277a1c6d6/contracts/odds/src/";
type Pool = { total_shares: string; value: string; value_low: string; value_high: string; free: string; reserved: string; max_loss_open: string; open_markets: number };
type Backer = { shares: string; share_ppm: number; deposited: string; withdrawn: string; value_now: string; value: string; pnl: string };
type Data = { pool: Pool | null; backer: Backer | null; depositShares: string | null; withdrawNear: string | null; withdrawGross?: string | null; unlock?: { deposit_at: string; withdraw_at: string } | null; houseShare?: number | null; exposure?: Exposure[] | null };

const fmt = (y: string | bigint | null | undefined, d = 3) => (y == null ? "–" : yocto(y).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
/** Rounded down, for amounts a person may type back (shares they hold): never shows more than there is. */
const fmtDown = (y: string | bigint, d = 4) => (Math.floor(yocto(y) * 10 ** d) / 10 ** d).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Kept from an account's first deposit for its records' storage (contracts/odds pool.rs LP_STORAGE). */
const LP_STORAGE = 0.003;
/** A withdrawal may not leave fewer shares than this behind (pool.rs: dust): withdraw all, or keep more. */
const DUST = 10n ** 21n;
const pct = (ppm: number) => `${(ppm / 10_000).toFixed(ppm < 10_000 ? 2 : 1)}%`;
const big = (s?: string | null) => (s ? BigInt(s) : 0n);
/** "Wed 4 Nov, 04:30 UTC", built by hand: Node and the browser format toLocaleString differently, which broke hydration. */
const utc = (ms: number) => {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0");
  return `${"Sun Mon Tue Wed Thu Fri Sat".split(" ")[d.getUTCDay()]} ${d.getUTCDate()} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getUTCMonth()]}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
};
const nsMs = (ns?: string) => (ns ? Number(BigInt(ns) / 1_000_000n) : 0);
const KIND: Record<string, string> = { duel: "Duel", riddle: "Riddle of the day", tournament: "Sunday", season: "Season" };

export function EarnClient() {
  const wallet = useWallet();
  const account = wallet.account;
  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState("1");
  const [sharesIn, setSharesIn] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // Max sends the exact share count (yocto), never a rounded copy of it, so no dust is left behind
  const [maxExact, setMaxExact] = useState<string | null>(null);

  const amountNum = Number(amount);
  const amountYocto = Number.isFinite(amountNum) && amountNum > 0 ? toYocto(amountNum) : "";
  const sharesNum = Number(sharesIn);
  const sharesYocto = maxExact ?? (Number.isFinite(sharesNum) && sharesNum > 0 ? toYocto(sharesNum) : "");

  /** One quote for exactly these inputs (also used right before signing, so it can't be stale). */
  const quote = useCallback(async (): Promise<Data> => {
    const q = new URLSearchParams();
    if (account) q.set("account", account);
    if (tab === "deposit" && amountYocto) q.set("amount", amountYocto);
    if (tab === "withdraw" && sharesYocto) q.set("shares", sharesYocto);
    const r = await fetch(`/api/odds/pool?${q}`, { cache: "no-store" });
    const j = (await r.json()) as Data & { error?: string };
    if (!r.ok) throw new Error(j.error ?? "The pool did not answer");
    return j;
  }, [account, tab, amountYocto, sharesYocto]);
  const load = useCallback(async () => { const j = await quote(); setData(j); setError(null); }, [quote]);

  useEffect(() => {
    // a newer input or a refresh replaces an older answer that arrives late; a refresh that comes back
    // clears an earlier error, so the banner never outlives the outage
    let live = true;
    const t = setTimeout(() => quote().then((j) => { if (live) { setData(j); setError(null); } }).catch((e) => live && setError(e instanceof Error ? e.message : "The pool did not answer")), 250);
    const every = setInterval(() => quote().then((j) => { if (live) { setData(j); setError(null); } }).catch(() => undefined), 30_000);
    return () => { live = false; clearTimeout(t); clearInterval(every); };
  }, [quote]);

  const pool = data?.pool ?? null;
  const backer = data?.backer ?? null;
  const free = big(pool?.free), reserved = big(pool?.reserved), total = free + reserved;
  const setAsidePct = total > 0n ? Number((reserved * 1000n) / total) / 10 : 0;
  const totalShares = big(pool?.total_shares);
  // the two prices a share trades at while markets are open: deposits at the best case, withdrawals at the worst
  const priceIn = pool && totalShares > 0n ? Number((big(pool.value_high) * 1_000_000n) / totalShares) / 1_000_000 : 1;
  const priceOut = pool && totalShares > 0n ? Number((big(pool.value_low) * 1_000_000n) / totalShares) / 1_000_000 : 1;

  const newShares = big(data?.depositShares);
  const mine = big(backer?.shares);
  const shareAfter = totalShares + newShares > 0n ? Number(((mine + newShares) * 1_000_000n) / (totalShares + newShares)) : 0;
  const payout = big(data?.withdrawNear);
  // the contract refuses when the gross (before the fee on gains) exceeds the free pool
  const gross = data?.withdrawGross ? BigInt(data.withdrawGross) : payout;
  const feeOnGain = gross > payout ? gross - payout : 0n;
  const tooMuch = tab === "withdraw" && gross > free;
  const waitUntil = tab === "withdraw" ? nsMs(data?.unlock?.withdraw_at) : nsMs(data?.unlock?.deposit_at);
  const waiting = Boolean(account) && waitUntil > Date.now();
  const overHeld = tab === "withdraw" && !!account && !!sharesYocto && BigInt(sharesYocto) > mine;
  // the contract refuses a withdrawal that would leave the whole pool with a speck of shares (pool.rs:409)
  const leavesDust = tab === "withdraw" && sharesYocto ? (() => { const rest = totalShares - BigInt(sharesYocto); return rest > 0n && rest < DUST; })() : false;
  const isHouse = account === "kibble.near";
  // what a deposit is worth if withdrawn at once: the new shares' slice of the worst-case value, the
  // deposit included (less the first deposit's storage), and how much less that is than the deposit
  const firstDeposit = mine === 0n;
  const net = amountYocto ? BigInt(amountYocto) - (firstDeposit ? BigInt(toYocto(LP_STORAGE)) : 0n) : 0n;
  const worthNow = pool && newShares > 0n ? (newShares * (big(pool.value_low) + net)) / (totalShares + newShares) : 0n;
  const haircut = amountYocto && worthNow > 0n ? 1 - Number((worthNow * 1_000_000n) / BigInt(amountYocto)) / 1_000_000 : 0;
  // the most KLP that today's free liquidity can pay for at the worst-case price
  const maxNow = pool && backer && big(pool.value_low) > 0n ? (() => { const fit = (free * totalShares) / big(pool.value_low); return fit < mine ? fit : mine; })() : 0n;
  const noPrice = !!pool && (tab === "deposit" ? big(pool.value_high) === 0n : big(pool.value_low) === 0n) && totalShares > 0n;
  // a deposit's own lock: an hour from now (any top-up restarts it), or later if the account's trade wait is
  // longer; rounded up to the next minute with a minute to spare, so the time shown is never early
  const withdrawFrom = Math.ceil((Math.max(Date.now() + 3_600_000, nsMs(data?.unlock?.deposit_at)) + 60_000) / 60_000) * 60_000;

  async function submit() {
    setError(null);
    setDone(null);
    try {
      // connecting is its own step: the figures re-quote for the account (its first deposit keeps
      // storage) and the person confirms them with a second click
      if (!account) { await wallet.connect(); return; }
      setBusy(true);
      // a fresh quote for exactly what is being signed, never one from a moment ago, and checked as the
      // contract will check it, so a refusal is said here, not by the chain
      const fresh = await quote();
      setData(fresh);
      const freshWait = nsMs(tab === "withdraw" ? fresh.unlock?.withdraw_at : fresh.unlock?.deposit_at);
      if (freshWait > Date.now()) throw new Error(`Not yet: from ${utc(freshWait)}.`);
      if (tab === "deposit") {
        if (!(amountNum >= MIN)) throw new Error(`The minimum deposit is ${MIN_TXT}`);
        if (!fresh.depositShares) throw new Error("The pool couldn't quote that just now; try again in a moment.");
        const shares = big(fresh.depositShares);
        if (!(shares > 0n)) throw new Error("The pool can't price a deposit right now.");
        // 1% slippage limit: the pool's price can move between this quote and the transaction
        await wallet.call(ODDS, "deposit", { min_shares: ((shares * 99n) / 100n).toString() }, amountYocto, "100000000000000");
        setDone(`You added ${amountNum} NEAR to the pool${firstDeposit ? ` (${LP_STORAGE} NEAR of it kept for your records' storage)` : ""}.`);
      } else {
        if (!sharesYocto) throw new Error("How many KLP shares?");
        if (!fresh.withdrawNear) throw new Error("The pool couldn't quote that just now; try again in a moment.");
        if (BigInt(sharesYocto) > big(fresh.backer?.shares)) throw new Error("You don't hold that much KLP.");
        const out = big(fresh.withdrawNear), g = fresh.withdrawGross ? BigInt(fresh.withdrawGross) : out;
        if (!(out > 0n)) throw new Error("Those shares are worth nothing at the pool's worst case right now.");
        if (fresh.pool && g > BigInt(fresh.pool.free)) throw new Error(`Only ${fmt(fresh.pool.free, 3)} NEAR is free right now; try fewer shares.`);
        if (leavesDust) throw new Error("That would leave the pool with a speck of KLP, which the contract refuses: withdraw a little less.");
        // 1 yoctoNEAR: the contract requires exactly that from the admin and accepts it from everyone
        await wallet.call(ODDS, "withdraw", { shares: sharesYocto, min_near: ((out * 99n) / 100n).toString() }, "1", "100000000000000");
        setDone(`You withdrew ${fmt(out, 4)} NEAR from the pool.`);
        setSharesIn("");
        setMaxExact(null);
      }
      await load();
    } catch (e) {
      setError(describeTxError(e));
    } finally {
      setBusy(false);
    }
  }

  const box = (
    <aside className="bk-box" aria-labelledby="bk-box-h">
      <h2 id="bk-box-h" className="bk-sr">Deposit or withdraw</h2>
      <div className="bk-tabs" role="group" aria-label="Deposit or withdraw">
        <button type="button" aria-pressed={tab === "deposit"} className={tab === "deposit" ? "on" : ""} onClick={() => { setTab("deposit"); setDone(null); setError(null); }}>Deposit</button>
        <button type="button" aria-pressed={tab === "withdraw"} className={tab === "withdraw" ? "on" : ""} onClick={() => { setTab("withdraw"); setDone(null); setError(null); }}>Withdraw</button>
      </div>
      {tab === "deposit" ? (
        <>
          <label className="bk-lbl" htmlFor="bk-amount">Amount · at least {MIN_TXT}</label>
          <div className="bk-input"><input id="bk-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /><span>NEAR</span></div>
          <div className="bk-chips" role="group" aria-label="Quick amounts">{[1, 5, 10].map((q) => <button key={q} type="button" aria-pressed={amountNum === q} onClick={() => setAmount(String(q))}>{q}</button>)}</div>
          <dl className="bk-dl">
            <div><dt>You get</dt><dd>{newShares > 0n ? `${fmt(newShares, 4)} KLP` : "–"}</dd></div>
            <div><dt>Your share of the pool</dt><dd>{newShares > 0n ? pct(shareAfter) : "–"}</dd></div>
            <div><dt>If you withdrew at once</dt><dd>{worthNow > 0n ? `${fmt(worthNow, 4)} NEAR${haircut > 0.001 ? ` (−${(haircut * 100).toFixed(1)}%)` : ""}` : "–"}</dd></div>
            <div><dt>You can withdraw from</dt><dd>{data ? utc(withdrawFrom) : "–"}</dd></div>
            <div><dt>Price a share</dt><dd>{pool ? `${priceIn.toFixed(4)} in · ${priceOut.toFixed(4)} out` : "–"}</dd></div>
          </dl>
          {firstDeposit && account && <p className="bk-note">Your first deposit keeps {LP_STORAGE} NEAR for your records&apos; storage; it isn&apos;t refunded{haircut > 0.001 ? ", and that is most of the −% above" : ""}.</p>}
          {haircut > 0.02 && <p className="bk-note bk-warn">{pool?.open_markets ?? 0} open markets are undecided, so a share costs more to buy than it fetches to sell right now. The gap closes as they end.</p>}
          {noPrice && <p className="bk-note bk-warn">The pool can&apos;t price a deposit right now (its best case is zero). Try again after open markets settle.</p>}
          {waiting && <p className="bk-note">You can deposit from {utc(waitUntil)}, ten minutes after your own last trade.</p>}
          <button className="bk-go" disabled={busy || (account ? !(amountNum >= MIN) || noPrice || waiting : false)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect wallet" : amountNum >= MIN ? `Deposit ${amountNum} NEAR` : `Deposit at least ${MIN_TXT}`}</button>
        </>
      ) : (
        <>
          <label className="bk-lbl" htmlFor="bk-shares">KLP to withdraw</label>
          <div className="bk-input"><input id="bk-shares" inputMode="decimal" value={sharesIn} placeholder="0" onChange={(e) => { setMaxExact(null); setSharesIn(e.target.value.replace(/[^\d.]/g, "")); }} />
            {backer && <button type="button" className="bk-max" onClick={() => { setMaxExact(backer.shares); setSharesIn(fmtDown(backer.shares, 6)); }}>All</button>}
            {backer && maxNow > 0n && maxNow < mine && <button type="button" className="bk-max" title="The most today's free money can pay" onClick={() => { setMaxExact(maxNow.toString()); setSharesIn(fmtDown(maxNow, 6)); }}>Most now</button>}</div>
          <dl className="bk-dl">
            <div><dt>Your KLP</dt><dd>{backer ? `${fmtDown(backer.shares, 4)} KLP` : account ? "none yet" : "connect to see"}</dd></div>
            <div><dt>You get</dt><dd>{payout > 0n ? `${fmt(payout, 4)} NEAR` : "–"}</dd></div>
            <div><dt>Kibble&apos;s {PERF} of your gain</dt><dd>{!account ? "connect to see" : isHouse ? "none: the house's stake pays none" : gross > 0n ? (feeOnGain > 0n ? `${fmt(feeOnGain, 4)} NEAR` : "none: no gain") : "–"}</dd></div>
            <div><dt>Free in the pool now</dt><dd>{fmt(free, 3)} NEAR</dd></div>
          </dl>
          {tooMuch && <p className="bk-note bk-warn">Only {fmt(free, 3)} NEAR is free right now; the rest frees up as open markets end. Try fewer KLP.</p>}
          {overHeld && <p className="bk-note bk-bad">You don&apos;t hold that much KLP.</p>}
          {leavesDust && <p className="bk-note bk-warn">That would leave the pool with a speck of KLP, which the contract refuses: withdraw a little less.</p>}
          {noPrice && <p className="bk-note bk-warn">At the pool&apos;s worst case your shares are worth nothing right now; withdrawing would pay 0. Wait for open markets to settle.</p>}
          {waiting && <p className="bk-note">You can withdraw from {utc(waitUntil)}: an hour after your last deposit, and ten minutes after your own last trade.</p>}
          <button className="bk-go" disabled={busy || (account ? !sharesYocto || tooMuch || Boolean(overHeld) || leavesDust || noPrice || waiting : false)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect wallet" : "Withdraw"}</button>
        </>
      )}
      {done && <p className="bk-note bk-ok" role="status">{done}</p>}
      {error && <p className="bk-note bk-bad" role="alert">{/HTTP \d|429|Too Many|fetch failed/i.test(error) ? "NEAR didn't answer just now; the pool's numbers will be back in a moment." : error}</p>}
      <p className="bk-risk">You share the pool&apos;s losses as well as its fees. 18+, and only where this is legal for you. <a href="#bk-risks">What can go wrong</a></p>
    </aside>
  );

  return (
    <>
      <section className="bk-band" aria-labelledby="bk-h">
        <div className="bk-band__text">
          <span className="bk-eyebrow">Kibble Odds · Earn</span>
          <h1 id="bk-h">Back the pool: share its fees and its losses</h1>
          <p>Deposit NEAR into KLP, the pool that pays every market&apos;s winners. You get KLP shares: they gain when the house comes out ahead on a market and from the backers&apos; half of the house&apos;s fees, and they lose when it comes out behind.</p>
          <p className="bk-more">Backing the pool is one of fourteen ways to earn in Kibble. <a href="/money">See them all, safest first</a>.</p>
          <div className="bk-band__chips">
            <div><span>Pool value</span><b>{pool ? `${fmt(pool.value, 2)} NEAR` : "–"}</b></div>
            <div><span>Free to withdraw today</span><b>{pool ? `${fmt(pool.free, 2)} NEAR` : "–"}</b></div>
          </div>
          {typeof data?.houseShare === "number" && pool && <p className="bk-house">{data.houseShare >= 999_000 ? `Today kibble.near is the pool's only backer${isHouse ? "" : ": you would be the first from outside"}.` : `Today kibble.near holds ${pct(data.houseShare)} of the pool.`} The house&apos;s own stake pays no fee on gains.</p>}
        </div>
        <picture className="bk-band__art">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/earn/hero.webp" srcSet="/earn/hero-sm.webp 720w, /earn/hero.webp 1344w" sizes="(max-width: 900px) 100vw, 60vw" alt="An owl banker in a lilac cap counts paw-print coins at the open door of a clay vault" width={1344} height={752} fetchPriority="high" />
        </picture>
      </section>

      <div className="bk-grid">
        <div className="bk-left">
          {/* where the money is (design B) */}
          <section className="bk-card" aria-labelledby="bk-where-h">
            <div className="bk-row"><h2 id="bk-where-h" className="bk-h2">Where the money is</h2><Link className="bk-link" href="/predict">see the markets</Link></div>
            {pool ? (
              <>
                <div className="bk-bar" role="img" aria-label={`${fmt(free, 2)} NEAR free, ${fmt(reserved, 2)} NEAR set aside for open markets`}>
                  <span className="bk-free" style={{ width: `${100 - setAsidePct}%` }} />
                  <span className="bk-locked" style={{ width: `${setAsidePct}%` }} />
                </div>
                <div className="bk-row bk-small">
                  <span><i className="bk-dot bk-dot--free" /> <b>{fmt(free, 2)} NEAR free</b>: withdrawals come from this</span>
                  <span><i className="bk-dot bk-dot--set" /> <b>{fmt(reserved, 2)} NEAR set aside</b> ({setAsidePct.toFixed(0)}%) for {pool.open_markets} open market{pool.open_markets === 1 ? "" : "s"}</span>
                </div>
              </>
            ) : <p className="bk-muted">{data ? "The pool can\u2019t be read right now; this tries again on its own." : "Reading the pool\u2026"}</p>}
            {pool && data && data.exposure === null && <p className="bk-muted">The open markets couldn&apos;t be read just now; this list comes back on its own.</p>}
            {data?.exposure && data.exposure.length > 0 && (
              <ul className="bk-markets">
                {[...data.exposure].sort((a, b) => (big(b.reserve) > big(a.reserve) ? 1 : -1)).map((m) => {
                  const share = total > 0n ? Number((big(m.reserve) * 1000n) / total) / 10 : 0;
                  return (
                    <li key={m.id}>
                      <div className="bk-markets__q"><span className="bk-tag">{KIND[m.kind] ?? m.kind}</span><b>{m.question}</b><span className="bk-muted">#{m.id} · {m.trading ? `trading closes ${utc(nsMs(m.close_at))}` : "trading closed, awaiting its result"}; frees once its result is final</span></div>
                      <div className="bk-markets__n"><b>{fmt(m.reserve, 2)} NEAR</b><span className="bk-muted">{share.toFixed(0)}% of the pool</span></div>
                      <span className={`bk-how ${m.checked ? "is-checked" : "is-brain"}`}>{m.checked ? `✓ checked on chain: ${m.how}` : `settles on ${m.how}; if disputed, the admin rules`}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="bk-muted">Each market sets aside its worst case when it opens, so its winners are always paid; at that moment it may take at most 40% of the pool, and all markets together 90% (25% for markets running past two weeks). Withdrawals since can push the share higher. The money frees once a market&apos;s result is final: after it ends, the result is proposed and waits a challenge window of {num("challenge")} ({num("challengeLong")} when much is at stake), longer if it is disputed. A market with no result a day after it closes (a week for Sundays and seasons) can be voided: its traders are refunded and its money frees. Any result can be disputed in its window; a checked one can then only be confirmed or voided, any other the admin rules.</p>
          </section>

          {/* your position, in plain words (design C) */}
          <section className="bk-card bk-report" aria-labelledby="bk-me-h">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/earn/owl.webp" alt="" width={120} height={120} loading="lazy" />
            <div>
              <h2 id="bk-me-h" className="bk-h2">Your position</h2>
              {!account ? <p className="bk-muted">Connect a wallet to see what your share of the pool is worth and what you can take out today.</p>
                : !backer || mine === 0n ? <p className="bk-muted">{account} holds no KLP{backer ? " now" : " yet"}.</p>
                : (() => {
                  const now = big(backer.value_now), cap = now < free ? now : free, pnl = big(backer.pnl);
                  const lockedTill = nsMs(data?.unlock?.withdraw_at);
                  return (
                    <>
                      <p>You own <b>{pct(backer.share_ppm)}</b> of the pool ({fmtDown(backer.shares, 4)} KLP). You put in <b>{fmt(big(backer.deposited) - big(backer.withdrawn) > 0n ? big(backer.deposited) - big(backer.withdrawn) : 0n, 4)} NEAR</b> net, and it is worth <b>{fmt(backer.value, 4)} NEAR</b> today, valuing open markets at what they set aside: {pnl >= 0n ? "a gain" : "a loss"} of <b className={pnl >= 0n ? "bk-ok" : "bk-bad"}>{fmt(pnl >= 0n ? pnl : -pnl, 4)} NEAR</b>.</p>
                      <p>{lockedTill > Date.now() ? `From ${utc(lockedTill)} you could take out` : "Right now you could take out"} <b>{fmt(cap, 4)} NEAR</b>{now > free ? `: only ${fmt(free, 3)} NEAR of the pool is free today, and the rest frees as its markets end` : ""}{isHouse ? "; the house's stake pays no fee on gains." : `, before Kibble's ${PERF} of any gain.`}</p>
                    </>
                  );
                })()}
            </div>
          </section>
        </div>
        {box}
      </div>

      {/* staking with RHEA (7 Nov): plain liquid staking beside the pool, no market risk */}
      <RNearCard />

      {/* five things to know (design B), each from a line of the contract, and the FAQ (design C) */}
      <section className="bk-risks" id="bk-risks" aria-labelledby="bk-risks-h">
        <h2 id="bk-risks-h" className="bk-h2">Six things to know</h2>
        <ul className="bk-five">
          <li><b>You can lose most of your deposit.</b> If markets end against the house, the pool pays their winners: up to the part set aside, {pool ? `${setAsidePct.toFixed(0)}% of the pool today` : "most of the pool when it's busy"}, and more as new markets open.<a href={`${SRC}lib.rs#L2629`} target="_blank" rel="noreferrer" aria-label="From the contract: the payout cap (opens GitHub)">from the contract</a></li>
          <li><b>Withdrawing at once returns less.</b> The deposit box shows how much before you sign. While markets are open, shares are bought at the pool&apos;s best case and sold at its worst, so nobody can jump in ahead of a known win or out ahead of a known loss.<a href={`${SRC}pool.rs#L287`} target="_blank" rel="noreferrer" aria-label="From the contract: the best and worst case pricing (opens GitHub)">from the contract</a></li>
          <li><b>Withdrawals wait an hour after you deposit.</b> Any top-up restarts the hour, both ways wait ten minutes after your own trade, and withdrawals come only from the free part of the pool.<a href={`${SRC}pool.rs#L32`} target="_blank" rel="noreferrer" aria-label="From the contract: the one-hour lock (opens GitHub)">from the contract</a></li>
          <li><b>Kibble keeps {PERF} of any gain when you withdraw.</b> Nothing on a loss, and the amount shown to withdraw already has it off. The house&apos;s own stake pays none.<a href={`${SRC}pool.rs#L457`} target="_blank" rel="noreferrer" aria-label="From the contract: the fee on gains (opens GitHub)">from the contract</a></li>
          <li><b>The pool pays for new markets&apos; storage when Kibble&apos;s treasury can&apos;t.</b> About 0.06 NEAR for each market opened, up to 30 markets a day. It comes off the pool&apos;s value whether the markets win or lose, and it is not paid back.</li>
          <li><b>kibble.near runs it.</b> It can pause a market, rule on a disputed result, change the odds brain and the enclave keys (each change waits a day), and upgrade the contract, which could change any rule. Pets never move your money.<a href={`${SRC}lib.rs#L2350`} target="_blank" rel="noreferrer" aria-label="From the contract: the admin's powers (opens GitHub)">from the contract</a></li>
        </ul>
        <div className="bk-faq">
          <details><summary>Where does my money go?</summary><p>Into the pool held by odds.kibble.near. When a market opens it sets aside its worst case from the pool; the rest stays free. Traders&apos; money in a market is held apart from the pool until the market ends.</p></details>
          <details><summary>Where can gains come from?</summary><p>Each trade pays a fee, part of it the house&apos;s and part the pets&apos; (they keep theirs). Half of the house&apos;s part goes to the pool and half to Kibble, which pays referral rewards from it. The pool gets it when the market resolves; a voided market refunds its fees to traders. The pool also gains when a market ends with the house ahead, and keeps the bond of a dispute that fails.</p></details>
          <details><summary>How can I lose?</summary><p>When a market ends with the house behind, its winners are paid from the money set aside for it. Your shares carry your part of that. A withdrawal is fixed at the pool&apos;s worst case: if markets you left later end well, the shares that stayed get the gain.</p></details>
          <details><summary>When can I take it out?</summary><p>An hour after your last deposit and ten minutes after your own last trade, from the free part of the pool. The part set aside frees as each market&apos;s result becomes final: proposed after it ends, then a dispute window of {num("challenge")} to {num("challengeLong")}, longer if it is disputed. For a season that is after its last Sunday.</p></details>
          <details><summary>How is each result decided?</summary><p>Riddle markets resolve on the pet&apos;s signed answer and the judges&apos; signed verdicts (two of three that agree; older ones on one referee), Sunday markets on the signed bracket and seasons on the table of their Sundays: the odds contract checks these, and on a dispute they can only be confirmed or voided. Duels settle on the arena&apos;s result, read by the contract from the arena, which checked the signatures. The list above says which is which.</p></details>
          <details><summary>What does it cost?</summary><p>At least {MIN_TXT} a deposit, 0.003 NEAR kept from your first deposit for storage (again if you withdraw everything and come back), a 1% slippage guard on both ways, and Kibble&apos;s {PERF} of any gain when you withdraw. Each new market also books its own storage, about 0.06 NEAR, from Kibble&apos;s treasury first, and from the pool whenever the treasury holds less than that. <Link href="/odds/rules">How the markets work</Link></p></details>
        </div>
      </section>
    </>
  );
}
