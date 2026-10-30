/* A pet's birth colour (Isaac, 27 Oct). Every pet is born with a palette on chain (contracts/pets:
   butterscotch, mint, lilac, coral, sky, or the rare ink) and passes it to its young, but the art has
   one colour per species. So the art is recoloured: from the species' own colour (measured off its
   art) to the pet's palette, by a hue turn; ink darkens and mutes it. A pet born in its species' own
   colour is drawn as it is. The same turn tints the 3D model and the AR files. A dye from the shop
   replaces the birth colour while it is worn. */

/** Off (Isaac, 27 Oct): every pet shows its species' own colour again. The machinery stays, so
    birth colours can come back (or become an owner's choice) by flipping this. */
export const BIRTH_COLOURS = false;

export const PALETTES = ["butterscotch", "mint", "lilac", "coral", "sky", "ink"] as const;
/** Each species' colour in its own art. */
export const NATIVE: Record<string, string> = { pup: "coral", cat: "butterscotch", bot: "sky", blob: "butterscotch", owl: "lilac", frog: "mint" };
// the main hue of each species' body in its art, and of each palette, in degrees
export const BASE_HUE: Record<string, number> = { pup: 12, cat: 32, bot: 192, blob: 32, owl: 334, frog: 125 };
/** The same, measured off each 3D model's texture (public/pets/3d). */
export const BASE_HUE_3D: Record<string, number> = { pup: 12, cat: 32, bot: 192, blob: 32, owl: 314, frog: 133 };
type Kind = "art" | "model";
const baseOf = (species: string, kind: Kind) => (kind === "model" ? BASE_HUE_3D : BASE_HUE)[species];
const TARGET: Record<string, number> = { coral: 10, butterscotch: 32, mint: 128, sky: 195, lilac: 262 };

export type Tint = { hue: number; sat: number; bri: number };
/** The turn from a species' own colour to a palette; null when there is nothing to change. */
export function paletteTint(species: string, palette?: string | null, kind: Kind = "art"): Tint | null {
  const p = palette?.toLowerCase();
  // own keys only: "constructor" or "__proto__" from a query string must not read as a palette or species
  if (!BIRTH_COLOURS || !p || !Object.hasOwn(BASE_HUE, species) || NATIVE[species] === p) return null;
  if (p === "ink") return { hue: 0, sat: 0.35, bri: 0.78 };
  if (!Object.hasOwn(TARGET, p)) return null;
  let hue = TARGET[p] - baseOf(species, kind);
  if (hue > 180) hue -= 360;
  if (hue < -180) hue += 360;
  // the pastel species (bot, owl, frog) get a little more colour, so the turn shows
  const pastel = species === "bot" || species === "owl" || species === "frog";
  return { hue, sat: (pastel ? 1.35 : 1) * (p === "butterscotch" || p === "coral" ? 1.05 : 1), bri: 1 };
}

/** A pet picture (/pets/…webp) in the pet's birth colour, from the tinting route (app/pets/tint). */
export function tinted(url: string, species: string, palette?: string | null): string {
  if (!paletteTint(species, palette) || !url.startsWith("/pets/") || url.startsWith("/pets/tint/")) return url;
  return `/pets/tint/${palette!.toLowerCase()}/${url.slice("/pets/".length)}`;
}

/** How much of a turn a pixel takes: only the species' own body colour (near its hue, coloured enough
    to be more than the cream background), not its belly, cheeks, eyes or the background. */
export function bodyWeight(species: string, r: number, g: number, b: number, kind: Kind = "art"): number {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  const sat = d / mx;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const base = baseOf(species, kind) ?? 0, dist = Math.min(Math.abs(h - base), 360 - Math.abs(h - base));
  const near = 1 - Math.min(1, Math.max(0, (dist - 30) / 30));
  const warm = base < 60; // warm bodies sit close to the cream background: ask for more colour
  const lo = warm ? 0.14 : 0.03, span = warm ? 0.18 : 0.1;
  return near * Math.min(1, Math.max(0, (sat - lo) / span));
}
