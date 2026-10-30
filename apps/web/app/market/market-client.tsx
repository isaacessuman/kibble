"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, KibbleBar, PetSprite, Strip, PageHero, LeafBadge } from "@/components/kibble";
import { money, nearUsd, renderFor, type Pet, selfSustaining } from "@/lib/pets";
import { ARENA, PETS } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";
import type { Listing } from "@/lib/arena";
import { pocketOutstanding } from "@/lib/pocket-words";

export type ListedPet = { listing: Listing; pet: Pet };
const NEAR_USD = () => nearUsd();
const yoctoToNear = (y: string) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;
type Msg = { tone: "warn" | "money" | "chain"; text: string };
type Pocket = { usdc: string; epoch: number | null; nextNonce: number | null; inheritedBelow: number | null; baseNonce: number | null };

/** What a buyer should know about a listed pet's Base pocket: what's in it, and any signed spend that
    hasn't landed on Base yet, which its signer could still broadcast after the sale (audit A-M2). */
function PocketNote({ id, name }: { id: string; name: string }) {
  const [p, setP] = useState<Pocket | null>(null);
  useEffect(() => {
    fetch(`/api/pet/${id}/pocket`).then((r) => (r.ok ? r.json() : null)).then(setP).catch(() => setP(null));
  }, [id]);
  if (!p) return null;
  const usdc = Number(p.usdc);
  const out = pocketOutstanding(p);
  const open = out ? out.inherited + out.own : 0;
  if (open > 0) return <Strip tone="warn">{name}'s pocket on Base has {open} signed {open === 1 ? "spend" : "spends"} that {open === 1 ? "hasn't" : "haven't"} landed yet. Whoever holds {open === 1 ? "it" : "them"} could still move USDC out after you buy.</Strip>;
  if (usdc > 0) return <span className="small">Pocket on Base: <b>{usdc.toFixed(2)} USDC</b>, clear of unspent signatures. It sells with {name}.</span>;
  return null;
}

