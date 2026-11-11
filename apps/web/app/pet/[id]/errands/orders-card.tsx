"use client";

import { useEffect, useState } from "react";
import { Button, Strip } from "@/components/kibble";
import { useWallet, describeTxError } from "@/lib/wallet";
import { ARENA, PETS, guestCall, guestNear } from "@/lib/guest-sign";
import { fmt, toYocto } from "@/lib/errand-plan";

/* Standing orders (Errands, 2 Nov): rules the owner signs once and the pet runs on its own, enforced by
   pets v18 (set_orders / clear_orders / run_order) and, for duels, by the arena's auto-accept. Until v18 is
   on mainnet the card shows the rules switched off and says so. */

type Orders = { until: string; day_budget: string; per_day_runs: number; sunday_opt_out: boolean; jar_top_up: { when_bowl_below: string; amount: string } | null; sweep: { when_bowl_above: string; keep: string } | null; runs_today?: number; spent_today?: string; live?: boolean };
type Loaded = { available: boolean; paused: boolean; orders: Orders | null; autoAccept: { owner?: string; max_stake: string; max_level_gap: number; enabled: boolean } | null };
const near = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;
// the contract allows 90 days from the chain's clock; one day of slack so a browser clock that runs ahead is not refused
const DAYS_90 = 89 * 24 * 60 * 60 * 1000;

