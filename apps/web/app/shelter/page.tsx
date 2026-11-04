import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { PETS, near, type PetView } from "@/lib/near";
import { fromView, livePets, withOwners } from "@/lib/live";
import { isGhost } from "@/lib/pets";
import { ShelterClient } from "./shelter-client";
import "./shelter.css";

export const metadata: Metadata = { title: "The shelter · Kibble", description: "Pets asleep and alone for two weeks. Take one home for the price of its food; it keeps its diary and level." };
export const dynamic = "force-dynamic";

/* The shelter, "Rescue Home" (Isaac, 2 Nov): pets asleep and untouched for two weeks wait on cots; anyone
   with a wallet takes one home for the contract's minimum food, which lands in its bowl. The page reads
   the chain live (a pet leaves the moment it's fed), and says so when the chain doesn't answer rather
   than showing an empty room. */
export default async function Shelter({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  let views: PetView[] | null = null;
  try {
    views = (await near().view(PETS, "shelter", { limit: 40 })) as PetView[];
  } catch {
    views = null;
  }
  let pets = views ? await withOwners(views) : [];
  // outside production, ?preview=1 shows the first live pets as if they were waiting, for layout checks
  if (process.env.NODE_ENV !== "production" && (await searchParams).preview === "1") pets = (await livePets("oldest").catch(() => [])).slice(0, 3).map((p) => ({ ...p, mood: "asleep" as const, quietDays: 16, abandoned: true }));
  // the contract's own minimum, never a number typed here: a config change can't break every adoption
  const cfg = await (near().view(PETS, "get_config", {}) as Promise<{ min_food: string; feed_fee_bps: number }>).catch(() => null);
  // ghosts on the lawn: asleep a week or more with an empty bowl, not yet in the shelter (one feed brings them back)
  const ghosts = (await livePets("oldest").catch(() => [])).filter((p) => isGhost(p) && !p.abandoned).slice(0, 6);
  return (
    <>
      <Nav active="Town" />
      <ShelterClient pets={pets} down={views === null} minFood={cfg?.min_food ?? null} feeBps={cfg?.feed_fee_bps ?? 200} ghosts={ghosts} />
    </>
  );
}
