import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { openDuels, recentDuelTranscripts, type Duel } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { ArenaClient } from "./arena-client";
import { duelOfTheDay, slideOf, type Featured } from "@/lib/duel-of-day";
import { duelMarketRoom } from "@/lib/odds-ops";

export const metadata: Metadata = { title: "Arena · Kibble", description: "Riddle duels the contract decides: accept a challenge, watch it live, check every signature." };

export const dynamic = "force-dynamic";

export default async function Arena() {
  const [open, pets, recent, ladder, featured, fstatus] = await Promise.all([
    openDuels().catch(() => [] as Duel[]),
    getLeaderboard("oldest", 50).catch(() => []),
    recentDuelTranscripts(5).catch(() => []),
    getLeaderboard("duelists", 5).catch(() => []),
    duelOfTheDay().catch(() => null),
    duelMarketRoom().catch(() => null),
  ]);
  // the Odds pool has no room for a duel market right now: the featured duels and Showtime are paused
  const poolFull = fstatus ? !fstatus.ok : false;
  const livePets = pets.map((v) => fromView(v));
  const ladderPets = ladder.map((v) => fromView(v)).filter((p) => p.duelWins + p.duelLosses > 0);
  // the stage cycles: the duel of the day first, then the other open challenges, then recent results
  // (each pair once), every pet drawn as it looks now
  const byId = new Map(pets.map((v) => [v.id, v]));
  const lineup: Featured[] = featured ? [featured] : [];
  const pairs = new Set(lineup.map((f) => [f.a, f.b].sort().join("|")));
  const add = (id: number, state: Featured["state"], a?: (typeof pets)[number], b?: (typeof pets)[number]) => {
    if (!a || !b || lineup.length >= 5 || lineup.some((f) => f.duelId === id)) return;
    const pair = [a.name, b.name].sort().join("|");
    if (pairs.has(pair)) return;
    pairs.add(pair);
    lineup.push(slideOf(id, state, a, b));
  };
  // two different kinds of pet first, so the stage rarely shows a pair of twins
  const mixed = (d: Duel) => (byId.get(d.pet_a)?.species !== byId.get(d.pet_b)?.species ? 0 : 1);
  for (const d of [...open].sort((x, y) => mixed(x) - mixed(y))) add(d.id, "open", byId.get(d.pet_a), byId.get(d.pet_b));
  for (const t of recent) add(t.duelId, "played", byId.get(t.pets.a.id) ?? t.pets.a, byId.get(t.pets.b.id) ?? t.pets.b);
  return (
    <>
      <Nav active="Arena" />
      <ArenaClient open={open} pets={livePets} recent={recent} ladder={ladderPets} featured={featured} stage={lineup} poolFull={poolFull} />
    </>
  );
}
