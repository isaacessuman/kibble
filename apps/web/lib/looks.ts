/* The looks shop: cosmetics only. Shared by the shop page, the pet pages and the server routes.
   The contract holds the catalogue, what each pet owns and what it wears (contracts/pets/src/looks.rs);
   this file holds what the app needs to draw them: names, blurbs, art, colours and voices.
   Nothing here touches a level, a model, a riddle or a market. */

export type LookKind = "outfit" | "room" | "frame" | "voice" | "dye" | "portrait" | "pass" | "reward" | "rename" | "earned";
export type Slot = "head" | "neck" | "face" | "room" | "frame" | "voice" | "dye";
export type LookDef = {
  sku: string; kind: LookKind; slot?: Slot; price: string; name: string; blurb: string;
  /** on sale until (ms); a season's limited looks */
  until?: number; champions?: boolean; rewardOf?: string; finish: "holo" | "matte" | "gold";
  /** a pass reward: unlocked after this many Sundays played */
  sundays?: number;
  /** an earned look: what earns it (granted by the brain, never sold) */
  earnedBy?: string;
};

export const SEASON_END = Date.UTC(2026, 10, 22, 10);
export const PASS = "pass-s1";

export const LOOKS: LookDef[] = [
  { sku: "pumpkin", kind: "outfit", slot: "head", price: "0.1", name: "Pumpkin beanie", blurb: "A knitted pumpkin with a curly stem. Season 1 only.", until: SEASON_END, finish: "holo" },
  { sku: "frost", kind: "outfit", slot: "neck", price: "0.1", name: "Frost scarf", blurb: "Snowflake knit for the cold Sundays. Season 1 only.", until: SEASON_END, finish: "holo" },
  { sku: "crown", kind: "outfit", slot: "head", price: "0.15", name: "Champion's crown", blurb: "Only for pets that have won a Sunday tournament.", champions: true, finish: "gold" },
  { sku: "room-lawn", kind: "room", slot: "room", price: "0.06", name: "The lawn", blurb: "Picnic green behind your pet.", finish: "matte" },
  { sku: "room-diner", kind: "room", slot: "room", price: "0.06", name: "The diner", blurb: "A booth by the window.", finish: "matte" },
  { sku: "room-workshop", kind: "room", slot: "room", price: "0.06", name: "The workshop", blurb: "Benches, tools and sawdust.", finish: "matte" },
  { sku: "room-market", kind: "room", slot: "room", price: "0.06", name: "Market day", blurb: "Stalls and bunting.", finish: "matte" },
  { sku: "room-arena", kind: "room", slot: "room", price: "0.06", name: "Arena lights", blurb: "Where the duels are fought.", finish: "matte" },
  { sku: "dye-rose", kind: "dye", slot: "dye", price: "0.1", name: "Rose dye", blurb: "A warm pink wash over the whole look.", finish: "matte" },
  { sku: "dye-mint", kind: "dye", slot: "dye", price: "0.1", name: "Mint dye", blurb: "Cool and fresh.", finish: "matte" },
  { sku: "dye-sky", kind: "dye", slot: "dye", price: "0.1", name: "Sky dye", blurb: "Clear-day blue.", finish: "matte" },
  { sku: "dye-lilac", kind: "dye", slot: "dye", price: "0.1", name: "Lilac dye", blurb: "Soft violet.", finish: "matte" },
  { sku: "dye-ink", kind: "dye", slot: "dye", price: "0.1", name: "Ink dye", blurb: "Moody and low-key.", finish: "matte" },
  { sku: "frame-gold", kind: "frame", slot: "frame", price: "0.06", name: "Gold foil frame", blurb: "Around the card and the passport.", finish: "gold" },
  { sku: "frame-holo", kind: "frame", slot: "frame", price: "0.1", name: "Holo frame", blurb: "Catches the light as it moves.", finish: "holo" },
  { sku: "voice-storyteller", kind: "voice", slot: "voice", price: "0.08", name: "Storyteller voice", blurb: "Slow and deep, for the diary read aloud.", finish: "matte" },
  { sku: "voice-sprite", kind: "voice", slot: "voice", price: "0.08", name: "Sprite voice", blurb: "Quick and bright.", finish: "matte" },
  { sku: "voice-tincan", kind: "voice", slot: "voice", price: "0.08", name: "Tin can voice", blurb: "Low and flat, for bots and grumps.", finish: "matte" },
  { sku: "portrait-lawn", kind: "portrait", price: "0.15", name: "Portrait on the lawn", blurb: "A full-art card of your pet in the scene.", finish: "holo" },
  { sku: "portrait-diner", kind: "portrait", price: "0.15", name: "Portrait at the diner", blurb: "A full-art card of your pet in the scene.", finish: "holo" },
  { sku: "portrait-arena", kind: "portrait", price: "0.15", name: "Portrait under the arena lights", blurb: "A full-art card of your pet in the scene.", finish: "holo" },
  { sku: "portrait-market", kind: "portrait", price: "0.15", name: "Portrait on market day", blurb: "A full-art card of your pet in the scene.", finish: "holo" },
  { sku: PASS, kind: "pass", price: "0.5", name: "Season 1 pass", blurb: "A new look unlocked for every Sunday your pet plays. Looks only.", until: SEASON_END, finish: "holo" },
  { sku: "room-frost", kind: "reward", slot: "room", price: "0", name: "Frost room", blurb: "Season 1 pass · after 1 Sunday played.", rewardOf: PASS, sundays: 1, finish: "holo" },
  { sku: "frame-night", kind: "reward", slot: "frame", price: "0", name: "Season 1 night frame", blurb: "Season 1 pass · after 2 Sundays played.", rewardOf: PASS, sundays: 2, finish: "holo" },
  { sku: "dye-aurora", kind: "reward", slot: "dye", price: "0", name: "Aurora dye", blurb: "Season 1 pass · after 3 Sundays played. It shifts.", rewardOf: PASS, sundays: 3, finish: "holo" },
  { sku: "portrait-s1", kind: "reward", price: "0", name: "Season 1 portrait", blurb: "Season 1 pass · after 4 Sundays played.", rewardOf: PASS, sundays: 4, finish: "holo" },
  // earned looks: granted by the brain when the pet earns them, never sold
  { sku: "streak-bandana", kind: "earned", slot: "neck", price: "0", name: "Streak bandana", blurb: "Earned with a 7-day care streak. Never sold.", earnedBy: "7-day streak", finish: "matte" },
  { sku: "streak-collar", kind: "earned", slot: "neck", price: "0", name: "Streak collar", blurb: "Earned with a 30-day care streak. Never sold.", earnedBy: "30-day streak", finish: "gold" },
  { sku: "rivalry-ribbon", kind: "earned", slot: "head", price: "0", name: "Rivalry ribbon", blurb: "Earned by winning a weekly rivalry. Never sold.", earnedBy: "a weekly rivalry win", finish: "holo" },
  { sku: "lamplighter", kind: "earned", slot: "frame", price: "0", name: "Lamplighter frame", blurb: "Earned by relighting every lamp in Kibble Isles. Never sold.", earnedBy: "finishing the Kibble Isles story", finish: "gold" },
  { sku: "circle-pin", kind: "earned", slot: "frame", price: "0", name: "Circle pin frame", blurb: "Earned when three friends in a pet's care circle feed it in the same week. Never sold.", earnedBy: "a care circle week", finish: "matte" },
  { sku: "rename", kind: "rename", price: "0.05", name: "New name", blurb: "Shown everywhere. Riddles are answered the same whatever the name.", finish: "matte" },
];

