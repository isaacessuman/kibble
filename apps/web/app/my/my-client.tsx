"use client";

import { useEffect, useState } from "react";
import { Button, Strip, LeafBadge } from "@/components/kibble";
import { money, roomArt, roomOf, type Pet, selfSustaining } from "@/lib/pets";
import { allSessions, loadSession, type GuestSession } from "@/lib/session";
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
  const [weeks, setWeeks] = useState<Record<string, Week>>({});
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

  // every guest pet this browser keeps, not only the latest adoption (5 Nov scan)
  useEffect(() => {
    if (!session) return setGuestPets(null);
    const accounts = [...new Set(allSessions().map((x) => x.accountId))];
    Promise.all(accounts.map((a) => petsOf(a).catch(() => [] as Pet[]))).then((lists) => setGuestPets(lists.flat())).catch((e) => setError(e.message));
  }, [session]);

  const groups: Group[] = [];
  if (wallet.account) groups.push({ title: "Owned by your wallet", who: wallet.account, pets: walletPets });
  if (session) groups.push({ title: (guestPets?.length ?? 0) > 1 ? "Your guest pets" : "Your guest pet", who: session.accountId, pets: guestPets });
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
        <h1 className="display-lg my__title">{total === 1 ? <>Your <em>pet</em></> : <>Your <em>pets</em></>}</h1>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Button href="/adopt">{total ? "Adopt another" : "Adopt a pet"}</Button>
          {wallet.account
            ? <Button variant="ghost" onClick={() => wallet.disconnect()}>Disconnect</Button>
            : <Button variant="secondary" onClick={() => wallet.connect().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not connect"))}>Connect a wallet</Button>}
        </div>
        <span className="small muted my__who">{groups.length ? groups.map((g) => `${g.title.toLowerCase()}: ${g.who}`).join(" · ") : "Pets owned by your NEAR wallet, and the guest pet that lives in this browser."}</span>
      </header>

      {error && <Strip tone="warn">{error}</Strip>}
      {hungry.length > 0 && (
        <div role="status" aria-live="polite"><a className="my__needs" href={`/pet/${hungry[0].p.id}?feed=1`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={roomArt(hungry[0].p)} alt="" width={40} height={40} />
          <span className="body"><b>{hungry.map(({ p }) => p.name).join(" and ")} {hungry.length === 1 ? "needs" : "need"} feeding:</b> feed {hungry.length === 1 ? "it" : hungry[0].p.name + " first"}</span>
          <span aria-hidden="true" className="my__chev">›</span>
        </a></div>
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
            {all.map(({ p, wallet: w }) => {
              const full = Math.round(Math.min(100, (p.kibble / 8) * 100));
              return (
                <article key={p.id} className="my__room" data-mood={p.mood}>
                  <a className="my__stage" href={`/pet/${p.id}`} aria-label={`Open ${p.name}`} style={{ backgroundImage: `url(${roomOf(p.species)})` }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="my__pet" src={roomArt(p)} alt="" width={512} height={512} loading="lazy" />
                  </a>
                  <div className="my__body">
                    <div className="my__top">
                      <a className="display-md my__name" href={`/pet/${p.id}`}>{p.name}</a>
                      <span className="my__chip">{MOOD[p.mood] ?? "Fine"}</span>
                    </div>
                    <div className="my__bowl">
                      <span className="my__bowl-lbl">Bowl</span>
                      <span className="my__meter" role="meter" aria-label={`${p.name}'s bowl`} aria-valuemin={0} aria-valuemax={8} aria-valuenow={p.kibble}><i style={{ width: `${full}%` }} /></span>
                      <b>{full}%</b>
                    </div>
                    <span className="small muted my__meta">
                      Level {p.level} {cap(p.species)} · {money(p.balanceUsd)} · {w ? "wallet" : "guest"}{selfSustaining(p) ? <> · <LeafBadge /></> : null}
                    </span>
                    <WeekLine petId={p.id} onWeek={(wk) => setWeeks((m) => (m[p.id] ? m : { ...m, [p.id]: wk }))} />
                    <Button href={`/pet/${p.id}?feed=1`} className="my__feed">Feed {p.name}</Button>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="my__today">
            <div className="my__today-lede">
              <span className="my__ico my__ico--heart" aria-hidden="true">💛</span>
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <span className="title">This week across your pets</span>
                <span className="small muted">Every thought is paid from its own bowl, on NEAR.</span>
              </div>
            </div>
            <div className="my__totals">
              <span><i className="my__ico my__ico--think" aria-hidden="true">💭</i><span><small>Thoughts</small><b>{Object.values(weeks).reduce((n, wk) => n + wk.thoughts, 0)}</b></span></span>
              <span><i className="my__ico my__ico--bowl" aria-hidden="true">🥣</i><span><small>In their bowls</small><b>{money(bowls)}</b></span></span>
              <span><i className="my__ico my__ico--earn" aria-hidden="true">✨</i><span><small>Earned so far</small><b>{money(earned)}</b></span></span>
              <span><i className="my__ico my__ico--hungry" aria-hidden="true">🍖</i><span><small>Need feeding</small><b>{hungry.length}</b></span></span>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Week = { streak: number; today: boolean; thoughts: number; fedBy: string[]; feeds: number; earnedLines: number; duels: { won: number; lost: number }; bonusDue: boolean };

const MOOD: Record<string, string> = { content: "Happy", hungry: "Hungry", sad: "Missing you", asleep: "Asleep" };

/** The streak and the week in one line, read from the diary; hands the week up for the totals. */
function WeekLine({ petId, onWeek }: { petId: string; onWeek: (w: Week) => void }) {
  const [w, setW] = useState<Week | null>(null);
  useEffect(() => {
    let alive = true;
    // a failed read (a store blip answers 502 {error}) leaves the line reading, never a half-filled week
    fetch(`/api/pet/${petId}/week`).then((r) => (r.ok ? r.json() : null)).then((d: Week | null) => { if (alive && d && d.duels) { setW(d); onWeek(d); } }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [petId]);
  if (!w) return <span className="small muted my__week">Reading the week…</span>;
  return (
    <span className="small my__week">
      <b>{w.streak > 0 ? `${w.streak >= 3 ? "🔥 " : ""}${w.streak}-day streak` : "No streak yet"}</b>
      <span className="muted"> · {w.thoughts} {w.thoughts === 1 ? "thought" : "thoughts"} this week{w.duels.won || w.duels.lost ? ` · duels ${w.duels.won}–${w.duels.lost}` : ""}{w.bonusDue ? " · a streak bonus is waiting" : ""}</span>
    </span>
  );
}
