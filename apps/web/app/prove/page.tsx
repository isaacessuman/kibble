import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { livePets } from "@/lib/live";
import { ProveClient, type PickPet } from "./prove-client";
import "./prove.css";

export const metadata: Metadata = { title: "The prover · Kibble", description: "Check, link by link, that a pet's thought, a duel's verdict, a market's seal and the contracts are what Kibble says they are: the words on chain, the prompt and diary hashes, the enclave's signature and hardware, the riddle seals and the reproducible builds." };
export const dynamic = "force-dynamic";

/* The prover: one home for every proof the code can make. Nothing here needs a wallet; an owner's sign-in,
   if the browser holds one, shows the owner their own words instead of hashes. */
export default async function Prove({ searchParams }: { searchParams: Promise<{ pet?: string; tab?: string }> }) {
  const { pet, tab } = await searchParams;
  const pets: PickPet[] = (await livePets("oldest").catch(() => [])).filter((p) => !p.abandoned).slice(0, 14).map((p) => ({ id: p.id, name: p.name, species: p.species, palette: p.palette }));
  const initialTab = tab === "duel" || tab === "market" || tab === "contracts" ? tab : "pet";
  return (
    <>
      <Nav active="Prover" />
      <ProveClient initialId={typeof pet === "string" && /^\d{1,10}$/.test(pet) ? pet : ""} initialTab={initialTab} pets={pets} />
    </>
  );
}
