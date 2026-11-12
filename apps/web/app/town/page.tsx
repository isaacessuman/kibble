import type { Metadata } from "next";
import { withOwners } from "@/lib/live";
import { getPetsOf, getPetsPage, getTotalPets, type PetView } from "@/lib/near";
import { swr } from "@/lib/swr";
import { liveOn } from "@/lib/world/live-server";
import { townModel } from "@/lib/world/models";
import { WorldClient } from "../world/world-client";
import "../world/world.css";

export const metadata: Metadata = { title: "The town · Kibble", description: "Kibble Harbour and ten islands, walked in 3D as your own pet: go-karts, ferries, seaplanes, a go-kart race and a story to play." };
export const dynamic = "force-dynamic";

/* The same cast as the 2D town: the house pets, anyone who needs attention, and neighbours that rotate hourly. */
const HOUSE = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
const CAST = 28, PAGE = 48;

export default async function Town() {
  const hour = Math.floor(Date.now() / 3_600_000);
  const pets = await swr("page:world", 30_000, async () => {
    const [total, house] = await Promise.all([getTotalPets().catch(() => 0), getPetsOf(HOUSE).catch(() => [])]);
    const offset = total > PAGE ? (hour * 17) % Math.max(1, total - PAGE) : 0;
    const page = await getPetsPage(offset, PAGE).catch(() => [] as PetView[]);
    const seen = new Set(house.map((p) => p.id));
    const neighbours = page.filter((p) => !seen.has(p.id));
    const attention = neighbours.filter((p) => p.mood === "hungry" || p.mood === "asleep").slice(0, 4);
    const cast = [...house, ...attention, ...neighbours.filter((p) => !attention.includes(p))].slice(0, CAST);
    // no pets read at all is NEAR not answering: keep the last good cast rather than saving an empty town (12 Nov)
    if (cast.length === 0) throw new Error("NEAR did not answer");
    return withOwners(cast);
  }).catch(() => [] as Awaited<ReturnType<typeof withOwners>>);
  const models = [...new Set(pets.map((p) => townModel(p.species)))];
  return (
    <>
      {/* the neighbours' models, asked for with the page itself rather than once the town is built */}
      {models.map((href) => <link key={href} rel="preload" as="fetch" href={href} crossOrigin="anonymous" />)}
      <WorldClient pets={pets} liveVoice={liveOn()} />
    </>
  );
}
