"use client";

import { useEffect, useState } from "react";
import { Badge, Button, KibbleBar, PetSprite, Strip } from "@/components/kibble";
import { money, renderFor, type Pet } from "@/lib/pets";
import { loadSession, type GuestSession } from "@/lib/session";
import { useWallet } from "@/lib/wallet";

/* Every pet this person can act for: the ones their NEAR wallet owns, and the guest pet that
   lives in this browser. The wallet is remembered by the wallet library between visits. */

type Group = { title: string; who: string; pets: Pet[] | null };

export function MyPets() {
  const wallet = useWallet();
  const [session, setSession] = useState<GuestSession | null>(null);
  const [walletPets, setWalletPets] = useState<Pet[] | null>(null);
  const [guestPets, setGuestPets] = useState<Pet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setSession(loadSession()), []);

  const petsOf = async (account: string): Promise<Pet[]> => {
    const r = await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`, { cache: "no-store" });
    const d = (await r.json()) as { pets?: Pet[]; error?: string };
    if (!r.ok) throw new Error(d.error ?? "Could not read pets");
    return d.pets ?? [];
  };

  useEffect(() => {
    if (!wallet.account) return setWalletPets(null);
    petsOf(wallet.account).then(setWalletPets).catch((e) => setError(e.message));
  }, [wallet.account]);

  useEffect(() => {
    if (!session) return setGuestPets(null);
    petsOf(session.accountId).then(setGuestPets).catch((e) => setError(e.message));
  }, [session]);

  const groups: Group[] = [];
  if (wallet.account) groups.push({ title: "Owned by your wallet", who: wallet.account, pets: walletPets });
  if (session) groups.push({ title: "Your guest pet", who: session.accountId, pets: guestPets });
  const total = groups.reduce((n, g) => n + (g.pets?.length ?? 0), 0);

  return (
    <>
      <section className="wrap row" style={{ justifyContent: "space-between", alignItems: "end", paddingTop: 40, paddingBottom: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>My pets</span>
          <h1 className="display-lg">{total ? `${total} ${total === 1 ? "pet" : "pets"} in your care` : "Your pets"}</h1>
          <p className="body muted" style={{ maxWidth: "56ch" }}>Pets owned by your NEAR wallet, and the guest pet that lives in this browser. Each one keeps its own money, memory and record.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {wallet.account ? (
            <Button variant="ghost" onClick={() => wallet.disconnect()}>Disconnect {wallet.account}</Button>
          ) : (
            <Button variant="secondary" onClick={() => wallet.connect().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not connect"))}>Connect a wallet</Button>
          )}
          <Button href="/adopt">Adopt a pet</Button>
        </div>
      </section>

      {error && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone="warn">{error}</Strip></section>}

      {groups.length === 0 && (
        <section className="wrap" style={{ paddingBottom: 72 }}>
          <div className="card stack" style={{ gap: 12 }}>
            <span className="display-md">No pets here yet</span>
            <p className="body muted">Connect the wallet that owns your pets, or adopt one as a guest in ten seconds. A guest pet lives in this browser; a wallet pet goes wherever your wallet goes.</p>
          </div>
        </section>
      )}

      {groups.length > 0 && (
        <section className="wrap stack" style={{ gap: 12, paddingBottom: 72 }}>
          <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <span className="label muted">Your pets</span>
            <span className="small muted">{groups.map((g) => `${g.title.toLowerCase()}: ${g.who}`).join(" · ")}</span>
          </div>
          {groups.every((g) => g.pets === null) && <span className="body muted">Reading the chain…</span>}
          {groups.every((g) => g.pets !== null) && total === 0 && (
            <div className="card"><span className="body muted">No pets here yet. Pets bought on the market, minted from this wallet, or adopted as a guest appear here.</span></div>
          )}
          <div className="grid cols-4" style={{ gap: 20 }}>
            {groups.flatMap((g) =>
              (g.pets ?? []).map((p) => (
                <div key={p.id} className="card stack" style={{ padding: 16, gap: 12 }}>
                  <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} level={p.level} size="100%" />
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                    <span className="display-md">{p.name}</span><span className="label muted">{cap(p.species)}</span>
                  </div>
                  <KibbleBar filled={p.kibble} amount={money(p.balanceUsd)} name={p.name} />
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    <Badge tone={g.who === wallet.account ? "money" : "neutral"}>{g.who === wallet.account ? "Wallet" : "Guest"}</Badge>
                    {p.trait && <Badge tone="rare">{cap(p.trait)}</Badge>}
                    {p.mood === "hungry" && <Badge tone="warn" dot>Hungry</Badge>}
                    {p.mood === "asleep" && <Badge tone="neutral" dot>Asleep</Badge>}
                    <Badge>Level {p.level}</Badge><Badge>{p.ageDays} days</Badge>
                  </div>
                  <Button href={`/pet/${p.id}`} variant={p.kibble < 3 ? "primary" : "secondary"}>{p.kibble < 3 ? `Feed ${p.name}` : `Visit ${p.name}`}</Button>
                </div>
              )),
            )}
          </div>
        </section>
      )}
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
