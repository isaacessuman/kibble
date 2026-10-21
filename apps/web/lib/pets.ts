import seed from "@content/seed.json";
import personalities from "@content/personalities.json";
import type { Mood, Species } from "@/components/kibble";

/* Shared shapes and helpers for pets. Live pets come from pets.kibble.near (see live.ts). The
   contract's PetView so swapping in live reads is a one-file change. */

export type Pet = {
  id: string;
  name: string;
  species: Species;
  palette: string;
  personality: string;
  trait: "crown" | "halo" | "shades" | "sparkle" | null;
  balanceUsd: number;
  kibble: number;
  level: number;
  xp: number;
  xpToNext: number;
  abandoned: boolean;
  mood: Mood;
  ageDays: number;
  earnedUsd: number;
  jobsDone: number;
  rating: number;
  duelWins: number;
  duelLosses: number;
  fedBy: number;
  owner: string;
  memory: string;
};

/** The NEAR price in dollars. The server fetches it and writes it on the <html> tag; the client reads it there. */
export function nearUsd(): number {
  if (typeof document !== "undefined") {
    const v = Number(document.documentElement.dataset.nearUsd);
    if (v > 0) return v;
  }
  return 5;
}
export const yoctoToUsdClient = (y: string) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000) * nearUsd();

/** Kibble pieces: a full bar of 8 is 0.25 NEAR, one piece per 1/32 NEAR, matching the contract. */
export function kibbleFor(balanceUsd: number) {
  const pieceUsd = nearUsd() / 32;
  return Math.min(8, Math.floor(balanceUsd / pieceUsd));
}

export function moodFor(kibble: number, daysUnvisited = 0): Mood {
  if (kibble === 0) return "asleep";
  if (daysUnvisited >= 3) return "sad";
  if (kibble < 3) return "hungry";
  return "content";
}

/** Which render to show: the trait render when content, else the mood render. */
export function renderFor(pet: Pick<Pet, "species" | "mood" | "trait">) {
  const slug = pet.mood === "content" ? pet.trait ?? "fed" : pet.mood;
  return `/pets/${pet.species}-${slug}.webp`;
}

export const money = (usd: number) => `$${usd.toFixed(2)}`;

/** What a level means: the brain tier it thinks with and how much it may spend per day. */
export function tierFor(level: number) {
  if (level >= 10) return { name: "Great brain", model: "qwen3.5-397B", note: "the largest private model" };
  if (level >= 5) return { name: "Bigger brain", model: "Qwen3.6-35B", note: "a mid-size private model" };
  return { name: "Small brain", model: "Qwen3.8-27B", note: "a compact private model" };
}
export const dailyCapNear = (level: number) => Math.min(1, 0.04 + 0.02 * (level - 1));
/** The look a level earns: a soft aura at 5, a golden one with sparkles at 10. */
export const evolutionFor = (level: number): "" | "evolved" | "legend" => (level >= 10 ? "legend" : level >= 5 ? "evolved" : "");

export function personalityFor(id: string) {
  return personalities.personalities.find((p) => p.id === id);
}

export const namePool: string[] = seed.name_pool;
