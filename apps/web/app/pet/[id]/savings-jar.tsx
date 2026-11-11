"use client";

import { useEffect, useState } from "react";
import { Button, Strip } from "@/components/kibble";
import { useWallet, describeTxError } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";
import { SAVINGS_RATE_ESTIMATE, THOUGHT_NEAR, thoughtsPerDay } from "@/lib/pets";
import { savingsRefusal } from "@/lib/savings-pages";

/* The savings jar (Endow A): part of the bowl, staked through rNEAR (since 10 Nov), earning for the pet.
   The jar fills toward the line where its yield pays for a thought a day; past it the pet feeds
   itself and wears the leaf. Saving and withdrawing are the owner's wallet calls (`save`,
   `unsave` on pets.kibble.near, 1 yoctoNEAR each). Hidden on a contract without savings. */

type Jar = { principal: string; fresh: string; withdrawing: string; earned: string; cash_out?: string; cash_to?: string | null };
type Data = { available: boolean; jar?: Jar; rate?: number; measured?: boolean; pool?: string; payout?: { yield: string; returned: string } | null };

const YOCTO = 10n ** 24n;
const toNear = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const toYocto = (n: number) => ((BigInt(Math.round(n * 1e6)) * YOCTO) / 1_000_000n).toString();
const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const MIN_SAVE = 0.1;
// contracts/pets/src/savings.rs MIN_JAR: a new jar starts at 1 NEAR, and a jar emptied part way keeps 1 NEAR
const MIN_JAR = 1;
const KEEP = 0.002;

export const Leaf = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15" /><path d="M5 19l7-7" /></svg>
);

