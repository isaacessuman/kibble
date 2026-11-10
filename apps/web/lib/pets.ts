import seed from "@content/seed.json";
import { paletteTint, tinted } from "./palette";
import personalities from "@content/personalities.json";
import type { Mood, Species } from "@/components/kibble";
import type { Form } from "./care-rules";
import { DYES, SCENES, cutoutFor, layersFor, outfitSlug, outfitsOf, wornMap, type Worn } from "./looks";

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
  /** NEAR locked in a duel or a job (yocto, as a string): such a pet can't leave the shelter yet */
  locked?: string;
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
  /** what it wears from the looks shop, by slot: outfits, room, frame, voice, dye */
  looks?: Worn;
  /** days since anyone fed it or talked to it */
  quietDays?: number;
  /** breeding: parents by id, how many children, the stud fee in yoctoNEAR while listed */
  parents?: [string, string] | null;
  children?: number;
  studFee?: string | null;
  /** block timestamp (ns) of its last birth; parents rest two days after one (BREED_COOLDOWN) */
  lastBredAt?: number;
  /** what it grew up into at level 5 (see care-rules.ts) */
  form?: Form;
  /** NEAR in its savings jar (v11), as a number of NEAR */
  savingsNear?: number;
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
export function renderFor(pet: Pick<Pet, "species" | "mood" | "trait"> & { outfit?: string[]; form?: Form; looks?: Worn; palette?: string }) {
  // a shop outfit (pumpkin, frost, crown) shows over a classic one, as the NFT's own picture does
  const item = pet.mood === "content" ? outfitSlug(pet.looks ?? {}, shownItem(pet.outfit)) : null;
  const slug = item ? `fed-${item}` : pet.mood === "content" ? (pet.form ? `form-${pet.form}` : pet.trait ?? "fed") : pet.mood;
  // in the pet's birth colour (lib/palette.ts), unless a dye repaints it
  return pet.looks?.dye ? `/pets/${pet.species}-${slug}.webp` : tinted(`/pets/${pet.species}-${slug}.webp`, pet.species, pet.palette);
}

/* The cut-out (no background) pictures in public/pets/cut: every species fed, in each outfit with a
   cut-out, and with each rare trait (the trait ones cut with Higgsfield's background remover, 31 Oct). */
const CUT_OUTFITS = new Set(["beanie", "bow", "crown", "frost", "pumpkin", "rivalry-ribbon", "scarf", "specs", "streak-bandana", "streak-collar"]);
const CUT_TRAITS = new Set(["shades", "halo", "sparkle", "crown"]);

/** A pet as it stands on a stage (the duel stage): its own colour, and its outfit or else its rare trait, cut out. */
export function stageArt(p: { species: string; palette?: string | null; outfit?: string[]; looks?: Array<[string, string]>; rare_trait?: string | null }): string {
  const worn = wornMap(p.looks);
  const item = outfitSlug(worn, shownItem(p.outfit));
  const file = item && CUT_OUTFITS.has(item) ? `${p.species}-fed-${item}` : p.rare_trait && CUT_TRAITS.has(p.rare_trait) ? `${p.species}-${p.rare_trait}` : `${p.species}-fed`;
  const url = `/pets/cut/${file}.webp`;
  // a dye repaints the pet in the looks shop's own layers; on a stage it shows in its birth colour
  return worn.dye ? url : tinted(url, p.species, p.palette ?? undefined);
}

/** A pet as it sits in its room (My pets, the pet home's picture mode): cut out, in its mood, and when it is
    content, in its outfit or else its rare trait. The hungry, sad and asleep cut-outs were made 1 Nov. */
export function roomArt(pet: Pick<Pet, "species" | "mood" | "trait"> & { outfit?: string[]; form?: Form; looks?: Worn; palette?: string }): string {
  // the same order as renderFor: an outfit, else the grown-up form (level 5 on), else the rare trait
  const item = pet.mood === "content" ? outfitSlug(pet.looks ?? {}, shownItem(pet.outfit)) : null;
  const file = pet.mood !== "content" ? `${pet.species}-${pet.mood}`
    : item && CUT_OUTFITS.has(item) ? `${pet.species}-fed-${item}`
    : pet.form ? `${pet.species}-form-${pet.form}`
    : pet.trait && CUT_TRAITS.has(pet.trait) ? `${pet.species}-${pet.trait}` : `${pet.species}-fed`;
  const url = `/pets/cut/${file}.webp`;
  return pet.looks?.dye ? url : tinted(url, pet.species, pet.palette);
}