/** Pass rewards and earned looks are granted, never bought. */
export const notSold = (l: Pick<LookDef, "kind"> | null | undefined) => l?.kind === "reward" || l?.kind === "earned";
export const lookBySku = (sku: string | null | undefined) => LOOKS.find((l) => l.sku === sku) ?? null;
export const SPONSOR_MIN_NEAR = 1;

/** The scene behind a room or portrait. */
export const SCENES: Record<string, string> = {
  "room-lawn": "/shop/scenes/lawn.webp", "room-diner": "/shop/scenes/diner.webp", "room-workshop": "/shop/scenes/workshop.webp",
  "room-market": "/shop/scenes/market.webp", "room-arena": "/shop/scenes/arena.webp", "room-frost": "/shop/scenes/frost.webp",
  "portrait-lawn": "/shop/scenes/lawn.webp", "portrait-diner": "/shop/scenes/diner.webp", "portrait-arena": "/shop/scenes/arena.webp",
  "portrait-market": "/shop/scenes/market.webp", "portrait-s1": "/shop/scenes/frost.webp",
};
/** The product shot for an outfit (classic wardrobe items included). */
export const ITEM_ART: Record<string, string> = {
  beanie: "/shop/items/beanie.webp", scarf: "/shop/items/scarf.webp", bow: "/shop/items/bow.webp", specs: "/shop/items/specs.webp",
  pumpkin: "/shop/items/pumpkin.webp", frost: "/shop/items/frost.webp", crown: "/shop/items/crown.webp",
  "streak-bandana": "/shop/items/streak-bandana.webp", "streak-collar": "/shop/items/streak-collar.webp",
  "rivalry-ribbon": "/shop/items/rivalry-ribbon.webp",
};
/** A dye is a CSS filter over the pet's cut-out (the aurora one is animated in CSS). */
export const DYES: Record<string, string> = {
  "dye-rose": "hue-rotate(-28deg) saturate(1.25)", "dye-mint": "hue-rotate(115deg) saturate(1.05)", "dye-sky": "hue-rotate(185deg) saturate(1.1)",
  "dye-lilac": "hue-rotate(245deg) saturate(1.05)", "dye-ink": "saturate(.35) brightness(.78) contrast(1.15)", "dye-aurora": "hue-rotate(0deg)",
};
export const DYE_SWATCH: Record<string, string> = { "dye-rose": "#ef7fa5", "dye-mint": "#6fcfa5", "dye-sky": "#7ab8ea", "dye-lilac": "#a993ee", "dye-ink": "#3c3552", "dye-aurora": "linear-gradient(120deg,#ffb3e6,#9fe8ff,#fff3a8)" };
/** Browser speech settings for a voice (the diary read aloud). */
export const VOICES: Record<string, { pitch: number; rate: number; label: string }> = {
  "": { pitch: 1, rate: 1, label: "Warm (free)" },
  "voice-storyteller": { pitch: 0.7, rate: 0.82, label: "Storyteller" },
  "voice-sprite": { pitch: 1.7, rate: 1.15, label: "Sprite" },
  "voice-tincan": { pitch: 0.3, rate: 0.95, label: "Tin can" },
};

