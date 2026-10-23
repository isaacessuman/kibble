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
                  <WeekStrip petId={p.id} />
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

type Week = { streak: number; today: boolean; thoughts: number; fedBy: string[]; feeds: number; earnedLines: number; duels: { won: number; lost: number }; bonusDue: boolean };

/** The streak and the week, read from the diary: the numbers that make a pet feel like a game. */
function WeekStrip({ petId }: { petId: string }) {
  const [w, setW] = useState<Week | null>(null);
  useEffect(() => {
    fetch(`/api/pet/${petId}/week`).then((r) => r.json()).then((d: Week) => setW(d)).catch(() => undefined);
  }, [petId]);
  if (!w) return <span className="small muted">Reading the week…</span>;
  const flame = w.streak >= 3 ? "🔥" : "";
  return (
    <div className="stack" style={{ gap: 6, background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "10px 12px" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <span className="small" style={{ fontWeight: 800 }}>{w.streak > 0 ? `${w.streak}-day streak ${flame}` : "No streak yet"}</span>
        <span className="small muted">{w.today ? "today counted" : "talk or feed today to keep it"}</span>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <Badge tone="private">{w.thoughts} thoughts this week</Badge>
        <Badge tone="money">{w.feeds} {w.feeds === 1 ? "meal" : "meals"}{w.fedBy.length ? ` · fed by ${w.fedBy.slice(0, 2).map((f) => f.split(".")[0]).join(", ")}${w.fedBy.length > 2 ? ` +${w.fedBy.length - 2}` : ""}` : ""}</Badge>
        {(w.duels.won || w.duels.lost) ? <Badge tone="rare">duels {w.duels.won}–{w.duels.lost}</Badge> : null}
        {w.earnedLines > 0 && <Badge tone="money">paid {w.earnedLines}×</Badge>}
      </div>
      <span className="small muted">Three days running earns 15 XP, every three days.{w.bonusDue ? " A bonus is waiting: say hello to collect it." : ""}</span>
    </div>
  );
}
