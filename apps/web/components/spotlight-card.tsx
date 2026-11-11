"use client";

import { useEffect, useState } from "react";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { stageArt, type Pet } from "@/lib/pets";
import { useWallet } from "@/lib/wallet";

/* The spotlight (design 1A, Isaac's pick 31 Oct): the owner's pet on the duel stage under a light, the two
   bell times, and one switch. With it on, the twice-daily featured duel may pick this pet against a house
   pet; the market opens and the owner's own auto-accept rules take the duel (lib/spotlight.ts). */
export function SpotlightCard({ pet }: { pet: Pet }) {
  const wallet = useWallet();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/pet/${pet.id}/spotlight`, { cache: "no-store" }).then((r) => r.json()).then((d: { on?: boolean; blocker?: string | null }) => {
      setOn(!!d.on);
      if (d.on && d.blocker) setMsg(d.blocker);
    }).catch(() => setOn(false));
  }, [pet.id]);

  const ownerToken = async () => cachedToken(pet.id)?.kind === "owner" ? cachedToken(pet.id)!.token : (await guestOwnerToken(pet.id).catch(() => null)) ?? (wallet.account ? await walletOwnerToken(wallet.account, wallet.signMessage) : null);

  const flip = async () => {
    if (on === null || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const token = await ownerToken();
      if (!token) throw new Error(`Connect the wallet that owns ${pet.name} first.`);
      const r = await fetch(`/api/pet/${pet.id}/spotlight`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, on: !on }) });
      const d = (await r.json()) as { on?: boolean; error?: string };
      if (!r.ok) throw new Error(d.error ?? "That didn't work. Try again.");
      setOn(!!d.on);
      setMsg(d.on ? `${pet.name} can now be picked for a featured duel at the next bell.` : null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const art = stageArt({ species: pet.species, palette: pet.palette, outfit: pet.outfit, looks: Object.entries(pet.looks ?? {}) as Array<[string, string]>, rare_trait: pet.trait });
  return (
    <section className="spl" aria-labelledby={`spl-${pet.id}`}>
      <div className={`spl-stage ${on ? "spl-stage--on" : ""}`}>
        <picture><img className="spl-bg" src="/duel/stage.webp" alt="" /></picture>
        <span className="spl-beam" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="spl-pet" src={art} alt={pet.name} />
        <span className="spl-pill"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg>{on ? "In the spotlight" : "Spotlight"}</span>
      </div>
      <div className="spl-body">
        <span className="sp-label sp-label--hot">Featured duels</span>
        <h3 id={`spl-${pet.id}`} className="spl-h">Put {pet.name} in the spotlight</h3>
        <p className="spl-text">A house pet may challenge {pet.name} at 12:00 or 18:00 UTC, and people bet on the duel in Kibble Odds. If {pet.name} wins it takes the house pet&apos;s stake, less a 10% fee. If it loses, its own stake goes to the house pet. Your auto-accept above takes the duel for you, and you can&apos;t bet on your own pet&apos;s duel.</p>
        <div className="spl-times" aria-label="Featured duel times">
          <span>12:00<small>UTC</small></span>
          <span>18:00<small>UTC</small></span>
        </div>
        <button type="button" className="spl-toggle" role="switch" aria-checked={!!on} onClick={flip} disabled={on === null || busy}>
          <span>{busy ? "Saving…" : on ? "Spotlight on" : "Spotlight off"}</span>
          <span className={`spl-sw ${on ? "spl-sw--on" : ""}`} aria-hidden="true" />
        </button>
        {msg && <p className="spl-msg">{msg}</p>}
      </div>
    </section>
  );
}
