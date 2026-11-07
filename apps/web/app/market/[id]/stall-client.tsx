"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { KibbleBar, Strip } from "@/components/kibble";
import { ARENA, PETS } from "@/lib/guest-sign";
import type { MarketListing, Offer } from "@/lib/market";
import { DEFAULT_FEES, priceToBook, split, type MarketFees } from "@/lib/market-math";
import { FORMS } from "@/lib/care-rules";
import { dailyCapNear, money, nearUsd, personalityFor, thoughtNear, tierFor, ITEM_NAMES, type Pet } from "@/lib/pets";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { describe, StallArt } from "../street-client";
import { FormChips, streakWords } from "@/components/skill";
import type { PetRating } from "@/lib/elo-math";
import { rpcPost } from "@/lib/browser-rpc";

const GAS_MAX = "300000000000000";
/** A plain listing only stores the price (contracts/market nft_on_approve): far less than an accept, and some wallets balk at 300 TGas. */
const GAS_LIST = "100000000000000";
/** The 0.01 NEAR returned with an offer (contracts/market OFFER_DEPOSIT). */
const OFFER_DEPOSIT = 10n ** 22n;
/** Room left for a few of the pet's own thoughts between looking and settling, in the kibble guarantee. */
const GUARANTEE = 97n;

const near = (y: string | bigint | null | undefined) => (y == null ? 0 : Number(BigInt(y) / 10n ** 18n) / 1e6);
const fmt = (n: number, d = 3) => n.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const daysLeft = (ns: string) => Math.max(0, Math.ceil((Number(ns) / 1e6 - Date.now()) / 86_400_000));
type Msg = { tone: "warn" | "money" | "chain"; text: string };

function Shield() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="m9 12 2 2 4-4" /></svg>;
}

export type PetHistory = { owners: Array<{ owner: string; since: number; how: string }>; totals: { fed: string; won: string; spent: string; saved: string } };