export function MarketClient({ listed, pets }: { listed: ListedPet[]; pets: Pet[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // a sale payout that bounced is kept for the seller on the arena (round-3 audit A3): they take it here
  const [owed, setOwed] = useState<bigint>(0n);
  useEffect(() => {
    if (!wallet.account) return setOwed(0n);
    const args = btoa(JSON.stringify({ account_id: wallet.account }));
    fetch("https://rpc.mainnet.fastnear.com", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ARENA, method_name: "owed_to", args_base64: args } }) })
      .then((r) => r.json())
      .then((j: { result?: { result?: number[] } }) => setOwed(j.result?.result ? BigInt(JSON.parse(String.fromCharCode(...j.result.result))) : 0n))
      .catch(() => setOwed(0n));
  }, [wallet.account]);
  const withdrawOwed = async () => {
    setBusy("owed");
    setMsg({ tone: "chain", text: "Sending what you're owed to your wallet…" });
    try {
      await wallet.call(ARENA, "withdraw_owed", {}, "0", "50000000000000");
      setMsg({ tone: "money", text: `${yoctoToNear(owed.toString())} NEAR is on its way to your wallet.` });
      setOwed(0n);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not withdraw") });
    } finally {
      setBusy(null);
    }
  };
  const [selling, setSelling] = useState(false);
  const [sellId, setSellId] = useState("");
  const [price, setPrice] = useState("0.5");
  const [owned, setOwned] = useState<Pet[]>([]);

  useEffect(() => {
    if (!wallet.account) return setOwned([]);
    fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { pets?: Pet[] }) => setOwned(d.pets ?? []))
      .catch(() => setOwned([]));
  }, [wallet.account]);

  const fail = (e: unknown, fallback: string) => {
    setMsg({ tone: "warn", text: describeTxError(e, fallback) });
    setBusy(null);
  };
  const done = (text: string) => {
    setMsg({ tone: "money", text });
    setBusy(null);
    setTimeout(() => router.refresh(), 1500);
  };

  const buy = async ({ listing, pet }: ListedPet) => {
    setBusy(`buy-${pet.id}`);
    setMsg({ tone: "chain", text: `Confirm ${yoctoToNear(listing.price)} NEAR in your wallet. ${pet.name} comes with its kibble${(pet.savingsNear ?? 0) > 0 ? ", its savings jar" : ""} and its memory.` });
    try {
      // the listing the buyer saw, by its approval: a listing re-made since (the seller emptying the pet in
      // between) is refused by the arena (audit 27 Oct; older arenas ignore the extra field)
      await wallet.call(ARENA, "buy", { pet_id: pet.id, approval_id: listing.approval_id }, listing.price, "120000000000000");
      done(`${pet.name} is yours. Its memory, record and ${money(pet.balanceUsd)} of kibble came along.`);
    } catch (e) {
      fail(e, "The purchase did not go through");
    }
  };

  const list = async () => {
    const pet = owned.find((p) => p.id === sellId);
    if (!pet) return;
    setBusy("list");
    setMsg({ tone: "chain", text: "Confirm in your wallet. The arena gets permission to transfer the pet only when someone pays." });
    try {
      await wallet.call(PETS, "nft_approve", { token_id: pet.id, account_id: ARENA, msg: JSON.stringify({ price: nearToYocto(Number(price)) }) }, nearToYocto(0.001), "80000000000000");
      setSelling(false);
      done(`${pet.name} is listed for ${price} NEAR.`);
    } catch (e) {
      fail(e, "Could not list the pet");
    }
  };

  const unlist = async (pet: Pet) => {
    setBusy(`unlist-${pet.id}`);
    setMsg({ tone: "chain", text: "Confirm twice in your wallet: the listing, then the market's approval" });
    try {
      await wallet.call(ARENA, "unlist", { pet_id: pet.id });
      // the approval the listing used stays on the pet until it is revoked; while it is there the pet
      // counts as listed (no Base pocket spending, no cash-out to a wallet, no duels)
      await wallet.call(PETS, "nft_revoke_all", { token_id: pet.id }, "1");
      done(`${pet.name} is off the market.`);
    } catch (e) {
      fail(e, "Could not unlist");
    }
  };

  const sellable = owned.filter((p) => !listed.some((l) => l.pet.id === p.id));

  return (
    <>
      <PageHero compact eyebrow="Market" tone="gold" art="/town/places/market.jpg" artAlt="The market stall" title="Pets looking for a new home." lede="Every pet comes with its money, its memory and its record. One signature and it is yours.">
        {wallet.account ? (
          <Button variant="secondary" onClick={() => setSelling((s) => !s)}>{selling ? "Close" : "List one of my pets"}</Button>
        ) : (
          <Button variant="secondary" onClick={() => wallet.connect().catch((e) => fail(e, "Could not connect"))}>Connect a wallet</Button>
        )}
        <Badge tone="rare">{listed.length === 0 ? "nothing for sale right now" : `${listed.length} for sale`}</Badge>
      </PageHero>

      {owed > 0n && (
        <section className="wrap" style={{ paddingBottom: 16 }}>
          <div className="card row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap", background: "var(--kibble-soft, #fff4e6)" }}>
            <span><b>{yoctoToNear(owed.toString())} NEAR from your sale is waiting.</b> <span className="small muted">The payout bounced; it was kept safe for you.</span></span>
            <Button size="sm" onClick={withdrawOwed} disabled={busy !== null}>{busy === "owed" ? "Withdrawing" : `Withdraw ${yoctoToNear(owed.toString())} Ⓝ`}</Button>
          </div>
        </section>
      )}

      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      {selling && wallet.account && (
        <section className="wrap" style={{ paddingBottom: 24 }}>
          <div className="card stack" style={{ gap: 16 }}>
            <span className="display-md">Sell with its story</span>
            {sellable.length === 0 ? (
              <span className="body muted">{wallet.account} owns no unlisted pets. Pets adopted as a guest live in a guest account; they can be sold once moved to a wallet.</span>
            ) : (
              <>
                <div className="row" style={{ gap: 8 }}>
                  {sellable.map((p) => <button key={p.id} type="button" className={`chip ${sellId === p.id ? "chip--on" : ""}`} onClick={() => setSellId(p.id)}>{p.name} · L{p.level} · {money(p.balanceUsd)} kibble</button>)}
                </div>
                <div className="row" style={{ gap: 12, alignItems: "end" }}>
                  <div className="stack" style={{ gap: 6 }}>
                    <label className="small" htmlFor="price">Price in NEAR</label>
                    <input className="input" id="price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" style={{ width: 140 }} />
                  </div>
                  <Button onClick={list} disabled={!sellId || !(Number(price) > 0) || busy !== null}>{busy === "list" ? "Listing" : `List for ${price} NEAR`}</Button>
                </div>
                <span className="small muted">Memory, record and kibble travel with the pet. Its daily letters stop coming to you once it is sold. 5% of the price goes to Kibble. A pet in an open riddle, Sunday or season market can&apos;t change hands until two days after that market closes.</span>
              </>
            )}
          </div>
        </section>
      )}

      <section className="wrap grid cols-4" style={{ paddingBottom: 72, gap: 20 }}>
        {listed.length === 0 && (
          <div className="card stack" style={{ gridColumn: "1 / -1" }}>
            <span className="body muted">No pets for sale right now. Pets stay with their owner until someone lists one.</span>
          </div>
        )}
        {listed.map((l) => {
          const p = l.pet;
          const near = yoctoToNear(l.listing.price);
          const own = wallet.account === l.listing.seller;
          return (
            <div key={p.id} className="card stack" style={{ padding: 16, gap: 12 }}>
              <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} size="100%" />
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="display-md">{p.name}</span><span className="label muted">{cap(p.species)}</span>
              </div>
              <KibbleBar filled={p.kibble} amount={money(p.balanceUsd)} name={p.name} />
              <PocketNote id={p.id} name={p.name} />
              {(p.savingsNear ?? 0) > 0 && <span className="small">Savings jar: <b>{(p.savingsNear ?? 0).toFixed(2)} NEAR</b>, staked and earning. It sells with {p.name}.</span>}
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                {selfSustaining(p) && <LeafBadge />}
                {p.trait && <Badge tone="rare">{cap(p.trait)}</Badge>}
                {p.mood === "hungry" && <Badge tone="warn" dot>Hungry</Badge>}
                <Badge>Level {p.level}</Badge><Badge>{p.ageDays} {p.ageDays === 1 ? "day" : "days"}</Badge>
              </div>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="num-lg">{near} NEAR</span>
                <span className="small muted" suppressHydrationWarning>≈ {money(near * NEAR_USD())} · incl. {money(p.balanceUsd)} kibble</span>
              </div>
              <span className="small muted">Sold by {l.listing.seller}</span>
              {own ? (
                <Button variant="ghost" onClick={() => unlist(p)} disabled={busy !== null}>Take off the market</Button>
              ) : wallet.account ? (
                <Button onClick={() => buy(l)} disabled={busy !== null}>{busy === `buy-${p.id}` ? "Buying" : `Adopt ${p.name}`}</Button>
              ) : (
                <Button variant="secondary" onClick={() => wallet.connect().catch((e) => fail(e, "Could not connect"))}>Connect to adopt</Button>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
