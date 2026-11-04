import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getPetView, getStuds, getTotalPets } from "@/lib/near";
import { fromView, withOwners } from "@/lib/live";
import { getDoc } from "@/lib/db";
import { BreedClient, type Birth } from "./breed-client";
import "./breed.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "The nursery · Kibble", description: "Pets open to breeding, their fee, the latest birth, and the rules a pup is born by." };
export const dynamic = "force-dynamic";

/* The nursery, "Nursery Garden" (Isaac, 1 Nov): pets whose owners opened them to breeding, each in its
   own clay room; pick one, pick your pet, name the pup, pay the fee and the first bowl, keep the pup. */
export default async function Breed() {
  const { studs, pets, latest } = await swr("page:breed2", 30_000, async () => {
    const [studs, total] = await Promise.all([getStuds().catch(() => []), getTotalPets().catch(() => 0)]);
    const pets = await withOwners(studs.map((s) => s.pet));
    // the latest birth: the newest pet with parents, read from the newest ids down (a few past the
    // supply, for ids freed by retired pets)
    // in batches of ten at once, newest first, at most 60 ids back; none read when the supply is unknown
    let latest: Birth = null;
    let found: Awaited<ReturnType<typeof getPetView>> = null;
    for (let top = total + 10; total > 0 && top > Math.max(0, total - 50) && !found; top -= 10) {
      const ids = Array.from({ length: 10 }, (_, k) => top - k).filter((id) => id > 0);
      const views = await Promise.all(ids.map((id) => getPetView(String(id)).catch(() => null)));
      found = views.find((v) => v?.parents) ?? null;
    }
    if (found?.parents) {
      const v = found;
      const child = fromView(v);
      const [a, b] = await Promise.all(v.parents!.map((p) => getPetView(p).then((x) => (x ? fromView(x) : null), () => null)));
      // the family story as written at birth, never the summary: that later folds in the owner's private chats
      const story = (await getDoc<{ text?: string }>(`misc-born-${child.id}`).catch(() => null))?.text ?? "";
      latest = { child: { ...child, memory: story }, a, b };
    }
    return { studs, pets, latest };
  });
  return (
    <>
      <Nav active="Breed" />
      <BreedClient studs={studs.map((s, i) => ({ pet: pets[i], fee: s.fee }))} latest={latest} />
    </>
  );
}
