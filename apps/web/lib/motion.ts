/* The living sprites: short video loops made from the pet renders (Higgsfield, MiniMax H3 Max,
   the render as both the first and the last frame so the loop has no seam), encoded at 640px,
   silent, about 90 KB each, in public/pets/live. A render with a clip plays it; anything else
   (trait and outfit renders) keeps the still image and its CSS idle. */

const SPECIES = ["pup", "cat", "frog", "owl", "bot", "blob"] as const;
const MOODS = ["fed", "hungry", "sad", "asleep"] as const;

/** Every render that has an idle loop, as "<species>-<mood>". */
export const IDLE_CLIPS: ReadonlySet<string> = new Set(SPECIES.flatMap((s) => MOODS.map((m) => `${s}-${m}`)));

/** One-shot reactions, as "<species>-<kind>": eating (from hungry into fed) and cheering (fed to fed). */
export type Reaction = "eat" | "cheer";
export const REACTION_CLIPS: ReadonlySet<string> = new Set(SPECIES.flatMap((s) => (["eat", "cheer"] as const).map((k) => `${s}-${k}`)));

/** The idle loop for a render path like /pets/pup-fed.webp, or null when it has none. */
export function idleClipFor(src: string): string | null {
  const m = src.match(/\/pets\/([a-z]+-(?:fed|hungry|sad|asleep))\.webp$/);
  return m && IDLE_CLIPS.has(m[1]) ? `/pets/live/${m[1]}.mp4` : null;
}

export function reactionClipFor(species: string, kind: Reaction): string | null {
  const slug = `${species}-${kind}`;
  return REACTION_CLIPS.has(slug) ? `/pets/live/${slug}.mp4` : null;
}

/** Town places with an ambient loop (steam, flags, smoke, canopies), as their image names. */
export const PLACE_CLIPS: ReadonlySet<string> = new Set(["diner", "arena", "workshop", "market", "shelter"]);

/** The ambient loop for a place image like /town/places/diner.jpg, or null when it has none. */
export function placeClipFor(src: string): string | null {
  const m = src.match(/\/town\/places\/([a-z]+)\.jpg$/);
  return m && PLACE_CLIPS.has(m[1]) ? `/town/live/${m[1]}.mp4` : null;
}