export function OrdersCard({ petId, petName, isOwner, isGuest }: { petId: string; petName: string; isOwner: boolean; isGuest: boolean }) {
  const wallet = useWallet();
  const [d, setD] = useState<Loaded | null>(null);
  const [note, setNote] = useState<{ tone: "money" | "warn" | "chain"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // the four rules as the owner edits them
  const [topUp, setTopUp] = useState({ on: false, below: 0.1, amount: 0.2 });
  const [sweep, setSweep] = useState({ on: false, above: 2, keep: 1 });
  const [duels, setDuels] = useState({ on: false, max: 0.1 });
  const [sunday, setSunday] = useState(false);
  const load = async () => {
    const r = (await fetch(`/api/pet/${petId}/orders`, { cache: "no-store" }).then((x) => x.json()).catch(() => null)) as Loaded | null;
    if (!r) return;
    setD(r);
    if (r.orders) {
      setTopUp(r.orders.jar_top_up ? { on: true, below: near(r.orders.jar_top_up.when_bowl_below), amount: near(r.orders.jar_top_up.amount) } : (t) => ({ ...t, on: false }));
      setSweep(r.orders.sweep ? { on: true, above: near(r.orders.sweep.when_bowl_above), keep: near(r.orders.sweep.keep) } : (s) => ({ ...s, on: false }));
      setSunday(r.orders.sunday_opt_out);
    }
    if (r.autoAccept) setDuels({ on: r.autoAccept.enabled, max: near(r.autoAccept.max_stake) });
  };
  useEffect(() => { void load(); }, [petId]); // eslint-disable-line react-hooks/exhaustive-deps

  const sign = async (contract: typeof PETS | typeof ARENA, method: string, args: Record<string, unknown>, depositYocto: string, tgas: number) => {
    // a guest signs with its own key through the relayer (no deposit); a wallet attaches the yocto
    if (isGuest && guestNear(contract)) return guestCall(contract, method, args, `${tgas} Tgas`);
    return wallet.call(contract, method, args, depositYocto, `${tgas}000000000000`);
  };
  const saveRules = async () => {
    setBusy("rules"); setNote({ tone: "chain", text: "Confirm the rules in your wallet" });
    try {
      const orders = {
        until: String(BigInt(Date.now() + DAYS_90) * 1_000_000n),
        jar_top_up: topUp.on ? { when_bowl_below: toYocto(topUp.below), amount: toYocto(topUp.amount) } : null,
        sweep: sweep.on ? { when_bowl_above: toYocto(sweep.above), keep: toYocto(sweep.keep) } : null,
        sunday_opt_out: sunday,
        day_budget: toYocto(Math.max(topUp.on ? topUp.amount : 0, sweep.on ? sweep.above : 0, 0.1)),
        per_day_runs: 2,
      };
      if (!topUp.on && !sweep.on && !sunday) await sign(PETS, "clear_orders", { pet_id: petId }, "1", 30);
      else if (!topUp.on && !sweep.on) throw new Error("Sitting out Sundays is a flag on a standing order: switch on a top-up or a sweep rule with it.");
      else await sign(PETS, "set_orders", { pet_id: petId, orders }, "1", 60);
      setNote({ tone: "money", text: `${petName}'s rules are on chain for 89 days. The town clock checks them every hour; the contract refuses anything outside them.` });
      await load();
    } catch (e) { setNote({ tone: "warn", text: describeTxError(e, "The rules were not saved") }); }
    setBusy(null);
  };
  const saveDuels = async () => {
    setBusy("duels"); setNote({ tone: "chain", text: "Confirm in your wallet" });
    try {
      // the arena asks 0.01 NEAR (held, back when cleared) unless the rule on file is already this owner's
      const mine = !!d?.autoAccept && (!d.autoAccept.owner || d.autoAccept.owner === wallet.account);
      if (isGuest && !mine) throw new Error("The duel rule holds a 0.01 NEAR deposit on the arena, which a guest key can't attach: link a wallet on the pet's page first.");
      await sign(ARENA, "set_auto_accept", { pet_id: petId, rules: { max_stake: toYocto(duels.max), max_level_gap: 3, enabled: duels.on } }, mine ? "0" : "10000000000000000000000", 60);
      setNote({ tone: "money", text: duels.on ? `${petName} takes duels up to ${fmt(duels.max)} NEAR on its own (a 0.01 NEAR deposit, back when you clear it).` : "Duels are back to one signature each." });
      await load();
    } catch (e) { setNote({ tone: "warn", text: describeTxError(e, "The duel rule was not saved") }); }
    setBusy(null);
  };
  const pauseAll = async () => {
    setBusy("pause"); setNote({ tone: "chain", text: "Two signatures: the rules, then the duels" });
    try {
      if (d?.orders) await sign(PETS, "clear_orders", { pet_id: petId }, "1", 30);
      // a rule a previous owner set still holds their deposit: the arena wants a fresh 0.01 NEAR from the new owner
      const mine = !!d?.autoAccept && (!d.autoAccept.owner || d.autoAccept.owner === wallet.account);
      if (d?.autoAccept?.enabled) await sign(ARENA, "set_auto_accept", { pet_id: petId, rules: { max_stake: d.autoAccept.max_stake, max_level_gap: d.autoAccept.max_level_gap, enabled: false } }, mine ? "0" : "10000000000000000000000", 60);
      setNote({ tone: "money", text: `Everything is paused: ${petName} does nothing on its own until you set a rule again.` });
      await load();
    } catch (e) { setNote({ tone: "warn", text: describeTxError(e, "Could not pause") }); }
    setBusy(null);
  };

  const live = !!d?.available;
  const can = isOwner && !busy;
  const num = (v: number, set: (n: number) => void, step = 0.1) => <input className="input er-num" type="number" min={0} step={step} value={v} onChange={(e) => set(Number(e.target.value))} disabled={!can} aria-label="amount" />;
  return (
    <div className="er-card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2 className="display-sm">Standing orders</h2>
        {!live ? <span className="er-soon">couldn&apos;t read this from NEAR just now; reload in a minute</span> : d?.paused ? <span className="er-soon" style={{ background: "var(--coral-soft)" }}>paused by Kibble</span> : d?.orders ? <span className="er-soon" style={{ background: "var(--mint-soft)" }}>on chain · {d.orders.runs_today ?? 0} runs today</span> : null}
      </div>
      <span className="small muted">Rules {petName} follows on its own, enforced by the contract: never more than the amounts you set, and at most two runs a day for both rules together. Signed once, good for 89 days, off whenever you say.</span>
      {note && <Strip tone={note.tone} busy={busy !== null && note.tone === "chain"}>{note.text}</Strip>}
      <div className="er-rules">
        <div className="er-rule"><span>Top up the bowl from the jar when it runs low<small>below {num(topUp.below, (n) => setTopUp({ ...topUp, below: n }), 0.05)} NEAR, move {num(topUp.amount, (n) => setTopUp({ ...topUp, amount: n }))} NEAR, usually once a day</small></span><button type="button" className="er-toggle" role="switch" aria-checked={topUp.on} aria-label="Top up from the jar" onClick={() => setTopUp({ ...topUp, on: !topUp.on })} disabled={!can || !live} /></div>
        <div className="er-rule"><span>Put the spare kibble in the jar<small>when the bowl is above {num(sweep.above, (n) => setSweep({ ...sweep, above: n }))} NEAR, keep {num(sweep.keep, (n) => setSweep({ ...sweep, keep: n }))} NEAR in it</small></span><button type="button" className="er-toggle" role="switch" aria-checked={sweep.on} aria-label="Sweep into the jar" onClick={() => setSweep({ ...sweep, on: !sweep.on })} disabled={!can || !live} /></div>
        <div className="er-rule"><span>Sit out Sundays<small>recorded on chain; the Competitions switch is what leaves the field</small></span><button type="button" className="er-toggle" role="switch" aria-checked={sunday} aria-label="Sit out Sundays" onClick={() => setSunday(!sunday)} disabled={!can || !live} /></div>
        {live && <div className="row" style={{ gap: 8 }}><Button size="sm" onClick={saveRules} disabled={!can}>{busy === "rules" ? "Signing" : d?.orders ? "Update the rules · one signature" : "Set the rules · one signature"}</Button></div>}
        <div className="er-rule"><span>Take duels on its own<small>up to {num(duels.max, (n) => setDuels({ ...duels, max: n }), 0.05)} NEAR a duel, 3 levels apart at most · on the arena today</small></span><button type="button" className="er-toggle" role="switch" aria-checked={duels.on} aria-label="Take duels" onClick={() => setDuels({ ...duels, on: !duels.on })} disabled={!can} /></div>
        <div className="row" style={{ gap: 8 }}><Button size="sm" variant="secondary" onClick={saveDuels} disabled={!can}>{busy === "duels" ? "Signing" : "Save the duel rule"}</Button></div>
      </div>
      <button type="button" className="er-stamp" onClick={pauseAll} disabled={!can || (!d?.orders && !d?.autoAccept?.enabled)}>PAUSE ALL</button>
      <span className="small muted">What {petName} did on its own shows in the receipts above. Rules live on chain; the contract refuses anything outside them.</span>
    </div>
  );
}
