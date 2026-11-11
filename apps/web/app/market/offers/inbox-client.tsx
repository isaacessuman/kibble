"use client";

import { useCallback, useEffect, useState } from "react";
import { PetSprite, Strip } from "@/components/kibble";
import { ARENA } from "@/lib/guest-sign";
import type { MarketListing, Offer } from "@/lib/market";
import type { Pet } from "@/lib/pets";
import { describeTxError, useWallet } from "@/lib/wallet";
import { describe, stallArt } from "../street-client";
import { rpcPost } from "@/lib/browser-rpc";

type PetMarket = { pet: Pet; book: string; listing: MarketListing | null; offers: Offer[]; statOffers: Offer[]; heldUntil: number | null };
const near = (y: string | bigint | null | undefined) => (y == null ? 0 : Number(BigInt(y) / 10n ** 18n) / 1e6);
const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
const daysLeft = (ns: string) => Math.max(0, Math.ceil((Number(ns) / 1e6 - Date.now()) / 86_400_000));

async function view<T>(contract: string, method: string, args: Record<string, unknown>): Promise<T | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: contract, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) }).then((x) => x.json()).catch(() => null);
  const bytes = r?.result?.result as number[] | undefined;
  return bytes ? (JSON.parse(String.fromCharCode(...bytes)) as T) : null;
}

