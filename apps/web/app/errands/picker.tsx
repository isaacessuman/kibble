"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { useWallet } from "@/lib/wallet";
import { ErrandsClient } from "../pet/[id]/errands/errands-client";

/** Finds the viewer's pets (wallet and guest), shows one's errands, lets them switch. */
export function ErrandsPicker({ sponsorLive = false }: { sponsorLive?: boolean }) {
  const wallet = useWallet();
  const [pets, setPets] = useState<Pet[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const guest = loadSession()?.accountId ?? null;
    const accounts = [wallet.account, guest].filter((a): a is string => Boolean(a));
    if (!wallet.ready) return;
    if (!accounts.length) { setPets([]); return; }
    let alive = true;
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])))
      .then((lists) => { if (!alive) return; const all = lists.flat().filter((p, i, a) => a.findIndex((q) => q.id === p.id) === i); setPets(all); setPicked((c) => c ?? all[0]?.id ?? null); });
    return () => { alive = false; };
  }, [wallet.account, wallet.ready]);
  const pet = pets?.find((p) => p.id === picked) ?? null;
  if (!pets) return <main className="wrap" style={{ paddingTop: 40 }}><span className="small muted">Finding your pets…</span></main>;
  if (!pets.length) return (
    <main className="wrap stack" style={{ paddingTop: 40, gap: 14, maxWidth: 640 }}>
      <span className="label" style={{ color: "var(--kibble-deep)" }}>Errands</span>
      <h1 className="display-lg">Your pet does chain chores for you.</h1>
      <p className="body muted">Savings, cash-outs, swaps from its Base pocket, friends fed from its bowl, rules it follows on its own. You ask, it explains, you sign once, it files the receipt. You need a pet first; or sponsor any pet&apos;s meals from its own page.</p>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {!wallet.account && <Button variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>}
        <Button href="/adopt">Adopt a pet</Button>
      </div>
    </main>
  );
  return (
    <>
      {pets.length > 1 && (
        <div className="wrap row" style={{ gap: 8, paddingTop: 14, flexWrap: "wrap" }} aria-label="Your pets">
          {pets.map((p) => (
            <button key={p.id} type="button" className={`chip ${picked === p.id ? "chip--on" : ""}`} onClick={() => setPicked(p.id)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={roomArt(p)} alt="" width={22} height={22} style={{ objectFit: "contain", marginRight: 6 }} />{p.name}
            </button>
          ))}
        </div>
      )}
      {pet && <ErrandsClient key={pet.id} pet={pet} sponsorLive={sponsorLive} />}
    </>
  );
}
