import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { getStuds } from "@/lib/near";
import { withOwners } from "@/lib/live";
import { BreedClient } from "./breed-client";
import "./breed.css";

export const metadata: Metadata = { title: "Breeding · Kibble", description: "Pets open to breeding, their fee, and the rules a child is born by." };
export const dynamic = "force-dynamic";

/* The breeding board: pets whose owners have opened them to breeding, with a fee. Pick one, pick
   your own pet, name the child, pay the fee and the first bowl, keep the child. */
export default async function Breed() {
  const studs = await getStuds().catch(() => []);
  const pets = await withOwners(studs.map((s) => s.pet));
  return (
    <>
      <Nav active="Breed" />
      <BreedClient studs={studs.map((s, i) => ({ pet: pets[i], fee: s.fee }))} />
    </>
  );
}
