import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { fromView } from "@/lib/live";
import { directory, MARKET } from "@/lib/market";
import { swr } from "@/lib/swr";
import { WantedClient } from "./wanted-client";
import "../market.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Post a wanted ad · Kibble market", description: "Describe the pet you want. The first owner whose pet fits and who accepts sells it to you in one step." };

/* A wanted ad (a stat offer, contracts/market make_stat_offer): describe a pet by species, level, wins and rare
   trait; any owner whose pet fits can accept, and the market checks the pet on chain when they do. */
export default async function Wanted() {
  const { pets, live, fee } = await swr("page:market-wanted", 30_000, async () => {
    const d = await directory();
    return { live: d.live, fee: d.stats?.config.stat_offer_fee ?? "10000000000000000000000", pets: d.pets.map((p) => ({ id: p.id, name: p.name, species: p.species, level: p.level, wins: p.wins, ageDays: p.ageDays, rare: p.rare, book: p.book, pet: fromView(p.view) })) };
  });
  return (
    <>
      <Nav active="Market" />
      <WantedClient pets={pets} live={live} market={MARKET} fee={fee} />
    </>
  );
}
