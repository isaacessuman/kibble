import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { openDuels, readDuelTranscript, type Duel } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { ArenaClient } from "./arena-client";

export const dynamic = "force-dynamic";

export default async function Arena() {
  const [open, pets] = await Promise.all([openDuels().catch(() => [] as Duel[]), getLeaderboard("oldest", 50).catch(() => [])]);
  const livePets = pets.map((v) => fromView(v));
  // the most recent settled duel with a transcript on this server, for the showcase
  const recent: number[] = [];
  for (let id = Math.max(1, (open[0]?.id ?? 20) + 5); id >= 1 && recent.length < 1; id--) {
    if (readDuelTranscript(id)) recent.push(id);
  }
  const showcase = recent[0] ? readDuelTranscript(recent[0]) : null;
  return (
    <>
      <Nav active="Arena" />
      <ArenaClient open={open} pets={livePets} showcase={showcase} />
    </>
  );
}
