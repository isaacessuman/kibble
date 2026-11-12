import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { allListings, bookOf, MARKET, marketStats, matches, offersFor, statOffers } from "@/lib/market";
import { ledgerOf } from "@/lib/ledger";
import { ratingOf } from "@/lib/elo";
import { getArenaSaleFeeBps } from "@/lib/arena";
import { getPetView, near, PETS } from "@/lib/near";
import { jarOf } from "@/lib/savings";
import { validPetId } from "@/lib/ratelimit";
import { StallClient } from "./stall-client";
import "../market.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  // a pet that doesn't exist answers 404 here, before the page starts streaming (12 Nov: it said 200)
  if (!validPetId(id)) notFound();
  const pet = await livePet(id).catch(() => undefined); // NEAR not answering: the page itself says so
  if (pet === null) notFound();
  return { title: pet ? `${pet.name}'s stall · Kibble market` : "Kibble market", description: pet ? `${pet.name} comes with its kibble inside. Buy it, or make an offer, for sale or not.` : undefined };
}

/* One pet's stall (design D with A's words): what comes with it, its price against the kibble inside, buying with
   the kibble guarantee, offers, and for its owner: listing, taking it down and accepting offers. */
export default async function Stall({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) notFound();
  const [pet, view, listings, offers, wanted, stats, hold, ledger, skill, arenaFeeBps] = await Promise.all([livePet(id), getPetView(id), allListings(), offersFor(id), statOffers(), marketStats(), (near().view(PETS, "market_hold_of", { pet_id: id }) as Promise<string | null>).catch(() => null), ledgerOf(id).catch(() => null), ratingOf(id).catch(() => null), getArenaSaleFeeBps()]);
  // (5 Nov scan) the market's permission on the pet, read from pets: an accept the market refused leaves it behind,
  // and pets treats any approval as listed; and savings already asked back to the bowl, which go with the pet
  const [token, jar] = await Promise.all([
    (near().view(PETS, "nft_token", { token_id: id }) as Promise<{ approved_account_ids?: Record<string, number> } | null>).catch(() => null),
    (jarOf(id) as Promise<{ withdrawing?: string; cash_out?: string } | null>).catch(() => null),
  ]);
  const toBowl = jar ? BigInt(jar.withdrawing ?? "0") - BigInt(jar.cash_out ?? "0") : 0n;
  const heldUntil = hold && BigInt(hold) / 1_000_000n > BigInt(Date.now()) ? Number(BigInt(hold) / 1_000_000n) : null;
  if (!pet || !view) notFound();
  const book = bookOf(view as typeof view & { savings?: string }).toString();
  return (
    <>
      <Nav active="Market" />
      <StallClient
        pet={pet}
        book={book}
        savings={String((view as typeof view & { savings?: string }).savings ?? "0")}
        toBowl={(toBowl > 0n ? toBowl : 0n).toString()}
        marketApproved={!!token?.approved_account_ids && MARKET in token.approved_account_ids}
        listing={listings.find((l) => l.pet_id === id) ?? null}
        offers={offers}
        wanted={wanted.filter((o) => "Match" in o.target && matches(o.target.Match, view))}
        live={stats !== null}
        market={MARKET}
        fees={stats?.config ?? null}
        arenaFeeBps={arenaFeeBps}
        heldUntil={heldUntil}
        skill={skill}
        past={ledger ? { owners: ledger.owners.map((o) => ({ owner: o.owner, since: o.since, how: o.how })), totals: ledger.totals } : null}
      />
    </>
  );
}
