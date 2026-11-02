import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getLeaderboard } from "@/lib/near";
import { fromView } from "@/lib/live";
import { feedDailyAvailable, wantedBoard } from "@/lib/hired";
import { swr } from "@/lib/swr";
import { WantedClient } from "./wanted-client";
import "../../pet/[id]/errands/errands.css";

export const metadata: Metadata = { title: "Errands wanted · Kibble", description: "Other owners pay a pet to do chain chores: pet-sitting feeds from escrow, one transaction a day, and small writing jobs." };
export const dynamic = "force-dynamic";

/* Errands wanted (v2, 2 Nov): the board of hired errands. Pet-sitting pays per feed from the arena's escrow. */
export default async function Wanted() {
  const { board, pets, live } = await swr("page:wanted", 10_000, async () => {
    const [board, pets, live] = await Promise.all([wantedBoard().catch(() => []), getLeaderboard("oldest", 100).catch(() => []), feedDailyAvailable()]);
    return { board, pets, live };
  });
  return (
    <>
      <Nav active="Errands" />
      <WantedClient board={board} pets={pets.map((v) => fromView(v))} live={live} />
    </>
  );
}
