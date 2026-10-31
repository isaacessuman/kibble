import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { fromView } from "@/lib/live";
import { directory, statOffers } from "@/lib/market";
import { swr } from "@/lib/swr";
import { StreetClient, type StallPet } from "./street-client";
import "./market.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The Kibble market", description: "Every pet comes with its kibble inside. See exactly how much NEAR each pet holds, buy one, or make an offer on any pet, for sale or not." };

/* The market street (design D with A's words, picked 31 Oct): every pet in its own stall, priced against the kibble
   inside it. Data: lib/market.ts directory() (pets, kibble inside, market and arena listings, offers, wanted ads). */
export default async function Market() {
  const { pets, live, wanted } = await swr("page:market-street", 20_000, async () => {
    const [d, w] = await Promise.all([directory(), statOffers()]);
    return {
      live: d.live,
      wanted: w,
      pets: d.pets.map(({ view, ...p }): StallPet => ({ ...p, pet: fromView(view) })),
    };
  });
  return (
    <>
      <Nav active="Market" />
      <StreetClient pets={pets} live={live} wanted={wanted} />
    </>
  );
}
