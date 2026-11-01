import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { fromView } from "@/lib/live";
import { directory, statOffers } from "@/lib/market";
import { PETS, near } from "@/lib/near";
import { swr } from "@/lib/swr";
import { StreetClient, type StallPet } from "./street-client";
import "./market.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The Kibble market", description: "Every pet comes with its kibble inside. See exactly how much NEAR each pet holds, buy one, or make an offer on any pet, for sale or not." };

/* The market street (design D with A's words, picked 31 Oct): every pet in its own stall, priced against the kibble
   inside it. Data: lib/market.ts directory() (pets, kibble inside, market and arena listings, offers, wanted ads). */
export default async function Market() {
  const { pets, live, wanted } = await swr("page:market-street2", 20_000, async () => {
    const [d, w] = await Promise.all([directory(), statOffers()]);
    // a listed pet held by an open Kibble Odds market can't be bought until the hold ends (the stall says so):
    // the street says it too, instead of a Buy button that leads to a refusal
    const now = Date.now();
    const holds = new Map(await Promise.all(d.pets.filter((p) => p.listing).map(async (p) => {
      const h = (await near().view(PETS, "market_hold_of", { pet_id: p.id }).catch(() => null)) as string | null;
      return [p.id, h && Number(BigInt(h) / 1_000_000n) > now ? Number(BigInt(h) / 1_000_000n) : null] as const;
    })));
    return {
      live: d.live,
      wanted: w,
      pets: d.pets.map(({ view, ...p }): StallPet => ({ ...p, pet: fromView(view), heldUntil: holds.get(p.id) ?? null })),
    };
  });
  return (
    <>
      <Nav active="Market" />
      <StreetClient pets={pets} live={live} wanted={wanted} />
    </>
  );
}
