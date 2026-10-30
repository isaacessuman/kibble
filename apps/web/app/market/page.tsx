import { Nav } from "@/components/kibble";
import { getPetView, getLeaderboard } from "@/lib/near";
import { listings as getListings, type Listing } from "@/lib/arena";
import { fromView } from "@/lib/live";
import { MarketClient, type ListedPet } from "./market-client";
import { swr } from "@/lib/swr";

export const dynamic = "force-dynamic";

export default async function Market() {
  const { listed, all } = await swr("page:market", 15_000, async () => {
    const [ls, all] = await Promise.all([getListings().catch(() => [] as Listing[]), getLeaderboard("oldest", 50).catch(() => [])]);
    const views = await Promise.all(ls.map((l) => getPetView(l.pet_id)));
    const listed: ListedPet[] = ls.flatMap((l, i) => (views[i] ? [{ listing: l, pet: fromView(views[i]!, l.seller) }] : []));
    return { listed, all };
  });
  return (
    <>
      <Nav active="Market" />
      <MarketClient listed={listed} pets={all.map((v) => fromView(v))} />
    </>
  );
}
