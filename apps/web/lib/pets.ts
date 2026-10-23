import seed from "@content/seed.json";
import personalities from "@content/personalities.json";
import type { Mood, Species } from "@/components/kibble";
import type { Form } from "./care-rules";

/* Shared shapes and helpers for pets. Live pets come from pets.kibble.near (see live.ts). The
   contract's PetView so swapping in live reads is a one-file change. */

export type Pet = {
  id: string;
  name: string;
  species: Species;
  palette: string;
  personality: string;
  trait: "crown" | "halo" | "shades" | "sparkle" | "comet" | null;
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
  /** what it wears and what it owns: beanie, scarf, bow, specs */
  outfit?: string[];
  wardrobe?: string[];
  /** days since anyone fed it or talked to it */
  quietDays?: number;
  /** breeding: parents by id, how many children, the stud fee in yoctoNEAR while listed */
  parents?: [string, string] | null;
  children?: number;
  studFee?: string | null;
  /** block timestamp (ns) of its last birth; parents rest seven days after one */
  lastBredAt?: number;
  /** what it grew up into at level 5 (see care-rules.ts) */
  form?: Form;
};

/** The one worn item a render shows: the head first, then the face, then the neck. */
export const shownItem = (outfit: string[] | undefined) => ["beanie", "specs", "scarf", "bow"].find((i) => outfit?.includes(i)) ?? null;
export const ITEM_NAMES: Record<string, string> = { beanie: "Beanie", scarf: "Scarf", bow: "Bow", specs: "Specs" };
export const ITEM_SLOTS: Record<string, string> = { beanie: "head", scarf: "neck", bow: "neck", specs: "face" };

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

/** A ghost: asleep with an empty bowl for a week or more. Food brings it back. */
export const GHOST_DAYS = 7;
export const isGhost = (p: Pick<Pet, "mood" | "quietDays">) => p.mood === "asleep" && (p.quietDays ?? 0) >= GHOST_DAYS;

export function moodFor(kibble: number, daysUnvisited = 0): Mood {
  if (kibble === 0) return "asleep";
  if (daysUnvisited >= 3) return "sad";
  if (kibble < 3) return "hungry";
  return "content";
}

/** Which render to show when content: the dressed render when wearing something, else its
    grown-up form, else its rare trait, else the plain fed render. Otherwise the mood render. */
export function renderFor(pet: Pick<Pet, "species" | "mood" | "trait"> & { outfit?: string[]; form?: Form }) {
  const item = pet.mood === "content" ? shownItem(pet.outfit) : null;
  const slug = item ? `fed-${item}` : pet.mood === "content" ? (pet.form ? `form-${pet.form}` : pet.trait ?? "fed") : pet.mood;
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
