import "server-only";
import { PETS, getLeaderboard, getPetView, near, yoctoToUsd, type PetView } from "./near";
import { allPets as seedPets, moodFor, type Pet } from "./pets";

/* Bridges the contract's PetView to the app's Pet shape. Live pets come from pets.kibble.near;
   the seed pets fill the gaps on screens that need a crowd before launch. */

export function fromView(v: PetView, owner = ""): Pet {
  const balanceUsd = yoctoToUsd(v.balance);
  return {
    id: v.id,
    name: v.name,
    species: v.species,
    palette: v.palette,
    personality: v.personality_id,
    trait: v.rare_trait === "none" ? null : v.rare_trait,
    balanceUsd,
    kibble: v.kibble,
    level: v.level,
    mood: v.mood ?? moodFor(v.kibble),
    ageDays: v.age_days,
    earnedUsd: yoctoToUsd(v.earned),
    jobsDone: v.jobs_done,
    rating: v.rating,
    duelWins: v.duel_wins,
    duelLosses: v.duel_losses,
    fedBy: v.fed_by,
    owner,
    memory: "",
  };
}

/** A live pet by id, or null when the contract has no such pet. */
export async function livePet(id: string): Promise<Pet | null> {
  try {
    const [v, token] = await Promise.all([
      getPetView(id),
      near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>,
    ]);
    return v ? fromView(v, token?.owner_id ?? "") : null;
  } catch {
    return null;
  }
}

/** Live pets first, then seed pets to fill the room. */
export async function livePets(kind = "oldest"): Promise<Pet[]> {
  let live: Pet[] = [];
  try {
    live = (await getLeaderboard(kind, 50)).map((v) => fromView(v));
  } catch {
    live = [];
  }
  const liveIds = new Set(live.map((p) => p.id));
  const fill = seedPets().filter((p) => !liveIds.has(p.id)).map((p) => ({ ...p, id: `seed-${p.id}` }));
  return [...live, ...fill];
}