export function StallClient({ pet, book, savings, toBowl = "0", marketApproved = false, listing, offers, wanted, live, market, fees, arenaFeeBps = 500, heldUntil, past, skill = null }: {
  pet: Pet; book: string; savings: string; toBowl?: string; marketApproved?: boolean; listing: MarketListing | null; offers: Offer[]; wanted: Offer[]; live: boolean; market: string; fees: MarketFees | null; arenaFeeBps?: number; heldUntil: number | null; past: PetHistory | null; skill?: PetRating | null;
}) {
  const router = useRouter();
  const wallet = useWallet();
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"offer" | "list" | null>(null);
  // Escape closes the sheet, as it does the feed sheet (7 Nov scan)
  useEffect(() => { if (!sheet) return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(null); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [sheet]);
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState(7);
  const [price, setPrice] = useState("");
  // (5 Nov scan) the market's permission left on the pet with no listing behind it (an accept the market refused):
  // pets counts any approval as listed, so it blocks duels, the shop, gifts and cashing out until revoked
  const [stray, setStray] = useState(marketApproved && listing?.venue !== "market");
  const [justRefused, setJustRefused] = useState(false);
  useEffect(() => setStray(marketApproved && listing?.venue !== "market"), [marketApproved, listing]);

  const bookY = BigInt(book);
  const bookN = near(book);
  const priceY = listing ? BigInt(listing.price) : null;
  const priceN = priceY !== null ? near(priceY) : null;
  const mult = priceY !== null ? priceToBook(priceY, bookY) : null;
  const usd = (n: number) => money(n * nearUsd());
  const isOwner = !!wallet.account && wallet.account === pet.owner;
  // the older arena market takes its config's flat fee (sale_fee_bps, read live) and feeds nothing to the bowl;
  // the new market charges on the premium
  const aFee = BigInt(arenaFeeBps);
  const s = priceY === null ? null : listing?.venue === "arena" ? { fee: (priceY * aFee) / 10_000n, bowl: 0n, seller: priceY - (priceY * aFee) / 10_000n } : split(priceY, bookY, fees ?? DEFAULT_FEES);
  const guaranteeY = (bookY * GUARANTEE) / 100n;
  const allOffers = [...offers, ...wanted].sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1));
  const kibblePieces = Math.max(0, Math.min(8, pet.kibble));
  // (5 Nov scan) savings already asked back to the bowl land in the buyer's bowl after a sale, on top of the book value
  const toBowlY = BigInt(toBowl);
  const handOver = `${pet.name} and its ${fmt(bookN)} NEAR of kibble${toBowlY > 0n ? `, plus ${fmt(near(toBowlY))} NEAR on its way from its savings jar to its bowl` : ""}`;

  /** Who owns the pet now, read straight from the chain (a few tries: the transfer lands a block or two later). */
  const ownerNow = async (): Promise<string | null | undefined> => {
    for (let i = 0; i < 4; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1500));
      try {
        const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: "nft_token", args_base64: btoa(JSON.stringify({ token_id: pet.id })) } }) });
        const j = (await r.json()) as { result?: { result: number[] } };
        if (j.result) return (JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as { owner_id?: string } | null)?.owner_id ?? null;
      } catch { /* try again */ }
    }
    return undefined; // the chain didn't answer: unknown, not "refused"
  };
  /** Whether the pets contract still shows the market's permission on the pet (null: the chain didn't answer). */
  const approvedNow = async (): Promise<boolean | null> => {
    try {
      const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: "nft_token", args_base64: btoa(JSON.stringify({ token_id: pet.id })) } }) });
      const j = (await r.json()) as { result?: { result: number[] } };
      if (!j.result) return null;
      const t = JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as { owner_id?: string; approved_account_ids?: Record<string, number> } | null;
      return t?.owner_id === wallet.account && !!t?.approved_account_ids && market in t.approved_account_ids;
    } catch {
      return null;
    }
  };
  // the market refuses a sale it can't honour (the bowl under its guarantee, the pet given up) by refunding,
  // which still looks like a successful transaction: a sale is only announced once the chain shows it
  const run = async (key: string, text: string, fn: () => Promise<unknown>, done: string, sold?: (owner: string | null, result: unknown) => boolean, refused?: string, failed?: () => void) => {
    setBusy(key);
    setJustRefused(false);
    setMsg({ tone: "chain", text });
    try {
      const result = await fn();
      if (sold) {
        setMsg({ tone: "chain", text: "Checking the chain…" });
        const owner = await ownerNow();
        if (owner === undefined) {
          setMsg({ tone: "chain", text: "Sent. The chain didn't answer just now, so reload in a moment to see whether it went through." });
          setSheet(null);
          return;
        }
        if (!sold(owner, result)) throw Object.assign(new Error(refused ?? "The market refused it and refunded you."), { plain: true });
      }
      setMsg({ tone: "money", text: done });
      setSheet(null);
      setTimeout(() => router.refresh(), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: (e as { plain?: boolean }).plain ? (e as Error).message : describeTxError(e, "That didn't go through") });
      failed?.();
    } finally {
      setBusy(null);
    }
  };
  const need = async () => wallet.account ?? (await wallet.connect());

  const buy = () => listing && priceY !== null && run("buy", `Confirm ${fmt(priceN ?? 0, 2)} NEAR in your wallet.`, async () => {
    const me = await need();
    if (listing.venue === "market") await wallet.call(market, "buy", { pet_id: pet.id, approval_id: listing.approval_id, min_book: guaranteeY.toString() }, listing.price, GAS_MAX);
    else await wallet.call(ARENA, "buy", { pet_id: pet.id, approval_id: listing.approval_id }, listing.price, "120000000000000");
    return me;
  }, `${pet.name} is yours, with its kibble, its diary, its wardrobe and its record. Its chats with the old owner stay theirs: you start a fresh page.`, (o, me) => !!o && o === (me ?? wallet.account), `The sale didn't go through and your NEAR was refunded: ${pet.name}'s bowl may have dropped below its guaranteed kibble, or the pet was given up. Reload to see it now.`);

  const offer = () => run("offer", "Confirm in your wallet. Your NEAR is held by the market until the owner accepts or you take it back.", async () => {
    await need();
    const y = BigInt(nearToYocto(Number(amount)));
    await wallet.call(market, "make_offer", { pet_id: pet.id, min_book: guaranteeY.toString(), days }, (y + OFFER_DEPOSIT).toString(), "60000000000000");
  }, `Offer sent. ${pet.name}'s owner will see it.`);

  const list = () => run("list", "Confirm in your wallet. The market can move the pet only when someone pays your price.", async () => {
    await wallet.call(PETS, "nft_approve", { token_id: pet.id, account_id: live ? market : ARENA, msg: JSON.stringify({ price: nearToYocto(Number(price)) }) }, nearToYocto(0.001), GAS_LIST);
  }, `${pet.name} is listed at ${price} NEAR.`);

  const unlist = () => listing && run("unlist", "Confirm twice in your wallet: the listing, then the market's permission.", async () => {
    const venue = listing.venue === "market" ? market : ARENA;
    await wallet.call(venue, "unlist", { pet_id: pet.id });
    await wallet.call(PETS, "nft_revoke", { token_id: pet.id, account_id: venue }, "1");
  }, `${pet.name} is off the market.`);

  const accept = (o: Offer) => run(`accept-${o.id}`, `Confirm in your wallet. ${pet.name} and ${fmt(near(o.amount), 2)} NEAR swap in the same step. You hand over ${handOver}.`, async () => {
    await wallet.call(PETS, "nft_approve", { token_id: pet.id, account_id: market, msg: JSON.stringify({ accept: o.id }) }, nearToYocto(0.001), GAS_MAX);
  }, `Sold. About ${fmt(near(split(BigInt(o.amount), bookY, fees ?? DEFAULT_FEES).seller))} NEAR is on its way to you, after Kibble's fee and the bowl's share.`, (owner) => !!owner && owner !== wallet.account, `The sale didn't go through: the market refused this offer (it may no longer match, or ${pet.name}'s bowl is under the buyer's guarantee). ${pet.name} is still yours.`,
    // (5 Nov scan) a refused accept leaves the market's permission on the pet: offer to clear it right away
    () => void approvedNow().then((a) => { if (a) { setStray(true); setJustRefused(true); } }));

  const revoke = () => run("revoke", "Confirm in your wallet to take back the market's permission.", async () => {
    await wallet.call(PETS, "nft_revoke", { token_id: pet.id, account_id: market }, "1");
    setStray(false);
  }, `The market's permission is cleared: ${pet.name} can duel, shop, give and cash out again.`);

  const withdraw = (o: Offer) => run(`withdraw-${o.id}`, "Confirm in your wallet to take your offer back.", async () => {
    await wallet.call(market, "withdraw_offer", { offer_id: o.id });
  }, "Your offer and its deposit are on their way back.");

  // a Sell link (/market/ID?sell=1, from My pets, the pet's page or the market home) opens the listing sheet
  // for the owner once their wallet is known
  useEffect(() => {
    const u = new URL(location.href);
    if (u.searchParams.get("sell") !== "1" || !isOwner || priceN !== null || heldUntil) return;
    setPrice(String(Math.max(0.1, Math.round(bookN * 1.5 * 100) / 100)));
    setSheet("list");
    u.searchParams.delete("sell");
    history.replaceState(history.state, "", u.href);
  }, [isOwner, priceN, bookN, heldUntil]);
  const amountN = Number(amount) || 0;
  const presets = [1.5, 2, 3].map((m) => Math.max(0.1, Math.round(bookN * m * 100) / 100));

  return (
    <main className="ms">
      <div className="ms-wrap" style={{ paddingTop: 16 }}>
        <a href="/market" className="small" style={{ fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, textDecoration: "none" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Back to the street
        </a>
      </div>

      {msg && <div className="ms-wrap"><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></div>}
      {isOwner && stray && justRefused && <div className="ms-wrap" style={{ paddingTop: 8 }}><ClearPermission name={pet.name} onClick={revoke} disabled={busy !== null} /></div>}

      <section className="ms-wrap ms-pet">
        <div className="ms-pet__stall">
          <div style={{ position: "relative" }}>
            <StallArt p={pet} tag={priceN !== null ? fmt(priceN, 2) : "offers welcome"} />
            {pet.trait && <span className="ms-tag ms-tag--gold ms-stall__badge">{cap(pet.trait)}</span>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
            <div className="ms-card" style={{ padding: 16, borderRadius: 20 }}><span className="label muted">Bowl</span><div className="ms-num" style={{ fontSize: 22 }}>{fmt(near(BigInt(book) - BigInt(savings)))}</div></div>
            <div className="ms-card" style={{ padding: 16, borderRadius: 20 }}><span className="label muted">Savings jar</span><div className="ms-num" style={{ fontSize: 22 }}>{fmt(near(savings))}</div></div>
            <div className="ms-card" style={{ padding: 16, borderRadius: 20 }}><span className="label muted">Staked record</span><div className="ms-num" style={{ fontSize: 22 }}>{pet.duelWins + pet.duelLosses > 0 ? `${pet.duelWins}–${pet.duelLosses}` : "No duels"}</div></div>
          </div>
          <AboutPet pet={pet} past={past} skill={skill} />
          <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="label muted" style={{ marginBottom: 6 }}>What comes with {pet.name}</span>
            <div className="ms-row"><span className="body">Kibble in the bowl and savings jar</span><span className="ms-num">{fmt(bookN)} NEAR</span></div>
            <div className="ms-row"><span className="body">Its level, diary, wardrobe, record and Base pocket</span><span className="small muted">move with it</span></div>
            <div className="ms-row"><span className="body">Its chats and letters with the owner</span><span className="small muted">stay with that owner; a buyer starts a fresh page</span></div>
            <a href={`/pet/${pet.id}/ledger`} className="small" style={{ fontWeight: 800, marginTop: 8 }}>See {pet.name}&apos;s full ledger</a>
          </div>
        </div>

        <aside className="ms-pet__side">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="label muted">{cap(pet.species)} · level {pet.level} · {pet.ageDays} days old</span>
            <h1>{pet.name}</h1>
            <span className="small muted">Owned by {pet.owner || "…"}</span>
          </div>

          <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 14, boxShadow: "var(--shadow-pop)" }}>
            {priceN !== null ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                  <span className="ms-num" style={{ fontSize: 44, lineHeight: 1 }}>{fmt(priceN, 2)} NEAR</span>
                  {mult !== null && <span className={`ms-tag ${mult < 1 ? "ms-tag--mint" : ""}`}>{mult.toFixed(2)}× its kibble</span>}
                </div>
                <span className="small muted" suppressHydrationWarning>About {usd(priceN)}</span>
              </>
            ) : (
              <span className="body"><b>Not for sale.</b> {pet.name} still takes offers: if its owner likes yours, it&apos;s yours in one step.</span>
            )}
            <KibbleBar filled={kibblePieces} amount={`${fmt(bookN)} NEAR inside`} name={pet.name} size="lg" />
            {isOwner && stray && !justRefused && <ClearPermission name={pet.name} onClick={revoke} disabled={busy !== null} />}
            {isOwner ? (
              priceN !== null ? (
                <>
                  {heldUntil && <span className="body"><b>No one can buy {pet.name} before {new Date(heldUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}.</b> <span className="small muted">It&apos;s in an open Kibble Odds market, so the Buy button stays off until that market is settled. Your listing can stay up, or you can take it down.</span></span>}
                  <button type="button" className="kb-btn kb-btn--secondary" style={{ width: "100%" }} onClick={unlist} disabled={busy !== null}>Take {pet.name} off the market</button>
                </>
              ) : heldUntil ? (
                <span className="body"><b>{pet.name} can be sold from {new Date(heldUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}.</b> <span className="small muted">It&apos;s in an open Kibble Odds market, so it can&apos;t change hands until that market is settled: people betting on it are counting on that.</span></span>
              ) : (
                <button type="button" className="kb-btn kb-btn--primary" style={{ width: "100%" }} onClick={() => { setPrice(String(Math.max(0.1, Math.round(bookN * 1.5 * 100) / 100))); setSheet("list"); }}>List {pet.name} for sale</button>
              )
            ) : (
              <>
                {priceN !== null && heldUntil && <span className="body"><b>{pet.name} can be bought from {new Date(heldUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}.</b> <span className="small muted">It&apos;s in an open Kibble Odds market, so it can&apos;t change hands until that market is settled. You can still make an offer now.</span></span>}
                {priceN !== null && !heldUntil && <button type="button" className="kb-btn kb-btn--primary" style={{ width: "100%", minHeight: 56, fontSize: 18 }} onClick={buy} disabled={busy !== null}>{busy === "buy" ? "Buying…" : `Buy ${pet.name} · ${fmt(priceN, 2)} NEAR`}</button>}
                <button type="button" className="kb-btn kb-btn--secondary" style={{ width: "100%" }} onClick={() => { setAmount(String(presets[0])); setSheet("offer"); }} disabled={!live}>{live ? "Make an offer" : "Offers open with the new market"}</button>
              </>
            )}
            {listing?.venue === "arena" ? (
              <span className="small muted">Listed on the older arena market, which has no kibble guarantee: check {pet.name}&apos;s kibble just before you buy. New listings get the guarantee.</span>
            ) : (
              <div className="ms-guarantee"><Shield /><span>Kibble guarantee: if {pet.name} holds less than {fmt(near(guaranteeY))} NEAR when the sale settles, it stops and your NEAR stays yours.</span></div>
            )}
          </div>

          {s && priceN !== null && (
            <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="label muted" style={{ marginBottom: 6 }}>Where your {fmt(priceN, 2)} NEAR goes</span>
              <div className="ms-row"><span className="body">To the seller</span><span className="ms-num">{fmt(near(s.seller))}</span></div>
              {s.bowl > 0n && <div className="ms-row"><span className="body">Into {pet.name}&apos;s bowl</span><span className="ms-num" style={{ color: "var(--mint)" }}>+{fmt(near(s.bowl), 4)}</span></div>}
              <div className="ms-row"><span className="body">Kibble&apos;s fee</span><span className="ms-num">{fmt(near(s.fee), 4)}</span></div>
              <span className="small muted" style={{ marginTop: 6 }}>{listing?.venue === "arena" ? `Listed on the older arena market: ${arenaFeeBps / 100}% of the price goes to Kibble and nothing to the bowl.` : `Kibble takes ${(fees ?? DEFAULT_FEES).premium_fee_bps / 100}% of the ${fmt(Math.max(0, priceN - bookN))} NEAR above the kibble inside, and at least ${(fees ?? DEFAULT_FEES).min_fee_bps / 100}% of the price. Both come out of the price: the buyer pays nothing on top.`}</span>
            </div>
          )}

          <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="label muted" style={{ marginBottom: 6 }}>Offers on {pet.name}</span>
            {allOffers.length === 0 && <span className="body muted">{live ? "No offers yet." : "Offers open with the new Kibble market contract."}</span>}
            {allOffers.map((o) => {
              const stat = "Match" in o.target;
              const mine = wallet.account === o.buyer;
              return (
                <div key={o.id} className="ms-row" style={{ alignItems: "center", flexWrap: "wrap" }}>
                  <span className="body" style={{ minWidth: 0 }}>{stat && "Match" in o.target ? <>Wanted ad: {describe(o.target.Match)}</> : o.buyer} <span className="small muted">· {daysLeft(o.expires_at)} {daysLeft(o.expires_at) === 1 ? "day" : "days"} left</span></span>
                  <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span className="ms-num">{fmt(near(o.amount), 2)} NEAR</span>
                    {isOwner && !heldUntil && <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" onClick={() => accept(o)} disabled={busy !== null}>Accept</button>}
                    {mine && <button type="button" className="kb-btn kb-btn--ghost kb-btn--sm" onClick={() => withdraw(o)} disabled={busy !== null}>Take back</button>}
                  </span>
                </div>
              );
            })}
          </div>
        </aside>
      </section>

      {sheet && (
        <div className="ms-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.target === e.currentTarget && setSheet(null)}>
          <div className="ms-sheet__card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <h2 id="sheet-title" style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 28 }}>{sheet === "offer" ? `Make an offer for ${pet.name}` : `List ${pet.name} for sale`}</h2>
              <button type="button" aria-label="Close" onClick={() => setSheet(null)} style={{ width: 44, height: 44, borderRadius: 999, border: 0, background: "var(--cream-100)", color: "var(--ink)", cursor: "pointer" }}>✕</button>
            </div>
            {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}
            <span className="body">Kibble inside: <b className="ms-num">{fmt(bookN)} NEAR</b></span>
            {sheet === "offer" ? (
              <>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {presets.map((p, i) => <button key={p} type="button" className={`ms-chip ${amount === String(p) ? "ms-chip--on" : ""}`} onClick={() => setAmount(String(p))}><span className="ms-num">{fmt(p, 2)}</span> {[1.5, 2, 3][i]}×</button>)}
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: 6 }}><span className="small muted">Or type an amount in NEAR</span><input className="ms-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
                <span className="small muted" suppressHydrationWarning>{bookN > 0 ? `${(amountN / bookN).toFixed(2)}× its kibble · ` : ""}about {usd(amountN)}</span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{[3, 7, 14].map((d) => <button key={d} type="button" className={`ms-chip ${days === d ? "ms-chip--on" : ""}`} onClick={() => setDays(d)}>{d} days</button>)}</div>
                <div className="ms-guarantee"><Shield /><span>If {pet.name} holds less than {fmt(near(guaranteeY))} NEAR when its owner accepts, the sale stops and your NEAR stays yours.</span></div>
                <span className="small muted">Your {fmt(amountN, 2)} NEAR, plus a 0.01 NEAR deposit returned with it, is held by the market. The owner can accept it for {days} days. You can take it back any time, here or on <a href="/market/offers">Your pets in the market</a>; when it ends it isn&apos;t sent back by itself, so take it back there.</span>
                {amountN < 0.1 && <span className="small" style={{ color: "var(--coral)", fontWeight: 800 }}>Offers start at 0.1 NEAR.</span>}
                <button type="button" className="kb-btn kb-btn--primary" style={{ width: "100%", fontSize: 18 }} onClick={offer} disabled={busy !== null || amountN < 0.1}>{busy === "offer" ? "Sending…" : `Hold ${fmt(amountN + 0.01, 2)} NEAR and send the offer`}</button>
              </>
            ) : (
              <>
                <label style={{ display: "flex", flexDirection: "column", gap: 6 }}><span className="small muted">Your price in NEAR</span><input className="ms-input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
                {Number(price) > 0 && (() => { const q = split(BigInt(nearToYocto(Number(price))), bookY, fees ?? DEFAULT_FEES); return (
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <div className="ms-row"><span className="body">You get</span><span className="ms-num" style={{ color: "var(--mint)" }}>{fmt(near(q.seller))} NEAR</span></div>
                    <div className="ms-row"><span className="body">Into {pet.name}&apos;s bowl (goes with it)</span><span className="ms-num">{fmt(near(q.bowl), 4)}</span></div>
                    <div className="ms-row"><span className="body">Kibble&apos;s fee</span><span className="ms-num">{fmt(near(q.fee), 4)}</span></div>
                    <div className="ms-row" style={{ borderBottom: "1px solid var(--cream-200)" }}><span className="body">You hand over</span><span className="body"><b>{handOver}</b></span></div>
                  </div>
                ); })()}
                <span className="small muted">While listed, {pet.name} can&apos;t stake in a duel or job, shop, give from its bowl, spend its pocket or cash out its savings. Once it sells, its letters stop coming to you and any stud listing ends; your chats with it stay yours.</span>
                {price !== "" && !(Number(price) >= 0.1) && <span className="small" style={{ color: "var(--coral)", fontWeight: 800 }}>Prices start at 0.1 NEAR.</span>}
                <button type="button" className="kb-btn kb-btn--primary" style={{ width: "100%", fontSize: 18 }} onClick={list} disabled={busy !== null || !(Number(price) >= 0.1)}>{busy === "list" ? "Listing…" : `List ${pet.name} at ${price} NEAR`}</button>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

/** The way out of a half-listing: the market's permission is on the pet but it has no listing (5 Nov scan). */
function ClearPermission({ name, onClick, disabled }: { name: string; onClick: () => void; disabled: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span className="small muted">The market still has permission to move {name} but no listing, so {name} counts as listed: no duels, shop, gifts, pocket or cashing out until you clear it.</span>
      <button type="button" className="kb-btn kb-btn--secondary" style={{ width: "100%" }} onClick={onClick} disabled={disabled}>Clear market permission</button>
    </div>
  );
}

const when = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/* Everything a buyer weighs, on the stall itself: who the pet is, how far it has grown, what its thinking costs,
   how it fights and works, how it has been cared for, its family, what it wears, and who has owned it. */
function AboutPet({ pet, past, skill }: { pet: Pet; past: PetHistory | null; skill: PetRating | null }) {
  const p = personalityFor(pet.personality);
  const tier = tierFor(pet.level);
  const duels = pet.duelWins + pet.duelLosses;
  const items = [...new Set([...(pet.wardrobe ?? []), ...(pet.outfit ?? [])])].map((i) => ITEM_NAMES[i] ?? cap(i));
  const owners = past?.owners ?? [];
  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <div className="ms-row" style={{ alignItems: "flex-start", gap: 16 }}>
      <span className="small muted" style={{ flex: "0 0 112px", fontWeight: 800 }}>{k}</span>
      <span className="body" style={{ flex: 1, minWidth: 0, textAlign: "right" }}>{children}</span>
    </div>
  );
  return (
    <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span className="label muted" style={{ marginBottom: 6 }}>Before you buy {pet.name}</span>
      {p && <Row k="Personality"><b>{p.name}</b><br /><span className="small muted">{p.tagline}</span></Row>}
      <Row k="Level">
        <b>Level {pet.level}</b>{pet.form ? ` · grew up ${FORMS[pet.form].name.toLowerCase()}` : ""}
        <br /><span className="small muted">{pet.xp} of {pet.xpToNext} XP to level {pet.level + 1}</span>
      </Row>
      <Row k="Its brain">
        {tier.name}: {tier.model}
        <br /><span className="small muted">{thoughtNear(pet.level)} NEAR a thought from its bowl, at most {dailyCapNear(pet.level).toFixed(2)} NEAR a day</span>
      </Row>
      <Row k="Staked duels">{duels === 0 ? "None won or lost yet" : <>{pet.duelWins} won, {pet.duelLosses} lost <span className="small muted">({Math.round((pet.duelWins / duels) * 100)}% wins; draws not counted)</span></>}</Row>
      {skill && (
        <>
          <Row k="Rating">
            <b>{skill.rating}</b>{skill.rank ? ` · #${skill.rank} in town` : ""}
            <br /><span className="small muted">{skill.games === 0 ? "Not rated yet: every pet starts at 1200" : `skill rating from ${skill.games} rated game${skill.games === 1 ? "" : "s"} (draws and Sunday matches count too)${skill.change7d ? ` · ${skill.change7d > 0 ? "+" : ""}${skill.change7d} this week` : ""}`}</span>
          </Row>
          <Row k="Form">{skill.form ? <FormChips form={skill.form} /> : "No duels yet"}<br /><span className="small muted">last five, newest on the right</span></Row>
          <Row k="Streak">{streakWords(skill.streak)}</Row>
        </>
      )}
      <Row k="Jobs">{pet.jobsDone === 0 ? "None yet" : <>{pet.jobsDone} done, earned {money(pet.earnedUsd)}{pet.rating > 0 ? ` · rated ${pet.rating}` : ""}</>}</Row>
      <Row k="Care">
        <span style={{ textTransform: "capitalize" }}>{pet.mood}</span>{pet.abandoned ? " · abandoned" : ""}
        <br /><span className="small muted">{(pet.quietDays ?? 0) === 0 ? "Fed or talked to today" : `Last fed or talked to ${pet.quietDays} ${pet.quietDays === 1 ? "day" : "days"} ago`} · fed by {pet.fedBy} {pet.fedBy === 1 ? "person" : "people"}</span>
      </Row>
      {past && (
        <Row k="Money so far">
          <span className="small">Fed {fmt(near(past.totals.fed))} · won {fmt(near(past.totals.won))} · spent {fmt(near(past.totals.spent))} NEAR</span>
        </Row>
      )}
      <Row k="Family">
        {pet.parents ? <>Child of <a href={`/market/${pet.parents[0]}`}>#{pet.parents[0]}</a> and <a href={`/market/${pet.parents[1]}`}>#{pet.parents[1]}</a></> : "First generation"}
        <br /><span className="small muted">{pet.children ? `${pet.children} ${pet.children === 1 ? "child" : "children"}` : "No children yet"}{pet.studFee ? ` · offered for breeding at ${fmt(near(pet.studFee))} NEAR (ends if it sells)` : ""}</span>
      </Row>
      <Row k="Wardrobe">{items.length ? items.join(", ") : "Nothing yet"}{pet.trait ? <><br /><span className="small muted">Rare trait: {cap(pet.trait)}</span></> : null}</Row>
      {owners.length > 0 && (
        <Row k={owners.length === 1 ? "Owner" : `${owners.length} owners`}>
          {[...owners].reverse().slice(0, 4).map((o, i) => (
            <span key={i} style={{ display: "block" }}>{o.owner} <span className="small muted">since {when(o.since)}</span></span>
          ))}
          {owners.length > 4 && <span className="small muted">and {owners.length - 4} before</span>}
        </Row>
      )}
    </div>
  );
}
