"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallet, describeTxError } from "@/lib/wallet";
import { toYocto, yocto } from "@/lib/odds-math";

/* Earn: the Kibble Liquidity Pool, KLP (design A, "the vault"): TVL, the KLP price, available
   versus in use, max exposure, and a deposit / withdraw box that says exactly what you get. Every number is read
   from odds.kibble.near (pool_info, backer, quote_deposit, quote_withdraw). */

const ODDS = "odds.kibble.near";
const MIN = 1;
type Pool = { total_shares: string; value: string; value_low: string; value_high: string; free: string; reserved: string; max_loss_open: string; open_markets: number };
type Backer = { shares: string; share_ppm: number; deposited: string; withdrawn: string; value_now: string; value: string; pnl: string };
type Data = { pool: Pool | null; backer: Backer | null; depositShares: string | null; withdrawNear: string | null; withdrawGross?: string | null; unlock?: { deposit_at: string; withdraw_at: string } | null; houseShare?: number };

const fmt = (y: string | bigint | null | undefined, d = 3) => (y == null ? "–" : yocto(y).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
/** Rounded down, for amounts a person may type back (shares they hold): never shows more than there is. */
const fmtDown = (y: string | bigint, d = 4) => (Math.floor(yocto(y) * 10 ** d) / 10 ** d).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Kept from an account's first deposit for its records' storage (contracts/odds pool.rs LP_STORAGE). */
const LP_STORAGE = 0.003;
const pct = (ppm: number) => `${(ppm / 10_000).toFixed(ppm < 10_000 ? 2 : 1)}%`;
const signed = (y: string) => {
  const n = BigInt(y);
  return `${n >= 0n ? "+" : "−"}${fmt(n >= 0n ? n : -n, 4)}`;
};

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
    // a newer input or a refresh replaces an older answer that arrives late
    let live = true;
    const t = setTimeout(() => quote().then((j) => { if (live) { setData(j); setError(null); } }).catch((e) => live && setError(e instanceof Error ? e.message : "The pool did not answer")), 250);
    // a refresh that comes back clears an earlier error, so the banner never outlives the outage
    const every = setInterval(() => quote().then((j) => { if (live) { setData(j); setError(null); } }).catch(() => undefined), 30_000);
    return () => { live = false; clearTimeout(t); clearInterval(every); };
  }, [quote]);

  const pool = data?.pool;
  const backer = data?.backer;
  const free = pool ? BigInt(pool.free) : 0n;
  const reserved = pool ? BigInt(pool.reserved) : 0n;
  const total = free + reserved;
  const freePct = total > 0n ? Number((free * 1000n) / total) / 10 : 0;
  const sharePrice = pool && BigInt(pool.total_shares) > 0n ? Number(BigInt(pool.value) * 1_000_000n / BigInt(pool.total_shares)) / 1_000_000 : 1;

  const newShares = data?.depositShares ? BigInt(data.depositShares) : 0n;
  const totalAfter = pool ? BigInt(pool.total_shares) + newShares : 0n;
  const mineAfter = (backer ? BigInt(backer.shares) : 0n) + newShares;
  const shareAfter = totalAfter > 0n ? Number((mineAfter * 1_000_000n) / totalAfter) : 0;
  const payout = data?.withdrawNear ? BigInt(data.withdrawNear) : 0n;
  // the contract refuses when the gross (before the performance fee) exceeds the free pool
  const gross = data?.withdrawGross ? BigInt(data.withdrawGross) : payout;
  const tooMuch = tab === "withdraw" && gross > free;
  // the contract's own clock for this account: withdrawals an hour after the last deposit, either way
  // ten minutes after the account's own trade (lp_unlock_at)
  const nsMs = (ns?: string) => (ns ? Number(BigInt(ns) / 1_000_000n) : 0);
  const waitUntil = tab === "withdraw" ? nsMs(data?.unlock?.withdraw_at) : nsMs(data?.unlock?.deposit_at);
  const waiting = Boolean(account) && waitUntil > Date.now();
  const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);
  const overHeld = tab === "withdraw" && backer && sharesYocto ? BigInt(sharesYocto) > BigInt(backer.shares) : false;
  // what a deposit is worth if withdrawn at once: the new shares' slice of the worst-case value, the
  // deposit included (less the first deposit's storage), and how much less that is than the deposit
  const firstDeposit = !backer || BigInt(backer.shares) === 0n;
  const net = amountYocto ? BigInt(amountYocto) - (firstDeposit ? BigInt(toYocto(LP_STORAGE)) : 0n) : 0n;
  const worthNow = pool && newShares > 0n ? (newShares * (BigInt(pool.value_low) + net)) / (BigInt(pool.total_shares) + newShares) : 0n;
  const haircut = amountYocto && worthNow > 0n ? 1 - Number((worthNow * 1_000_000n) / BigInt(amountYocto)) / 1_000_000 : 0;
  // the most KLP that today's free liquidity can pay for at the worst-case price
  const maxNow = pool && backer && BigInt(pool.value_low) > 0n ? (() => { const fit = (free * BigInt(pool.total_shares)) / BigInt(pool.value_low); const mine = BigInt(backer.shares); return fit < mine ? fit : mine; })() : 0n;
  const noPrice = !!pool && (tab === "deposit" ? BigInt(pool.value_high) === 0n : BigInt(pool.value_low) === 0n) && BigInt(pool.total_shares) > 0n;

  async function submit() {
    setError(null);
    setDone(null);
    try {
      // connecting is its own step: the figures re-quote for the account (its first deposit keeps
      // storage) and the person confirms them with a second click
      if (!account) { await wallet.connect(); return; }
      setBusy(true);
      // a fresh quote for exactly what is being signed, never one from a moment ago
      const fresh = await quote();
      setData(fresh);
      if (tab === "deposit") {
        if (!(amountNum >= MIN)) throw new Error("The minimum deposit is 1 NEAR");
        const shares = fresh.depositShares ? BigInt(fresh.depositShares) : 0n;
        if (!(shares > 0n)) throw new Error("The pool can't price a deposit right now.");
        // 1% slippage limit: the pool's price can move between this quote and the transaction
        await wallet.call(ODDS, "deposit", { min_shares: ((shares * 99n) / 100n).toString() }, amountYocto, "100000000000000");
        setDone(`You added ${amountNum} NEAR of liquidity to KLP${firstDeposit ? ` (${LP_STORAGE} NEAR of it kept for your records' storage)` : ""}.`);
      } else {
        if (!sharesYocto) throw new Error("How many KLP shares?");
        const out = fresh.withdrawNear ? BigInt(fresh.withdrawNear) : 0n;
        if (!(out > 0n)) throw new Error("Those shares are worth nothing at the pool's worst case right now.");
        // 1 yoctoNEAR: the contract requires exactly that from the admin and accepts it from everyone
        await wallet.call(ODDS, "withdraw", { shares: sharesYocto, min_near: ((out * 99n) / 100n).toString() }, "1", "100000000000000");
        setDone(`You withdrew ${fmt(out, 4)} NEAR from KLP.`);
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

  return (
    <div className="bk-grid">
      <section className="bk-left">
        <div className="bk-head">
          <span className="bk-lbl">Earn · Kibble Liquidity Pool (KLP)</span>
          <h1>Provide liquidity. Earn the house&apos;s fees.</h1>
          <p>KLP is the counterparty to every Kibble market. Deposit NEAR and you get KLP shares. When a market ends with the house ahead the KLP price goes up; when it ends behind, it goes down. Liquidity providers earn half of the house&apos;s half of the trading fees on markets that resolve (a voided market refunds its fees; Kibble keeps the other half and pays referral rewards out of it; pets keep theirs), plus the bond of any dispute that fails. When you withdraw at a profit, Kibble keeps 15% of the gain; nothing is taken on a loss, and the amount you see to withdraw already has it taken off.</p>
          {data?.houseShare !== undefined && pool && <p className="bk-note">{data.houseShare >= 999_000 ? "Today kibble.near is the pool's only backer: you would be the first from outside." : `Today kibble.near holds ${pct(data.houseShare)} of the pool.`} The house's own stake pays no fee on gains.</p>}
        </div>

        <div className="bk-stats">
          <div className="bk-card"><span className="bk-lbl">Pool value</span><b className="bk-big">{fmt(pool?.value, 2)} Ⓝ</b><span className="bk-muted">free plus set aside, from the contract (traders&apos; money in markets is held apart)</span></div>
          <div className="bk-card"><span className="bk-lbl">Value per share</span><b className="bk-big">{pool ? `${sharePrice.toFixed(4)} Ⓝ` : "–"}</b><span className="bk-muted">Not a return figure: deposits and withdrawals move it as well as fees and market results</span></div>
          <div className="bk-card"><span className="bk-lbl">Set aside for open markets</span><b className="bk-big">{fmt(pool?.reserved, 2)} Ⓝ</b><span className="bk-muted">the most {pool?.open_markets ?? 0} open markets can take from the pool. The bets placed so far could cost {fmt(pool?.max_loss_open, 3)} Ⓝ; new bets can raise that up to the amount set aside. When a market opens it may set aside at most 40% of the pool, all markets together 90% (25% for markets running past two weeks); withdrawals since can push the share higher</span></div>
        </div>

        <div className="bk-card">
          <div className="bk-row"><span className="bk-lbl">Liquidity · {pool ? `${(100 - freePct).toFixed(0)}% set aside` : "can't be read right now"}</span><Link className="bk-link" href="/predict">see the markets</Link></div>
          {pool && <div className="bk-bar" role="img" aria-label={`${fmt(free, 2)} NEAR available, ${fmt(reserved, 2)} NEAR in use`}>
            <span className="bk-free" style={{ width: `${freePct}%` }} />
            <span className="bk-locked" style={{ width: `${100 - freePct}%` }} />
          </div>}
          <div className="bk-row bk-small">
            <span><b className="bk-ok">{pool ? `${fmt(free, 2)} Ⓝ` : "–"} available</b> · withdrawals come from this</span>
            <span><b className="bk-warn">{pool ? `${fmt(reserved, 2)} Ⓝ` : "–"} in use</b> · set aside so every open market can pay out; it frees up as they end</span>
          </div>
        </div>

        {backer && BigInt(backer.shares) > 0n && (
          <div className="bk-card bk-mine">
            <span className="bk-lbl">Your LP position · {account}</span>
            <div className="bk-minegrid">
              <div><span className="bk-muted">Pool share</span><b>{pct(backer.share_ppm)}</b></div>
              <div><span className="bk-muted">Position value (mid)</span><b>{fmt(backer.value, 4)} Ⓝ</b></div>
              <div><span className="bk-muted">Withdrawable now, before the fee on gains</span><b>{fmt(BigInt(backer.value_now) < free ? backer.value_now : free, 4)} Ⓝ</b>{BigInt(backer.value_now) > free && <span className="bk-muted">only {fmt(free, 3)} Ⓝ is free today; the rest ({fmt(BigInt(backer.value_now) - free, 3)} Ⓝ at today&apos;s worst case) frees up as markets end</span>}</div>
              <div><span className="bk-muted">Deposited</span><b>{fmt(backer.deposited, 4)} Ⓝ</b></div>
              <div><span className="bk-muted">PnL (at mid value)</span><b className={BigInt(backer.pnl) >= 0n ? "bk-ok" : "bk-bad"}>{signed(backer.pnl)} Ⓝ</b></div>
            </div>
          </div>
        )}

        <ul className="bk-how">
          <li><b>KLP is the counterparty.</b> Every bet has KLP on the other side, and it sets aside each market&apos;s worst case before it opens, so winners are always paid.</li>
          <li><b>Fair to whoever stays.</b> While markets are open, deposits are priced at KLP&apos;s best case and withdrawals at its worst, so nobody can jump in ahead of a known win or out ahead of a known loss.</li>
          <li><b>Most results are checked on chain.</b> Riddle and Sunday markets resolve only on enclave-signed answers and verdicts, checked by the odds contract; duels on signed answers and a signed judge ruling, checked by the arena contract; seasons on the table the contract keeps from its Sundays. A market opened without that record (the S1 season) settles on the odds brain&apos;s proposal, which anyone can dispute with a bond.</li>
        </ul>
      </section>

      <aside className="bk-box">
        <div className="bk-tabs" role="group" aria-label="Deposit or withdraw">
          <button type="button" aria-pressed={tab === "deposit"} className={tab === "deposit" ? "on" : ""} onClick={() => { setTab("deposit"); setDone(null); setError(null); }}>Deposit</button>
          <button type="button" aria-pressed={tab === "withdraw"} className={tab === "withdraw" ? "on" : ""} onClick={() => { setTab("withdraw"); setDone(null); setError(null); }}>Withdraw</button>
        </div>

        {tab === "deposit" ? (
          <>
            <label className="bk-lbl" htmlFor="bk-amount">Deposit amount · min. 1 NEAR</label>
            <div className="bk-input"><input id="bk-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /><span>NEAR</span></div>
            <dl className="bk-dl">
              <div><dt>You receive</dt><dd>{newShares > 0n ? `${fmt(newShares, 4)} KLP` : "–"}</dd></div>
              <div><dt>Pool share after</dt><dd>{newShares > 0n ? pct(shareAfter) : "–"}</dd></div>
              <div><dt>Share of LP fee income</dt><dd>{newShares > 0n ? pct(shareAfter) : "–"}</dd></div>
              <div><dt>Worth if withdrawn right away</dt><dd>{worthNow > 0n ? `${fmt(worthNow, 4)} NEAR${haircut > 0.001 ? ` (−${(haircut * 100).toFixed(1)}%)` : ""}` : "–"}</dd></div>
              <div><dt>Withdraw</dt><dd>an hour after your last deposit (any top-up restarts it), from available liquidity</dd></div>
            </dl>
            {haircut > 0.02 && <p className="bk-note bk-warn">Right now a deposit withdrawn at once would come back about {(haircut * 100).toFixed(1)}% smaller: {pool?.open_markets ?? 0} open markets are still undecided, so deposits are priced at the pool&apos;s best case and withdrawals at its worst. The gap closes as they end.</p>}
            {firstDeposit && account && <p className="bk-note">Your first deposit keeps {LP_STORAGE} NEAR for your records&apos; storage; it isn&apos;t refunded.</p>}
            {noPrice && <p className="bk-note bk-warn">The pool can&apos;t price a deposit right now (its best case is zero). Try again after open markets settle.</p>}
            {waiting && <p className="bk-note">You can deposit from {hhmm(waitUntil)} UTC, ten minutes after your own last trade.</p>}
            <button className="bk-go" disabled={busy || (account ? !(amountNum >= MIN) || noPrice || waiting : false)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect wallet" : amountNum >= MIN ? `Deposit ${amountNum} NEAR` : "Deposit at least 1 NEAR"}</button>
          </>
        ) : (
          <>
            <label className="bk-lbl" htmlFor="bk-shares">KLP to withdraw</label>
            <div className="bk-input"><input id="bk-shares" inputMode="decimal" value={sharesIn} placeholder="0" onChange={(e) => { setMaxExact(null); setSharesIn(e.target.value.replace(/[^\d.]/g, "")); }} />
              {backer && <button type="button" className="bk-max" onClick={() => { setMaxExact(backer.shares); setSharesIn(fmtDown(backer.shares, 6)); }}>Max</button>}
              {backer && maxNow > 0n && maxNow < BigInt(backer.shares) && <button type="button" className="bk-max" title="The most today's free liquidity can pay" onClick={() => { setMaxExact(maxNow.toString()); setSharesIn(fmtDown(maxNow, 6)); }}>Max now</button>}</div>
            <dl className="bk-dl">
              <div><dt>Your KLP</dt><dd>{backer ? `${fmtDown(backer.shares, 4)} KLP` : account ? "none yet" : "connect to see"}</dd></div>
              <div><dt>You receive</dt><dd>{payout > 0n ? `${fmt(payout, 4)} NEAR` : "–"}</dd></div>
              <div><dt>Available liquidity</dt><dd>{fmt(free, 3)} NEAR</dd></div>
            </dl>
            {tooMuch && <p className="bk-note bk-warn">Only {fmt(free, 3)} NEAR of liquidity is available right now; the rest frees up as open markets end. Try less KLP.</p>}
            {overHeld && <p className="bk-note bk-bad">You don&apos;t hold that much KLP.</p>}
            {noPrice && <p className="bk-note bk-warn">At the pool&apos;s worst case your shares are worth nothing right now; withdrawing would pay 0. Wait for open markets to settle.</p>}
            {waiting && <p className="bk-note">Withdrawals open for you at {hhmm(waitUntil)} UTC ({new Date(waitUntil).toDateString() === new Date().toDateString() ? "today" : new Date(waitUntil).toUTCString().slice(0, 11)}): an hour after your last deposit, and ten minutes after your own last trade.</p>}
            <button className="bk-go" disabled={busy || (account ? !sharesYocto || tooMuch || Boolean(overHeld) || noPrice || waiting : false)} onClick={submit}>{busy ? "Waiting for your wallet…" : !account ? "Connect wallet" : "Withdraw"}</button>
          </>
        )}
        {done && <p className="bk-note bk-ok" role="status">{done}</p>}
        {error && <p className="bk-note bk-bad" role="alert">{/HTTP \d|429|Too Many|fetch failed/i.test(error) ? "NEAR didn't answer just now; the pool's numbers will be back in a moment." : error}</p>}
        <p className="bk-risk">While markets are open, deposits are priced at the pool&apos;s best case and withdrawals at its worst, so withdrawing straight away returns less than you put in (shown above; more while many markets are open). A withdrawal is fixed at that worst case: if open markets later end well, the shares you kept get the gain, not the ones you sold. Withdrawals open an hour after your last deposit; deposits and withdrawals both wait ten minutes after your own trade. A first deposit keeps 0.003 NEAR for storage. You can lose part of what you put in if markets go against the house: as much as the part set aside{pool && total > 0n ? ` (${(100 - freePct).toFixed(0)}% of the pool today)` : ""}. Money set aside frees as each market ends, which for a season is its last Sunday, plus a few days if its result is disputed. Who runs it: kibble.near is the admin. It can pause a market, rule on a disputed result and void a paused market; on a traded market a ruling is announced a day before it takes effect, and a result the contract checked itself can only be confirmed or voided. It can also change the odds brain and the enclave keys (each change waits a day) and move an unsettled market onto new keys. It holds the contract&apos;s upgrade key, and an upgrade could change any rule. Pets never move your money. <Link href="/odds/rules">How the markets work</Link></p>
      </aside>
    </div>
  );
}