export function SavingsJar({ petId, petName, bowlNear, isWalletOwner }: { petId: string; petName: string; bowlNear: number; isWalletOwner: boolean }) {
  const wallet = useWallet();
  const [data, setData] = useState<Data | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [mode, setMode] = useState<"" | "save" | "unsave">("");
  const [amount, setAmount] = useState(0);
  const [toWallet, setToWallet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "money" | "warn"; text: string } | null>(null);
  const load = () => fetch(`/api/pet/${petId}/savings`).then((r) => r.json()).then((d: Data) => setData(d)).catch(() => undefined);
  useEffect(() => {
    // development only: ?jar=preview shows a filled jar before the contract has savings
    if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).get("jar") === "preview") {
      setData({ available: true, jar: { principal: toYocto(6), fresh: "0", withdrawing: "0", earned: toYocto(0.0412) }, rate: 0.051, measured: true });
      setPreviewing(true);
      return;
    }
    load();
  }, [petId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data?.available || !data.jar) return null;
  const rate = data.rate ?? 0.05;
  const saved = toNear(data.jar.principal);
  const earned = toNear(data.jar.earned);
  const coming = toNear(data.jar.withdrawing);
  const cashing = toNear(data.jar.cash_out ?? "0");
  const perDay = thoughtsPerDay(saved, rate);
  const feedsItself = perDay >= 1;
  const line = (THOUGHT_NEAR * 365) / rate; // NEAR needed for a thought a day
  const fill = Math.min(1, saved / line);
  const max = mode === "save" ? Math.max(0, Math.floor((bowlNear - KEEP) * 100) / 100) : saved;
  const pick = mode === "save" ? Math.min(amount, max) : Math.min(amount, saved);
  const after = mode === "save" ? saved + pick : saved - pick;
  // the smallest save: 1 NEAR into an empty jar, 0.1 NEAR on top of one (audit 28 Oct)
  const minSave = saved > 0 ? MIN_SAVE : MIN_JAR;
  const leavesTooLittle = mode === "unsave" && saved >= MIN_JAR && after > 1e-9 && after < MIN_JAR;

  const open = (m: "save" | "unsave") => {
    setNote(null);
    setMode(m);
    setToWallet(false);
    setAmount(m === "save" ? Math.min(Math.max(saved > 0 ? MIN_SAVE : MIN_JAR, Math.round(line * 10) / 10), Math.max(0, Math.floor((bowlNear - KEEP) * 100) / 100)) : saved);
  };
  const submit = async () => {
    setBusy(true);
    setNote(null);
    try {
      if (mode === "save") await wallet.call(PETS, "save", { pet_id: petId, amount: toYocto(pick) }, "1", "100000000000000");
      else await wallet.call(PETS, "unsave", { pet_id: petId, amount: pick >= saved ? data.jar!.principal : toYocto(pick), to_wallet: toWallet }, "1", "30000000000000");
      setNote({ tone: "money", text: mode === "save" ? `${fmt(pick)} NEAR is in ${petName}'s jar. It starts earning the next time the jars are counted, within about two days.` : `${fmt(pick)} NEAR is on its way ${toWallet ? `to ${wallet.account ?? "your wallet"}` : "back to the bowl"}. Validators release it in about two days, or about four if a payout cycle is already under way.` });
      setMode("");
      load();
    } catch (e) {
      // while a cycle counts the jars (a few minutes), the contract asks savers to wait
      setNote({ tone: "warn", text: savingsRefusal(e) ?? describeTxError(e, "The jar did not change") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="kb-jar">
      <div className="kb-jar__grid">
      <div className="card kb-jar__card">
        <div className="kb-jar__head">
          <h3 className="display-sm">{petName}&apos;s savings jar</h3>
          {feedsItself && <span className="kb-leaf"><Leaf />Feeds itself</span>}
        </div>
        <div className="kb-jar__body">
          <div className="kb-jar__art" aria-hidden="true">
            {saved > 0 && <><span className="kb-jar__coin" /><span className="kb-jar__coin" /><span className="kb-jar__coin" /></>}
            <div className="kb-jar__glass">
              <div className="kb-jar__fill" style={{ height: `${Math.max(saved > 0 ? 8 : 0, fill * 76)}%` }} />
              <span className="kb-jar__mark" style={{ bottom: "76%" }}>a thought a day</span>
            </div>
            <div className="kb-jar__lid" />
          </div>
          <div className="kb-jar__rows">
            <div className="kb-care__row"><span>Saved</span><b>{fmt(saved)} NEAR</b></div>
            <div className="kb-care__row"><span>Earned so far</span><b>{fmt(earned, 4)} NEAR</b></div>
            <div className="kb-care__row"><span>{data.measured ? "Rate last week" : "Rate (estimate)"}</span><b>{fmt(rate * 100, 1)}% a year</b></div>
            <div className="kb-care__row"><span>Pays for</span><b>{fmt(perDay)} thoughts a day</b></div>
            {coming - cashing > 0.00001 && <div className="kb-care__row"><span>On its way to the bowl</span><b>{fmt(coming - cashing)} NEAR</b></div>}
            {cashing > 0 && <div className="kb-care__row"><span>On its way to {data.jar.cash_to ?? "the owner's wallet"}</span><b>{fmt(cashing)} NEAR</b></div>}
          </div>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {saved === 0
            ? `Stake part of the bowl ${data.pool === "lst.rhealab.near" ? "through rNEAR, RHEA's liquid staking on NEAR, spread over more than a hundred validators" : "with a NEAR validator"}. The yield drips back into ${petName}'s bowl and pays for its thoughts. With about ${fmt(line, 1)} NEAR saved it earns the price of a level 1 thought (${THOUGHT_NEAR} NEAR) a day, for as long as the rate holds; thoughts cost more from levels 5 and 10. A new jar starts at 1 NEAR.`
            : feedsItself
              ? `${petName} feeds itself: the jar earns more than a thought a day. The savings stay ${petName}'s and sell with it.`
              : `${fmt(Math.max(0, line - saved), 1)} NEAR more and ${petName} feeds itself, a ${THOUGHT_NEAR} NEAR thought a day, for as long as the rate holds.`}
        </p>
        {note && <Strip tone={note.tone}>{note.text}</Strip>}
        {mode === "" && (
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            {isWalletOwner || previewing ? (
              <>
                <Button onClick={() => open("save")} disabled={bowlNear - KEEP < (saved > 0 ? MIN_SAVE : MIN_JAR)}>Add to savings</Button>
                {saved > 0 && <Button variant="secondary" onClick={() => open("unsave")}>Withdraw</Button>}
              </>
            ) : (
              <span className="small muted">Only {petName}&apos;s owner can fill or empty the jar. With a wallet, do it here. With a guest pet, ask on its Errands page; cashing out needs a linked wallet.</span>
            )}
          </div>
        )}
      </div>
      {mode !== "" && (
        <div className="card kb-jar__dialog" role="dialog" aria-label={mode === "save" ? "Add to savings" : "Withdraw savings"}>
          <span className="label">{mode === "save" ? `Grow ${petName}'s savings` : `Take savings out`}</span>
          {mode === "unsave" && (
            <fieldset className="kb-jar__where">
              <legend className="small muted">Where to</legend>
              <label><input type="radio" name="kb-jar-where" checked={!toWallet} onChange={() => setToWallet(false)} /> Back to {petName}&apos;s bowl</label>
              <label><input type="radio" name="kb-jar-where" checked={toWallet} onChange={() => setToWallet(true)} /> To my wallet{wallet.account ? ` (${wallet.account})` : ""}</label>
            </fieldset>
          )}
          <label htmlFor="kb-jar-amt" className="kb-jar__amt"><span>{mode === "save" ? "How much to stake from the bowl" : "How much to take back"}</span><b>{fmt(pick)} NEAR</b></label>
          <input id="kb-jar-amt" type="range" className="kb-jar__slider" min={mode === "save" ? minSave : 0.01} max={Math.max(max, minSave)} step={0.01} value={pick} onChange={(e) => setAmount(Number(e.target.value))} style={{ ["--p" as string]: `${(pick / Math.max(max, 0.01)) * 100}%` }} />
          <div className="kb-jar__scale"><span>{mode === "save" ? fmt(minSave) : "0.01"}</span><span>{mode === "save" ? `bowl: ${fmt(bowlNear)} NEAR` : `saved: ${fmt(saved)} NEAR`}</span></div>
          <div className="kb-jar__proj">
            <b>{after > 0 ? `About ${fmt(after * rate, 2)} NEAR a year, or ${fmt(thoughtsPerDay(after, rate))} thoughts a day at ${THOUGHT_NEAR} NEAR each.` : "The jar will be empty."}</b>
            <span className="small">{data.measured ? `At last week's rate, ${fmt(rate * 100, 1)}% a year.` : `An estimate at about ${fmt(SAVINGS_RATE_ESTIMATE * 100, 1)}% a year: what rNEAR pays, less Kibble's 10% of the yield. The real rate shows here after the first week.`} {mode === "unsave" ? "Validators release it in about two days, or about four if a cycle is already under way." : "It starts earning from the next count, within about two days."}</span>
          </div>
          {leavesTooLittle && <span className="small">A jar keeps at least 1 NEAR: take back {fmt(Math.max(0, saved - MIN_JAR))} NEAR or less, or all {fmt(saved)}.</span>}
          {mode === "save" && saved === 0 && <span className="small muted">A new jar starts at 1 NEAR. Food from a sponsor or Telegram Stars stays in the bowl for 30 days and can&apos;t be saved. A pet in an open Odds market saves once it settles.</span>}
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <Button onClick={submit} disabled={busy || leavesTooLittle || pick < (mode === "save" ? minSave : 0.01) || pick > max + 1e-9}>{busy ? "Sign in your wallet" : mode === "save" ? `Stake ${fmt(pick)} NEAR` : `Withdraw ${fmt(pick)} NEAR`}</Button>
            <Button variant="secondary" onClick={() => setMode("")} disabled={busy}>Cancel</Button>
          </div>
          <span className="small muted">{mode === "unsave" && toWallet ? `Only the owner can withdraw. It goes to the wallet that asks, once validators release it, even if ${petName} changes hands meanwhile.` : `Only the owner can stake or withdraw. Savings come back to ${petName}'s bowl, or to the owner's wallet when the owner asks.`}</span>
        </div>
      )}
      </div>
    </div>
  );
}
