/* Each 3D pet's measured shape (Isaac, 27 Oct): content/pet3d-fit.json, written by
   scripts/pet3d/prepare.mjs off each model (top of the head, head width, and a profile every 2% of its
   height). lib/pet3d-items.ts fits the wearables to it. */
import fit from "@content/pet3d-fit.json";

type Row = [number, number, number, number]; // y, width, front z, back z
export type Fit = { top: number; headWidth: number; headZ: number; face: { y: number; z: number }; neck: { y: number; width: number; front: number; back: number }; rows: Row[] };

type Fits = { pets: Record<string, Fit> };
const F = fit as unknown as Fits;
export const fitOf = (species: string): Fit | null => F.pets[species] ?? null;
export const has3d = (species: string) => !!fitOf(species);

/** The shop's dyes (lib/looks.ts DYES) on a 3D pet: hue turn (degrees), saturation, brightness. */
export const DYE3D: Record<string, [number, number, number]> = {
  "dye-rose": [-28, 1.25, 1], "dye-mint": [115, 1.05, 1], "dye-sky": [185, 1.1, 1], "dye-lilac": [245, 1.05, 1], "dye-ink": [0, 0.35, 0.78],
};
