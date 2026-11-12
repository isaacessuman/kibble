"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet, describeTxError } from "@/lib/wallet";

/* Stake NEAR with RHEA (7 Nov): rNEAR, RHEA Finance's liquid staking on NEAR, next to the backer pool. The
   server builds each transaction with RHEA's SDK (app/api/earn/rnear, lib/rnear.ts); the player's NEAR
   wallet signs it, and the rNEAR stays in their own account. Kibble takes no fee and holds nothing here. */

type Summary = { price: string; apy: string | null; staked: string; validators: number; waitHours: number; account: { rnear: string; stakedNear: string; pendingNear: string; canWithdraw: boolean; registered: boolean } | null };
type Tx = { receiverId: string; calls: Array<{ methodName: string; args: Record<string, unknown>; gas: string; deposit: string }>; expectedNear?: string; minimumNear?: string };

const n = (s?: string | null, d = 4) => (s == null || !Number.isFinite(Number(s)) ? "–" : Number(s).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const down = (s: string, d = 4) => String(Math.floor(Number(s) * 10 ** d) / 10 ** d);

export function RNearCard() {
  const wallet = useWallet();
  const account = wallet.account;
  const [tab, setTab] = useState<"stake" | "unstake">("stake");
  const [way, setWay] = useState<"delayed" | "instant">("delayed");
  const [amount, setAmount] = useState("1");
  const [data, setData] = useState<Summary | null>(null);
  const [quote, setQuote] = useState<Tx | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const social = wallet.via === "nearauth";

  const load = useCallback(async () => {
    const r = await fetch(`/api/earn/rnear${account ? `?account=${encodeURIComponent(account)}` : ""}`, { cache: "no-store" }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (j && !j.error) setData(j);
  }, [account]);
  useEffect(() => { void load(); }, [load]);

  const build = useCallback(async (action: string, amt?: string): Promise<Tx> => {
    const r = await fetch("/api/earn/rnear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, accountId: account, amount: amt }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? "Try again in a moment");
    return j as Tx;
  }, [account]);

  const amt = Number(amount);
  const held = Number(data?.account?.rnear ?? 0);
  const price = Number(data?.price ?? 0);
  // the instant way's price, from RHEA's router, fetched when the amount settles
  useEffect(() => {
    setQuote(null);
    if (tab !== "unstake" || way !== "instant" || !account || !(amt > 0) || amt > held) return;
    const t = setTimeout(() => { build("instant", amount).then(setQuote).catch(() => setQuote(null)); }, 500);
    return () => clearTimeout(t);
  }, [tab, way, amount, amt, held, account, build]);

  async function send(action: string, amt?: string) {
    if (!account) return void Promise.resolve(wallet.connect()).catch(() => undefined);
    setBusy(true); setError(null); setDone(null);
    try {
      const tx = action === "instant" && quote ? quote : await build(action, amt);
      await wallet.callMany(tx.receiverId, tx.calls);
      setDone(action === "stake" ? `Staked ${amt} NEAR. Your rNEAR is in ${account}.` : action === "unstake" ? `Unstaking. Your NEAR unlocks in about ${data?.waitHours ?? 30} hours; withdraw it here then.` : action === "instant" ? "Swapped. The NEAR is in your wallet." : "Withdrawn to your wallet.");
      await load();
    } catch (e) {
      setError(describeTxError(e));
    } finally {
      setBusy(false);
    }
  }

  const mine = data?.account;
  const pending = Number(mine?.pendingNear ?? 0);
  const tooMuch = tab === "unstake" && Boolean(mine) && amt > held + 1e-9;
  const go = tab === "stake" ? "stake" : way === "instant" ? "instant" : "unstake";

  return (
    <section className="bk-card bk-rn" aria-labelledby="bk-rn-h">
      <div className="bk-row">
        <h2 id="bk-rn-h" className="bk-h2">Stake NEAR with RHEA</h2>
        <span className="bk-rn__apy">{data?.apy ? `RHEA's rate: ${n(data.apy, 2)}% APY` : "APY –"}</span>
      </div>
      <p className="bk-muted">Not the pool above: staking, with none of the pool&apos;s betting risk. Its own risks are RHEA&apos;s contract and validators, and a wait of about {data?.waitHours ?? 30} hours to unstake at full value. rNEAR is RHEA Finance&apos;s liquid staking token on NEAR, staked across {data ? data.validators : "more than a hundred"} validators. It grows against NEAR as staking rewards come in, and it stays in your own wallet. Kibble takes no fee. Pet savings can stake through rNEAR too.</p>
      <dl className="bk-dl">
        <div><dt>1 rNEAR is worth</dt><dd>{data ? `${n(data.price, 4)} NEAR` : "–"}</dd></div>
        <div><dt>Your rNEAR</dt><dd>{!account ? "connect to see" : mine ? `${n(mine.rnear, 4)} rNEAR (${n(String(Number(mine.rnear) * price), 4)} NEAR)` : "–"}</dd></div>
        {pending > 0 && <div><dt>Unstaking</dt><dd>{n(mine?.pendingNear)} NEAR{mine?.canWithdraw ? ", ready" : `, about ${data?.waitHours ?? 30} h`}</dd></div>}
      </dl>
      {social ? <p className="bk-note">Staking with RHEA needs a NEAR wallet (HOT, Meteor and others); a Google or email sign-in can&apos;t sign for another contract.</p> : (
        <>
          <div className="bk-tabs" role="group" aria-label="Stake or unstake">
            <button type="button" aria-pressed={tab === "stake"} className={tab === "stake" ? "on" : ""} onClick={() => { setTab("stake"); setDone(null); setError(null); }}>Stake</button>
            <button type="button" aria-pressed={tab === "unstake"} className={tab === "unstake" ? "on" : ""} onClick={() => { setTab("unstake"); setDone(null); setError(null); }}>Unstake</button>
          </div>
          <label className="bk-lbl" htmlFor="bk-rn-amt">{tab === "stake" ? "NEAR to stake · at least 0.1" : "rNEAR to unstake"}</label>
          <div className="bk-input">
            <input id="bk-rn-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
            {tab === "unstake" && held > 0 && <button type="button" className="bk-max" onClick={() => setAmount(down(mine!.rnear, 6))}>All</button>}
            <span>{tab === "stake" ? "NEAR" : "rNEAR"}</span>
          </div>
          {tab === "stake" ? (
            <p className="bk-muted">You get about <b>{amt > 0 && price > 0 ? n(String(amt / price), 4) : "–"} rNEAR</b>.{mine && !mine.registered ? " The first stake also pays 0.00125 NEAR for your rNEAR account's storage." : ""}</p>
          ) : (
            <>
              <div className="bk-chips" role="group" aria-label="How to unstake">
                <button type="button" aria-pressed={way === "delayed"} onClick={() => setWay("delayed")}>Wait ~{data?.waitHours ?? 30} h</button>
                <button type="button" aria-pressed={way === "instant"} onClick={() => setWay("instant")}>Instant swap</button>
              </div>
              <p className="bk-muted">{way === "delayed"
                ? `Full value, about ${amt > 0 && price > 0 ? n(String(amt * price), 4) : "–"} NEAR, after about ${data?.waitHours ?? 30} hours (four epochs, sometimes one more); then withdraw it here.`
                : quote?.expectedNear ? `About ${n(quote.expectedNear, 4)} NEAR now, at least ${n(quote.minimumNear, 4)}, swapped on RHEA's exchange (a small swap fee).` : "The price comes from RHEA's exchange once you enter an amount."}</p>
            </>
          )}
          {tooMuch && <p className="bk-note bk-bad">You hold {n(mine?.rnear)} rNEAR.</p>}
          <button className="bk-go" disabled={busy || (account ? !(amt > 0) || (tab === "stake" && amt < 0.1) || tooMuch || (go === "instant" && !quote) : false)} onClick={() => send(go, amount)}>
            {busy ? "Waiting for your wallet…" : !account ? "Connect wallet" : tab === "stake" ? `Stake ${amt > 0 ? amt : ""} NEAR` : way === "instant" ? "Swap to NEAR now" : "Unstake"}
          </button>
          {mine?.canWithdraw && pending > 0 && <button className="bk-go bk-go--soft" disabled={busy} onClick={() => send("withdraw")}>Withdraw {n(mine.pendingNear)} NEAR</button>}
        </>
      )}
      {done && <p className="bk-note bk-ok" role="status">{done}</p>}
      {error && <p className="bk-note bk-bad" role="alert">{error}</p>}
      <p className="bk-muted bk-small">Run by RHEA Finance (lst.rhealab.near), not by Kibble: its rules and keys are RHEA&apos;s. <a className="bk-link" href="https://app.rhea.finance" target="_blank" rel="noreferrer">RHEA</a></p>
    </section>
  );
}
