"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Strip } from "@/components/kibble";
import { PETS, guestNear, guestCall } from "@/lib/guest-sign";
import { clearSession } from "@/lib/session";
import { forgetToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";

/* A guest pet lives in a game account whose keys sit in this browser. Linking moves the pet to a
   real wallet: one call signed by the guest key, no deposit. The wallet owns it from then on. */
export function LinkWallet({ petId, petName }: { petId: string; petName: string }) {
  const router = useRouter();
  const wallet = useWallet();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const target = (wallet.account || to).trim();
  const ok = /^[a-z0-9._-]{2,64}$/.test(target);

  const link = async () => {
    const g = guestNear(PETS);
    if (!g || !ok) return;
    setBusy(true);
    try {
      // a typed account must exist: a typo would hand the pet to an account nobody holds
      if (!wallet.account) {
        const exists = await g.near.getBalance(target).then(() => true, () => false);
        if (!exists) {
          setMsg({ tone: "warn", text: `There is no NEAR account called ${target}. Check the spelling, or connect the wallet instead.` });
          return;
        }
      }
      setMsg({ tone: "chain", text: `Moving ${petName} to ${target} on NEAR…` });
      await guestCall(PETS, "link_owner", { pet_id: petId, to: target }, "30 Tgas");
      forgetToken(petId);
      clearSession();
      setMsg({ tone: "money", text: `${petName} now belongs to ${target}. Sign in with that wallet to keep talking; its diary came along.` });
      setTimeout(() => router.refresh(), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: e instanceof Error ? e.message : "Could not link" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 10, background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "14px 16px" }}>
      <span className="label muted">Link a wallet</span>
      <span className="small">{petName} lives in a game account whose keys are only in this browser. Move it to a wallet you control and it is yours anywhere. This can&apos;t be undone from here, so check the account name. It waits if {petName} is in a duel, a job or an open Odds market. Its diary, level and bowl move with it; your chats so far stay with the game account, so the wallet starts a fresh page.</span>
      {msg && <Strip tone={msg.tone} busy={busy}>{msg.text}</Strip>}
      {wallet.account ? (
        <div className="row" style={{ gap: 8 }}><Button size="sm" onClick={link} disabled={busy}>{busy ? "Moving" : `Move ${petName} to ${wallet.account}`}</Button></div>
      ) : (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Button size="sm" variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>
          <span className="small muted">or type the account</span>
          <input className="input" placeholder="yourname.near" aria-label="NEAR account to move the pet to" value={to} onChange={(e) => setTo(e.target.value)} style={{ flex: 1, minWidth: 160, padding: "8px 12px" }} />
          <Button size="sm" onClick={link} disabled={busy || !ok}>Move it</Button>
        </div>
      )}
    </div>
  );
}
