"use client";

import { useEffect, useState } from "react";
import { Badge, Button, PetSprite, Strip, LeafBadge } from "@/components/kibble";
import { money, renderFor, type Pet, selfSustaining } from "@/lib/pets";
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

  const all = groups.flatMap((g) => (g.pets ?? []).map((p) => ({ p, wallet: g.who === wallet.account })));
  const hungry = all.filter(({ p }) => p.mood === "hungry" || p.mood === "asleep");
  const bowls = all.reduce((n, { p }) => n + p.balanceUsd, 0);
  const earned = all.reduce((n, { p }) => n + p.earnedUsd, 0);
  // the remembered wallet is still being looked up: wait for it rather than say there are no pets
  const waking = !wallet.ready && !session;
  const loading = groups.some((g) => g.pets === null);

  return (
    <section className="wrap my">
      <header className="my__head">
        <div className="stack" style={{ gap: 4, minWidth: 0 }}>
          <span className="label" style={{ color: "var(--mint)" }}>My pets</span>
          <h1 className="display-lg">{total ? `${total} ${total === 1 ? "pet" : "pets"} in your care` : "Your pets"}</h1>
          <span className="small muted">{groups.length ? groups.map((g) => `${g.title.toLowerCase()}: ${g.who}`).join(" · ") : "Pets owned by your NEAR wallet, and the guest pet that lives in this browser."}</span>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {wallet.account
            ? <Button variant="ghost" onClick={() => wallet.disconnect()}>Disconnect</Button>
            : <Button variant="secondary" onClick={() => wallet.connect().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not connect"))}>Connect a wallet</Button>}
          <Button href="/adopt">{total ? "Adopt another" : "Adopt a pet"}</Button>
        </div>
      </header>

      {error && <Strip tone="warn">{error}</Strip>}
      {hungry.length > 0 && (
        <div className="my__needs" role="status">
          <span className="my__needs-dot" aria-hidden="true" />
          <span className="body">{hungry.map(({ p }) => p.name).join(" and ")} {hungry.length === 1 ? "is" : "are"} hungry.</span>
          {hungry.slice(0, 2).map(({ p }) => <Button key={p.id} size="sm" href={`/pet/${p.id}?feed=1`}>Feed {p.name}</Button>)}
        </div>
      )}

      {(waking || (loading && total === 0)) && <span className="body muted">Looking for your pets…</span>}

      {!waking && groups.length === 0 && (
        <div className="my__empty">
          <img src="/town/places/lawn.jpg" alt="" width={320} height={200} />
          <div className="stack" style={{ gap: 10 }}>
            <span className="display-md">No pets here yet</span>
            <p className="body muted">Connect the wallet that owns your pets, or adopt one in ten seconds. A guest pet lives in this browser; a wallet pet goes wherever your wallet goes.</p>
            <div className="row" style={{ gap: 8 }}><Button href="/adopt">Adopt a pet</Button></div>
          </div>
        </div>
      )}
      {groups.length > 0 && !loading && total === 0 && (
        <div className="card"><span className="body muted">No pets in {groups.map((g) => g.who).join(" or ")} yet. Pets bought on the market, minted from this wallet, or adopted as a guest appear here.</span></div>
      )}

      {all.length > 0 && (
        <>
          <div className="my__rooms">
            {all.map(({ p, wallet: w }) => (
              <article key={p.id} className="my__room" data-mood={p.mood}>
                <a className="my__stage" href={`/pet/${p.id}`} aria-label={`Open ${p.name}`}>
                  <span className="my__mood">{({ content: "Happy", hungry: "Hungry", sad: "Missing you", asleep: "Asleep" } as Record<string, string>)[p.mood] ?? "Fine"}</span>
                  <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} level={p.level} size="min(190px, 70%)" />
                  <span className="my__rug" aria-hidden="true" />
                </a>
                <div className="my__body">
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                    <a className="display-md my__name" href={`/pet/${p.id}`}>{p.name}</a>
                    <span className="small muted">Level {p.level} · {cap(p.species)}</span>
                  </div>
                  <div className="my__bowl">
                    <span className="my__meter" role="meter" aria-label={`${p.name}'s bowl`} aria-valuemin={0} aria-valuemax={8} aria-valuenow={p.kibble}><i style={{ width: `${Math.min(100, (p.kibble / 8) * 100)}%` }} /></span>
                    <b>{money(p.balanceUsd)}</b>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    <Badge tone={w ? "money" : "neutral"}>{w ? "Wallet" : "Guest"}</Badge>
                    {selfSustaining(p) && <LeafBadge />}
                    {p.trait && <Badge tone="rare">{cap(p.trait)}</Badge>}
                    <Badge>{p.ageDays} {p.ageDays === 1 ? "day" : "days"} old</Badge>
                  </div>
                  <WeekStrip petId={p.id} />
                  <div className="my__actions">
                    <Button href={`/pet/${p.id}?feed=1`} variant={p.kibble < 3 ? "primary" : "secondary"}>Feed</Button>
                    <Button href={`/pet/${p.id}`} variant={p.kibble < 3 ? "secondary" : "primary"}>Open {p.name}</Button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <div className="my__today">
            <span className="label muted">Across your pets</span>
            <div className="my__totals">
              <span><b>{all.length}</b> {all.length === 1 ? "pet" : "pets"}</span>
              <span><b>{money(bowls)}</b> in their bowls</span>
              <span><b>{money(earned)}</b> earned so far</span>
              <span><b>{hungry.length}</b> hungry</span>
            </div>
          </div>
        </>
      )}
    </section>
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
    <div className="stack my-week">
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
