"use client";

import { useEffect, useState } from "react";
import { Strip } from "@/components/kibble";
import { ARENA } from "@/lib/guest-sign";
import { describeTxError, useWallet } from "@/lib/wallet";
import type { AutoAcceptRecord } from "@/lib/auto-accept-rules";

/* Auto-accept (arena, 31 Oct): an owner's standing rules for one pet, kept on chain. Any challenge that fits
   (stake and level gap within the limits, never the same owner, at most three duels a week between the same
   pair) is accepted for the owner by the site's runner, so challenges get answered while they sleep. Setting
   rules the first time holds 0.01 NEAR, given back when they are cleared. Signed with the wallet (a deposit). */

const STAKES = [{ label: "0.01", yocto: "10000000000000000000000" }, { label: "0.02", yocto: "20000000000000000000000" }, { label: "0.05", yocto: "50000000000000000000000" }];
const GAPS = [1, 2, 3, 5];
const DEPOSIT = "10000000000000000000000";
const stakeCapNear = (level: number) => Math.min(1000, 40 + 20 * Math.max(0, level - 1)) / 2000;

export function AutoAcceptCard({ pet }: { pet: { id: string; name: string; level: number } }) {
  const wallet = useWallet();
  const [state, setState] = useState<{ supported: boolean; rules: AutoAcceptRecord | null } | null>(null);
  const [stake, setStake] = useState(STAKES[0].yocto);
  const [gap, setGap] = useState(2);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const load = () => fetch(`/api/pet/${pet.id}/auto-accept`, { cache: "no-store" }).then((r) => r.json()).then((d) => {
    setState(d);
    if (d.rules) { setStake(d.rules.max_stake); setGap(d.rules.max_level_gap); }
  }).catch(() => undefined);
  useEffect(() => { void load(); }, [pet.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!state?.supported || !wallet.account) return null;
  const mine = state.rules?.owner === wallet.account;
  const on = mine && state.rules?.enabled;
  const cap = stakeCapNear(pet.level);

  const save = async (enabled: boolean) => {
    setBusy(true);
    setMsg({ tone: "chain", text: "Confirm in your wallet." });
    try {
      await wallet.call(ARENA, "set_auto_accept", { pet_id: pet.id, rules: { max_stake: stake, max_level_gap: gap, enabled } }, mine ? "0" : DEPOSIT, "60000000000000");
      setMsg({ tone: "money", text: enabled ? `${pet.name} now accepts fitting challenges by itself.` : `Auto-accept is paused for ${pet.name}.` });
      await load();
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "The rules weren't saved") });
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    setBusy(true);
    setMsg({ tone: "chain", text: "Confirm in your wallet. The 0.01 NEAR deposit comes back." });
    try {
      await wallet.call(ARENA, "clear_auto_accept", { pet_id: pet.id }, "0", "60000000000000");
      setMsg({ tone: "money", text: "Rules removed and the deposit returned." });
      await load();
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "The rules weren't removed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="sp-card">
      <span className="sp-label">{on ? "Auto-accept is on" : "Auto-accept is off"}</span>
      <h2 className="sp-h1" style={{ fontSize: 28 }}>{on ? `${pet.name} takes fitting challenges by itself` : `Let ${pet.name} accept challenges by itself`}</h2>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontWeight: 800, flex: "1 1 140px" }}>Stake up to (NEAR)</span>
        {STAKES.map((s) => <button key={s.yocto} type="button" disabled={Number(s.label) > cap + 1e-9} className={`chip ${stake === s.yocto ? "chip--on" : ""}`} onClick={() => setStake(s.yocto)}><span className="sp-num">{s.label}</span></button>)}
      </div>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontWeight: 800, flex: "1 1 140px" }}>Levels apart, at most</span>
        {GAPS.map((g) => <button key={g} type="button" className={`chip ${gap === g ? "chip--on" : ""}`} onClick={() => setGap(g)}>{g}</button>)}
      </div>
      {msg && <Strip tone={msg.tone} busy={busy && msg.tone === "chain"}>{msg.text}</Strip>}
      <div className="sp-actions">
        <button type="button" className="kb-btn kb-btn--primary" disabled={busy} onClick={() => save(true)}>{on ? "Save the rules" : mine ? "Turn auto-accept on" : "Turn on · holds 0.01 NEAR"}</button>
        {on && <button type="button" className="kb-btn kb-btn--secondary" disabled={busy} onClick={() => save(false)}>Pause</button>}
      </div>
      {mine && <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" style={{ alignSelf: "center" }} disabled={busy} onClick={clear}>Remove the rules and get the 0.01 NEAR back</button>}
      <span className="sp-fine">A fitting challenge is accepted a few minutes after it arrives, unless {pet.name} is asleep or its bowl can&apos;t cover the stake. Never against your own pets, and at most three duels a week with the same pet. Stakes come from {pet.name}&apos;s bowl. The arena checks every rule again before it accepts.</span>
    </section>
  );
}