export function InboxClient({ live, market }: { live: boolean; market: string }) {
  const wallet = useWallet();
  const [mine, setMine] = useState<PetMarket[] | null>(null);
  const [myOffers, setMyOffers] = useState<Offer[]>([]);
  const [owed, setOwed] = useState<{ arena: bigint; market: bigint }>({ arena: 0n, market: 0n });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);

  const load = useCallback(async () => {
    const a = wallet.account;
    if (!a) return setMine(null);
    const pets = ((await fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}))) as { pets?: Pet[] }).pets ?? [];
    const rows = await Promise.all(pets.map(async (pet) => ({ ...((await fetch(`/api/market/pet/${pet.id}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}))) as Omit<PetMarket, "pet">), pet })));
    setMine(rows);
    const m = (await fetch(`/api/market/mine?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}))) as { offers?: Offer[]; owed?: string };
    setMyOffers(m.offers ?? []);
    const arenaOwed = await view<string>(ARENA, "owed_to", { account_id: a });
    setOwed({ arena: BigInt(arenaOwed ?? "0"), market: BigInt(m.owed ?? "0") });
  }, [wallet.account]);
  useEffect(() => { void load(); }, [load]);

  const act = async (key: string, text: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setMsg({ tone: "chain", text });
    try {
      await fn();
      setMsg({ tone: "money", text: done });
      setTimeout(() => void load(), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "That didn't go through") });
    } finally {
      setBusy(null);
    }
  };

  const withOffers = (mine ?? []).filter((r) => (r.offers?.length ?? 0) + (r.statOffers?.length ?? 0) > 0);

  return (
    <main className="ms">
      <div className="ms-wrap" style={{ paddingTop: 16 }}><a href="/market" className="small" style={{ fontWeight: 800, minHeight: 44, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Back to the street</a></div>
      <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="label muted">Your pets</span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: "clamp(40px,5vw,56px)", lineHeight: 1, letterSpacing: "-0.02em" }}>Your pets in the market</h1>
        <p className="body muted" style={{ margin: 0 }}>Sell a pet, or accept an offer on one. The NEAR in every offer is already held by the market, and accepting swaps the pet and the NEAR in one transaction. You get the offer minus Kibble&apos;s fee and the 1% that goes into the pet&apos;s bowl; the pet&apos;s kibble goes with it.</p>
      </section>
      {msg && <div className="ms-wrap"><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></div>}

      {!wallet.account ? (
        <section className="ms-wrap"><div className="ms-card" style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}><span className="body" style={{ flex: 1 }}>Connect the wallet that owns your pets to see the offers on them.</span><button type="button" className="kb-btn kb-btn--primary" onClick={() => wallet.connect().catch((e) => setMsg({ tone: "warn", text: describeTxError(e, "Could not connect") }))}>Connect a wallet</button></div></section>
      ) : (
        <>
          {(owed.arena > 0n || owed.market > 0n) && (
            <section className="ms-wrap"><div className="ms-card" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", background: "var(--mint-soft)" }}>
              <span className="body" style={{ flex: 1 }}><b>{fmt(near(owed.arena + owed.market), 4)} NEAR is waiting for you.</b> A payment to your wallet bounced, so the contract kept it for you to collect.</span>
              {owed.market > 0n && <button type="button" className="kb-btn kb-btn--primary" disabled={busy !== null} onClick={() => act("owed-m", "Confirm in your wallet.", () => wallet.call(market, "withdraw_owed", {}, "0", "50000000000000"), "On its way to your wallet.")}>Collect {fmt(near(owed.market), 4)}</button>}
              {owed.arena > 0n && <button type="button" className="kb-btn kb-btn--primary" disabled={busy !== null} onClick={() => act("owed-a", "Confirm in your wallet.", () => wallet.call(ARENA, "withdraw_owed", {}, "0", "50000000000000"), "On its way to your wallet.")}>Collect {fmt(near(owed.arena), 4)}</button>}
            </div></section>
          )}

          <section id="sell" className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 12, scrollMarginTop: 80 }}>
            <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 30 }}>Your pets</h2>
            {mine === null && <p className="body muted">Looking up your pets…</p>}
            {mine !== null && mine.length === 0 && <p className="body muted">{wallet.account} owns no pets yet. <a href="/adopt">Adopt one</a>.</p>}
            {(mine ?? []).length > 0 && (
              <div className="ms-card" style={{ display: "flex", flexDirection: "column" }}>
                {(mine ?? []).map((r) => (
                  <div key={r.pet.id} className="ms-row" style={{ alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
                      <PetSprite src={stallArt(r.pet)} species={r.pet.species} mood={r.pet.mood} name={r.pet.name} size={52} />
                      <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                        <b style={{ fontSize: 17 }}>{r.pet.name}</b>
                        <span className="small muted">{fmt(near(r.book), 3)} NEAR of kibble inside{r.heldUntil ? ` · held for an Odds market until ${new Date(r.heldUntil).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</span>
                      </span>
                    </span>
                    {r.listing ? (
                      <a href={`/market/${r.pet.id}`} className="kb-btn kb-btn--secondary kb-btn--sm">Listed at {fmt(near(r.listing.price))} NEAR</a>
                    ) : r.heldUntil ? (
                      <span className="small muted">Can be sold from {new Date(r.heldUntil).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                    ) : (
                      <a href={`/market/${r.pet.id}?sell=1`} className="kb-btn kb-btn--primary kb-btn--sm">Sell {r.pet.name}</a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 30 }}>Offers</h2>
            {mine !== null && mine.length > 0 && withOffers.length === 0 && <p className="body muted">{live ? "No offers on your pets yet. Any pet can get offers, listed or not; they show up here and on its stall." : "The market didn't answer just now. Reload in a minute."}</p>}
            {withOffers.map((r) => {
              const all = [...(r.offers ?? []), ...(r.statOffers ?? [])].sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1));
              return (
                <div key={r.pet.id} className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                    <PetSprite src={stallArt(r.pet)} species={r.pet.species} mood={r.pet.mood} name={r.pet.name} size={72} />
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                      <b style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 26 }}>{r.pet.name}</b>
                      <span className="small muted">Holds {fmt(near(r.book), 3)} NEAR of kibble{r.listing ? ` · listed at ${fmt(near(r.listing.price))} NEAR` : ""}</span>
                    </div>
                    <a href={`/market/${r.pet.id}`} className="kb-btn kb-btn--primary">Review and accept</a>
                  </div>
                  {all.map((o) => (
                    <div key={o.id} className="ms-row">
                      <span className="body">{"Match" in o.target ? <>Wanted ad: {describe(o.target.Match)}</> : <>From {o.buyer}</>} <span className="small muted">· {daysLeft(o.expires_at) === 0 ? "ended, can no longer be accepted" : `ends in ${daysLeft(o.expires_at)} ${daysLeft(o.expires_at) === 1 ? "day" : "days"}`}</span></span>
                      <span className="ms-num">{fmt(near(o.amount))} NEAR <span className="small muted">({(near(o.amount) / Math.max(near(r.book), 0.001)).toFixed(2)}× kibble)</span></span>
                    </div>
                  ))}
                </div>
              );
            })}
          </section>

          {myOffers.length > 0 && (
            <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 30 }}>Your offers</h2>
              <div className="ms-card">
                {myOffers.map((o) => (
                  <div key={o.id} className="ms-row" style={{ alignItems: "center" }}>
                    <span className="body">{"Pet" in o.target ? <a href={`/market/${o.target.Pet}`}>Pet #{o.target.Pet}</a> : <>Wanted ad: {describe(o.target.Match)}</>} <span className="small muted">· {daysLeft(o.expires_at) === 0 ? "ended: take it back to get your NEAR" : `ends in ${daysLeft(o.expires_at)} ${daysLeft(o.expires_at) === 1 ? "day" : "days"}`}</span></span>
                    <span style={{ display: "flex", gap: 10, alignItems: "center" }}><span className="ms-num">{fmt(near(o.amount))} NEAR</span><button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" disabled={busy !== null} onClick={() => act(`w-${o.id}`, "Confirm in your wallet to take it back.", () => wallet.call(market, "withdraw_offer", { offer_id: o.id }), "Your offer and its deposit are on their way back.")}>Take back</button></span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
