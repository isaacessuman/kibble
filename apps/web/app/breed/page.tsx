import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getLeaderboard, getStuds } from "@/lib/near";
import { fromView, withOwners } from "@/lib/live";
import { loadMemory } from "@/lib/store";
import { BreedClient, type Birth } from "./breed-client";
import "./breed.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "The nursery · Kibble", description: "Pets open to breeding, their fee, the latest birth, and the rules a child is born by." };
export const dynamic = "force-dynamic";

/* The nursery: pets whose owners have opened them to breeding, with a fee. Pick one, pick your
   own pet, name the child, pay the fee and the first bowl, keep the child. */
export default async function Breed() {
  const { studs, pets, latest } = await swr("page:breed", 30_000, async () => {
    const [studs, views] = await Promise.all([getStuds().catch(() => []), getLeaderboard("oldest", 60).catch(() => [])]);
    const pets = await withOwners(studs.map((s) => s.pet));
    // the latest birth: the youngest pet with parents, and the parents by id
    const all = views.map((v) => fromView(v));
    const child = all.filter((p) => p.parents).sort((a, b) => Number(b.id) - Number(a.id))[0];
    const story = child ? (await loadMemory(child.id).catch(() => null))?.summary ?? "" : "";
    const latest: Birth = child ? { child: { ...child, memory: story }, a: all.find((p) => p.id === child.parents?.[0]) ?? null, b: all.find((p) => p.id === child.parents?.[1]) ?? null } : null;
    return { studs, pets, latest };
  });
  return (
    <>
      <Nav active="Breed" />
      <BreedClient studs={studs.map((s, i) => ({ pet: pets[i], fee: s.fee }))} latest={latest} />
    </>
  );
}
