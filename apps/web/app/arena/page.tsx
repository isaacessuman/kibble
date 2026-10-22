import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { openDuels, recentDuelTranscripts, type Duel } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { ArenaClient } from "./arena-client";

export const dynamic = "force-dynamic";

export default async function Arena() {
  const [open, pets, recent, ladder] = await Promise.all([
    openDuels().catch(() => [] as Duel[]),
    getLeaderboard("oldest", 50).catch(() => []),
    recentDuelTranscripts(1).catch(() => []),
    getLeaderboard("duelists", 5).catch(() => []),
  ]);
  const livePets = pets.map((v) => fromView(v));
  const showcase = recent[0] ?? null;
  const ladderPets = ladder.map((v) => fromView(v)).filter((p) => p.duelWins + p.duelLosses > 0);
  return (
    <>
      <Nav active="Arena" />
      <ArenaClient open={open} pets={livePets} showcase={showcase} ladder={ladderPets} />
    </>
  );
}
