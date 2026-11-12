import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { withOwners } from "@/lib/live";
import { getPetsOf, getPetsPage, getTotalPets, type PetView } from "@/lib/near";
import { TownClient } from "../town-client";
import "../town.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "The painted town · Kibble", description: "Kibble Harbour as a painted map, for devices that can't draw the 3D town: walk, say hi, drop a coin in the fountain.", robots: { index: false } };

export const dynamic = "force-dynamic";

/* The painted 2D town, kept for devices that can't draw the 3D one: /town sends them here.
   It shows a cast, not the whole census: the house pets, pets that need attention, and a
   set of neighbours that rotates every hour so everyone gets seen. The viewer's own pets are added
   in the browser, and any pet can be called onto the map by name or number. */
const HOUSE = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
const CAST = 28;
const PAGE = 48;

export default async function Town() {
  // the neighbourhood: a window over the collection that moves every hour
  const hour = Math.floor(Date.now() / 3_600_000);
  const { total, pets } = await swr("page:town", 30_000, async () => {
    const [total, house] = await Promise.all([getTotalPets().catch(() => 0), getPetsOf(HOUSE).catch(() => [])]);
    const offset = total > PAGE ? (hour * 17) % Math.max(1, total - PAGE) : 0;
    const page = await getPetsPage(offset, PAGE).catch(() => [] as PetView[]);
    const seen = new Set(house.map((p) => p.id));
    const neighbours = page.filter((p) => !seen.has(p.id));
    const attention = neighbours.filter((p) => p.mood === "hungry" || p.mood === "asleep").slice(0, 4);
    const rest = neighbours.filter((p) => !attention.includes(p));
    const cast = [...house, ...attention, ...rest].slice(0, CAST);
    // no pets read at all is NEAR not answering: keep the last good cast rather than saving an empty town (12 Nov)
    if (cast.length === 0) throw new Error("NEAR did not answer");
    return { total, pets: await withOwners(cast) };
  }).catch(() => ({ total: 0, pets: [] as Awaited<ReturnType<typeof withOwners>> }));
  return (
    <>
      <Nav active="Town" />
      <TownClient pets={pets} total={total} />
    </>
  );
}
