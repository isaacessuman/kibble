import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getPetView, getStuds, getTotalPets } from "@/lib/near";
import { fromView, withOwners } from "@/lib/live";
import { loadMemory } from "@/lib/store";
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
    let latest: Birth = null;
    for (let id = total + 6; id > 0 && id > total - 24 && !latest; id--) {
      const v = await getPetView(String(id)).catch(() => null);
      if (!v?.parents) continue;
      const child = fromView(v);
      const [a, b] = await Promise.all(v.parents.map((p) => getPetView(p).then((x) => (x ? fromView(x) : null), () => null)));
      const story = (await loadMemory(child.id).catch(() => null))?.summary ?? "";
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
