import "server-only";
import { wornMap } from "./looks";
import { PETS, getLeaderboard, getPetView, near, yoctoToUsd, type PetView } from "./near";
import { moodFor, type Pet } from "./pets";
import { withForms } from "./care";

/* Bridges the contract's PetView to the app's Pet shape. Every pet comes from pets.kibble.near. */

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
    xp: v.xp,
    xpToNext: v.xp_to_next ?? 40 + 20 * (v.level - 1),
    abandoned: v.abandoned ?? false,
    locked: v.locked ?? "0",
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
    quietDays: Math.max(0, Math.floor((Date.now() - Math.max(v.last_fed_at, v.last_active_at) / 1e6) / 86_400_000)),
    outfit: v.outfit ?? [],
    wardrobe: v.wardrobe ?? [],
    looks: wornMap(v.looks),
    parents: v.parents ?? null,
    children: v.children ?? 0,
    studFee: v.stud_fee ?? null,
    lastBredAt: v.last_bred_at ?? 0,
    savingsNear: v.savings ? Number(BigInt(v.savings) / 1_000_000_000_000_000_000n) / 1_000_000 : 0,
  };
}

/** A live pet by id, or null when the contract has no such pet. */
/** One pet with its owner, or null when there is no such pet. A busy or failing RPC is retried and,
    if it stays down, thrown: "no such pet" (a 404) and "NEAR did not answer" (try again) are different. */
/* The last good read of each pet on this server: when every RPC refuses at once (a burst of 429s), a page
   shows the pet as it was a few minutes ago rather than an error. Only a pet that exists is kept. */
const lastGood = new Map<string, { at: number; pet: Pet }>();
const STALE_OK_MS = 10 * 60_000;

export async function livePet(id: string): Promise<Pet | null> {
  let last: unknown;
  for (const wait of [0, 400, 1200]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const [v, token] = await Promise.all([
        getPetView(id),
        near().view(PETS, "nft_token", { token_id: id }) as Promise<{ owner_id?: string } | null>,
      ]);
      const pet = v ? (await withForms([fromView(v, token?.owner_id ?? "")]))[0] : null;
      if (pet) { lastGood.set(id, { at: Date.now(), pet }); if (lastGood.size > 500) lastGood.delete(lastGood.keys().next().value as string); }
      return pet;
    } catch (e) {
      last = e;
    }
  }
  const kept = lastGood.get(id);
  if (kept && Date.now() - kept.at < STALE_OK_MS) return kept.pet;
  throw new Error(`NEAR did not answer for pet #${id}: ${last instanceof Error ? last.message.slice(0, 120) : "unknown"}`);
}

/** Every live pet, ranked by the contract, with its owner. */
/** Attach owners to a list of views (one nft_token read each, cached upstream). */
export async function withOwners(views: PetView[]): Promise<Pet[]> {
  const owners = await Promise.all(
    views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")),
  );
  return withForms(views.map((v, i) => fromView(v, owners[i])));
}

export async function livePets(kind = "oldest"): Promise<Pet[]> {
  try {
    const views = await getLeaderboard(kind, 50);
    const owners = await Promise.all(
      views.map((v) => (near().view(PETS, "nft_token", { token_id: v.id }) as Promise<{ owner_id?: string } | null>).then((t) => t?.owner_id ?? "").catch(() => "")),
    );
    return await withForms(views.map((v, i) => fromView(v, owners[i])));
  } catch {
    return [];
  }
}