/** The clay room each kind of pet lives in (public/pets/rooms, Higgsfield, 1 Nov). */
export const roomOf = (species: string) => `/pets/rooms/${species}.webp`;

/** What a thought costs, in NEAR, and the yield a savings jar earns, a year (an estimate until
    the jar has a week of its own history; see lib/savings.ts). */
/** What a thought costs the pet, by the brain its level runs (lib/brain.ts modelFor): a bigger model
    costs more, like model tiers anywhere. Under every level's daily cap (contracts/pets policy.rs). */
export const THOUGHT_TIERS = [
  { from: 1, near: 0.0012, brain: "small" },
  { from: 5, near: 0.0018, brain: "medium" },
  { from: 10, near: 0.003, brain: "large" },
] as const;
export const thoughtNear = (level: number) => [...THOUGHT_TIERS].reverse().find((t) => level >= t.from)!.near;
/** What a paying visitor pays per message, by the pet's brain: above the pet's own thought price (and the
    2% feed fee), so a visitor's chat always leaves the pet better off (round-4 audit, 26 Oct). */
export const VISITOR_TIERS = [0.002, 0.003, 0.005] as const;
export const visitorMessageNear = (level: number) => VISITOR_TIERS[level >= 10 ? 2 : level >= 5 ? 1 : 0];
/** The cheapest thought (levels 1–4): what savings-jar estimates count against. */
export const THOUGHT_NEAR = THOUGHT_TIERS[0].near;
/** rNEAR's published APY (4.46% on 10 Nov), less Kibble's 10% of the yield */
export const SAVINGS_RATE_ESTIMATE = 0.04;
/** Thoughts a day a jar pays for at a yearly rate. */
export const thoughtsPerDay = (savingsNear: number, rate = SAVINGS_RATE_ESTIMATE) => (savingsNear * rate) / 365 / THOUGHT_NEAR;
/** A pet whose savings pay for at least one thought a day feeds itself: it wears the leaf. */
export const selfSustaining = (p: Pick<Pet, "savingsNear">, rate = SAVINGS_RATE_ESTIMATE) => thoughtsPerDay(p.savingsNear ?? 0, rate) >= 1;

export const money = (usd: number) => `$${usd.toFixed(2)}`;

/** What a level means: the brain tier it thinks with and how much it may spend per day. */
export function tierFor(level: number) {
  // the large tier runs the 35B model too until the 397B model signs inside an enclave (29 Oct)
  if (level >= 10) return { name: "Great brain", model: "Qwen3.6-35B", note: "a mid-size private model, at the top tier's price for now" };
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

/** How a pet is drawn with its shop looks: over its room, in its dye, inside its frame. A content
    pet with a room or a dye is drawn from its cut-out art; otherwise exactly as before. */
export function lookFor(pet: Pick<Pet, "species" | "mood" | "trait"> & { outfit?: string[]; form?: Form; looks?: Worn; palette?: string }) {
  const w = pet.looks ?? {};
  const content = pet.mood === "content";
  const room = content ? w.room : undefined;
  const dye = content ? w.dye : undefined;
  const outfits = outfitsOf(w, pet.outfit);
  // two or more pieces can only be drawn as stacked layers over the cut-out
  const stacked = content && Object.keys(outfits).length > 1;
  // a birth colour with an outfit on: the tinted cut-out under the outfit's own layer, so the outfit
  // keeps its colours (a dye replaces the birth colour while it is worn)
  const tint = !dye && content && !!paletteTint(pet.species, pet.palette) && Object.keys(outfits).length > 0;
  const cut = Boolean(room || dye || stacked || tint);
  const paint = (u: string) => (dye ? u : tinted(u, pet.species, pet.palette));
  const src = cut ? paint(cutoutFor(pet.species, outfitSlug(w, shownItem(pet.outfit)))) : renderFor(pet);
  return {
    src,
    /** the cut-out has no idle loop: show the still */
    still: cut,
    /** drawn as layers (the plain cut-out, then each outfit piece) when on a room, dyed or stacked */
    layers: cut ? layersFor(pet.species, content ? outfits : {}).map((u, i) => (i === 0 ? paint(u) : u)) : null,
    room: room ? SCENES[room] ?? null : null,
    frame: w.frame ?? null,
    dye: dye ? DYES[dye] ?? null : null,
    aurora: dye === "dye-aurora",
    voice: w.voice ?? null,
  };
}