/** Worn looks by slot, from the contract's (slot, sku) list. */
export type Worn = Partial<Record<Slot, string>>;
export const wornMap = (list: Array<[string, string]> | undefined): Worn => Object.fromEntries((list ?? []).map(([s, l]) => [s, l]));

/** The render slug for a content pet: a shop outfit first (head, face, neck), else the classic one. */
export function outfitSlug(worn: Worn, classic: string | null): string | null {
  return worn.head ?? worn.face ?? worn.neck ?? classic;
}
/** The cut-out (transparent) art for a content pet's look, used over rooms and dyes. */
export const cutoutFor = (species: string, outfit: string | null) => `/pets/cut/${species}-fed${outfit ? `-${outfit}` : ""}.webp`;

/** "0.04" NEAR → yoctoNEAR, exactly. */
export function yoctoOf(near: string): string {
  const [w, f = ""] = near.split(".");
  return (BigInt(w || "0") * 10n ** 24n + BigInt((f + "0".repeat(24)).slice(0, 24))).toString();
}
/** What the contract's set_look takes for a look. */
export function onChainLook(l: LookDef) {
  return {
    kind: l.kind, slot: l.slot ?? null, price: yoctoOf(l.price), until: l.until ? String(BigInt(l.until) * 1_000_000n) : null,
    champions_only: Boolean(l.champions), reward_of: l.rewardOf ?? null, name: l.name,
  };
}

/* Outfits stack: each piece is a layer cut from the art (public/pets/layer), drawn over the pet's
   plain cut-out, one per slot. The neck goes first, then the head and the face (the frog's eyes sit
   on top of its head, so its hat goes over its glasses). */
export type OutfitSlot = "head" | "neck" | "face";
export type Outfits = Partial<Record<OutfitSlot, string>>;
export const OUTFIT_SLOT: Record<string, OutfitSlot> = { beanie: "head", pumpkin: "head", crown: "head", scarf: "neck", frost: "neck", bow: "neck", specs: "face" };
const LAYER_ORDER: Record<string, OutfitSlot[]> = { frog: ["neck", "face", "head"] };
/** What a pet wears in each outfit slot: a shop look over a classic item in the same slot. */
export function outfitsOf(worn: Worn, classic: string[] | undefined): Outfits {
  const out: Outfits = {};
  for (const c of classic ?? []) if (OUTFIT_SLOT[c]) out[OUTFIT_SLOT[c]] = c;
  for (const s of ["head", "neck", "face"] as OutfitSlot[]) if (worn[s]) out[s] = worn[s];
  return out;
}
/** The pet's plain cut-out and its outfit layers, in drawing order. */
export function layersFor(species: string, outfits: Outfits): string[] {
  const order = LAYER_ORDER[species] ?? ["neck", "head", "face"];
  return [`/pets/cut/${species}-fed.webp`, ...order.map((s) => outfits[s]).filter((x): x is string => !!x).map((sku) => `/pets/layer/${species}-${sku}.webp`)];
}
