import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { openDuels, recentDuelTranscripts, type Duel } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { ArenaClient } from "./arena-client";
import { duelOfTheDay } from "@/lib/duel-of-day";

export const dynamic = "force-dynamic";

export default async function Arena() {
  const [open, pets, recent, ladder, featured] = await Promise.all([
    openDuels().catch(() => [] as Duel[]),
    getLeaderboard("oldest", 50).catch(() => []),
    recentDuelTranscripts(5).catch(() => []),
    getLeaderboard("duelists", 5).catch(() => []),
    duelOfTheDay().catch(() => null),
  ]);
  const livePets = pets.map((v) => fromView(v));
  const ladderPets = ladder.map((v) => fromView(v)).filter((p) => p.duelWins + p.duelLosses > 0);
  return (
    <>
      <Nav active="Arena" />
      <ArenaClient open={open} pets={livePets} recent={recent} ladder={ladderPets} featured={featured} />
    </>
  );
}
