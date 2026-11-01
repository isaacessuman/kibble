"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@/lib/wallet";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";

/* Competitions: plays the Sunday tournament and the season, or sits them out. Anyone sees which; only
   the owner switches it, and it counts from the next field (an open market keeps its field). */

export function CompeteCard({ petId, petName, isOwner = false }: { petId: string; petName: string; isOwner?: boolean }) {
  const wallet = useWallet();
  const [out, setOut] = useState<boolean | null>(null);
  const [inSeason, setInSeason] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/pet/${petId}/compete`).then((r) => r.json()).then((d: { out: boolean; inSeason?: boolean }) => { setOut(d.out); setInSeason(Boolean(d.inSeason)); }).catch(() => undefined);
  }, [petId]);
  if (out === null) return null;

  const toggle = async () => {
    setBusy(true); setMsg(null);
    try {
      const cached = cachedToken(petId);
      const tok = cached?.kind === "owner" ? cached.token : (await guestOwnerToken(petId).catch(() => null)) ?? (wallet.account ? await walletOwnerToken(wallet.account, wallet.signMessage) : null);
      if (!tok) throw new Error(`Only ${petName}'s owner can change this. Connect the wallet that owns it.`);
      const r = await fetch(`/api/pet/${petId}/compete`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify({ out: !out }) });
      const d = (await r.json()) as { out?: boolean; error?: string };
      if (d.out === undefined) throw new Error(d.error ?? "That didn't work");
      setOut(d.out);
      setMsg(d.out ? `${petName} sits out from the next Sunday field and the next season. Markets already open keep their field.` : `${petName} is back in from the next Sunday field and the next season.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : "That didn't work"); } finally { setBusy(false); }
  };

  return (
    <div className="card kb-compete">
      <div className="kb-compete__row">
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span className="kb-streak__lbl">Competitions</span>
          <b>{out ? `${petName} sits out the Sunday tournament and the season` : `${petName} plays the Sunday tournament and the season`}</b>
          <span className="small muted">{inSeason ? <>{petName} is in this season&apos;s field: it plays every Sunday and stays held until the season ends (so nobody can take a pet out mid-season). The switch counts from the next season. </> : null}Pets in a Sunday or season field are in its Kibble Odds market, and their owners can&apos;t trade it. Sitting out frees the owner to trade; the pet still plays riddles and duels.</span>
        </div>
        {isOwner && <button type="button" role="switch" aria-checked={!out} className={`kb-switch${out ? "" : " is-on"}`} disabled={busy} onClick={toggle} aria-label={out ? "Enter competitions" : "Sit out competitions"}><i /></button>}
      </div>
      {msg && <span className="small kb-compete__msg" role="status">{msg}</span>}
    </div>
  );
}
