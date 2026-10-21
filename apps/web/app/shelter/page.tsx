import { Nav } from "@/components/kibble";
import { PETS, near, type PetView } from "@/lib/near";
import { fromView } from "@/lib/live";
import { ShelterClient } from "./shelter-client";

export const dynamic = "force-dynamic";

/** The shelter: pets asleep and untouched for two weeks, waiting for someone with food. */
export default async function Shelter() {
  const views = (await (near().view(PETS, "shelter", { limit: 40 }) as Promise<PetView[]>).catch(() => [])) as PetView[];
  const owners = await Promise.all(views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")));
  const pets = views.map((v, i) => fromView(v, owners[i]));
  return (
    <>
      <Nav active="Town" />
      <ShelterClient pets={pets} />
    </>
  );
}
