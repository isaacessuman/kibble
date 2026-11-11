import "server-only";
import { getPetView, PETS, near } from "../near";
import { writeStoryBeat } from "../brain";
import { getDoc, insertDoc, putDoc } from "../db";
import { addEvent, memoryForOwner } from "../store";
import { grantEarned } from "../shop";
import { BEATS } from "./campaign";

/* The server's side of the Kibble Town story: when a pet set out, the reward at the end, and the lines a pet says in its
   own words. The story itself runs in the browser, so the reward is earned by playing and not proven: a pet has to have
   started at least a few minutes ago, and that is the whole check. It is a cosmetic frame and nothing more. */

export const REWARD_SKU = "lamplighter";
/** No real run through five chapters and four islands is quicker than this. */
export const MIN_RUN_MS = 3 * 60 * 1000;
type Run = { startedAt: number; grantedAt?: number };
const key = (petId: string) => `misc-isles-${petId}`;

export async function beginStory(petId: string): Promise<void> {
  await insertDoc(key(petId), "misc", { startedAt: Date.now() } satisfies Run).catch(() => false);
}

export async function claimLamps(petId: string, ownerId: string): Promise<{ granted: boolean; sku: string }> {
  const run = await getDoc<Run>(key(petId));
  if (!run) throw new Error("This pet hasn't started the story on this site yet");
  if (run.grantedAt) return { granted: true, sku: REWARD_SKU };
  if (Date.now() - run.startedAt < MIN_RUN_MS) throw new Error("The frame can be claimed 3 minutes after the story starts. Try again shortly.");
  await grantEarned(petId, REWARD_SKU, "isles:lamps");
  await putDoc(key(petId), "misc", { ...run, grantedAt: Date.now() } satisfies Run);
  const view = await getPetView(petId).catch(() => null);
  if (view) await addEvent(petId, { kind: "job", at: Date.now(), text: "You relit every lamp in Kibble Harbour with your owner, and earned the Lamplighter frame for it." }, view, ownerId).catch(() => undefined);
  return { granted: true, sku: REWARD_SKU };
}

type Beat = { text: string; at: number; pending?: boolean };
/** One short line per chapter per pet, for good: written from what the pet remembers, kept, and paid for by Kibble like a letter. */
export async function storyBeat(petId: string, chapter: number, ownerId: string): Promise<string | null> {
  const recap = BEATS[chapter];
  if (!recap) return null;
  const k = `misc-isles-beat-${petId}-${chapter}`;
  const have = await getDoc<Beat>(k).catch(() => null);
  const m = await memoryForOwner(petId, ownerId).catch(() => null);
  if (have?.text && have.at >= (m?.ownerSince ?? 0)) return have.text;
  const claimed = await insertDoc(k, "misc", { text: "", at: Date.now(), pending: true } satisfies Beat).catch(() => false);
  if (!claimed && have && !have.text && Date.now() - have.at < 120_000) return null;
  const [pet, token] = await Promise.all([getPetView(petId), near().view(PETS, "nft_token", { token_id: petId }).catch(() => null) as Promise<{ owner_id?: string } | null>]);
  if (!pet || !m) return null;
  const text = await writeStoryBeat(pet, m, m.ownerName ?? token?.owner_id?.split(".")[0], recap).catch(() => null);
  if (!text) { await putDoc(k, "misc", { text: "", at: Date.now() - 100_000, pending: true } satisfies Beat).catch(() => undefined); return null; }
  await putDoc(k, "misc", { text, at: Date.now() } satisfies Beat);
  return text;
}
