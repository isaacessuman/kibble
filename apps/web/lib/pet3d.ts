/* Where each wearable goes on a 3D pet (Isaac, 27 Oct). The pet's shape comes from
   content/pet3d-fit.json (scripts/pet3d/prepare.mjs measures it off each model: top of the head,
   head width, and a profile every 2% of its height), so one rule per item fits every pet of a
   species, today's and every one adopted later. A few species need a hand-set face or neck height
   (a blob has no neck; an owl's and a frog's eyes sit high): SPECIES_FIX. */
import fit from "@content/pet3d-fit.json";

type Row = [number, number, number, number]; // y, width, front z, back z
export type Fit = { top: number; headWidth: number; headZ: number; face: { y: number; z: number }; neck: { y: number; width: number; front: number; back: number }; rows: Row[] };
type Item = { slot: "head" | "face" | "neck"; size: number; sink?: number; lift?: number; forward?: number; tilt?: number; thick?: number };

/** faceY / neckY: heights (share of the pet's height) for glasses and neckwear; faceW: the face's width
    for glasses, where the head's measured width counts ears or cheeks. */
const SPECIES_FIX: Record<string, { faceY?: number; neckY?: number; faceW?: number }> = {
  pup: { faceW: 0.6, faceY: 0.71 },
  cat: { faceW: 0.6, faceY: 0.72 },
  bot: { faceW: 0.5, faceY: 0.72 },
  blob: { faceW: 0.56, faceY: 0.57, neckY: 0.43 },
  owl: { faceW: 0.56, faceY: 0.74, neckY: 0.52 },
  frog: { faceW: 0.56, faceY: 0.85, neckY: 0.5 },
};

/** size: width as a share of the head (hats), the face (glasses) or the neck (neckwear); sink: how far
    a hat sits down over the head, as a share of its height; forward: in front of the neck (a bow);
    thick: neckwear made fuller top to bottom, so it reads as wrapped round, not a thin ring. */
export const ITEM3D: Record<string, Item> = {
  beanie: { slot: "head", size: 0.62, sink: 0.42 },
  pumpkin: { slot: "head", size: 0.62, sink: 0.36 },
  crown: { slot: "head", size: 0.42, sink: 0.12 },
  "rivalry-ribbon": { slot: "head", size: 0.3, sink: 0.05, tilt: -0.3 },
  specs: { slot: "face", size: 0.86 },
  scarf: { slot: "neck", size: 1.08, thick: 1.5 },
  frost: { slot: "neck", size: 1.08, thick: 1.25 },
  "streak-bandana": { slot: "neck", size: 0.6, forward: 0.03, tilt: 1.45 },
  "streak-collar": { slot: "neck", size: 1.06, thick: 1.3 },
  bow: { slot: "neck", size: 0.4, forward: 0.02 },
};

type Fits = { pets: Record<string, Fit>; items: Record<string, { height: number; depth: number; width: number }> };
const F = fit as unknown as Fits;
export const fitOf = (species: string): Fit | null => F.pets[species] ?? null;
export const itemMeta = (sku: string) => F.items[sku] ?? null;
export const has3d = (species: string) => !!fitOf(species);
const rowAt = (f: Fit, y: number) => f.rows.reduce((a, b) => (Math.abs(b[0] - y) < Math.abs(a[0] - y) ? b : a));

/** Position, scale (x, y, z) and rotation for an item on a pet; null if either has no 3D model. */
export function placeItem(species: string, sku: string): { pos: [number, number, number]; scale: [number, number, number]; rot: [number, number, number] } | null {
  const f = fitOf(species), it = ITEM3D[sku], meta = itemMeta(sku);
  if (!f || !it || !meta) return null;
  const fix = SPECIES_FIX[species] ?? {};
  if (it.slot === "head") {
    const s = Math.min(f.headWidth, 0.85) * it.size; // items are one unit wide, centred
    const h = meta.height * s;
    return { pos: [0, f.top - h * (it.sink ?? 0.3) + h / 2 + (it.lift ?? 0), f.headZ], scale: [s, s, s], rot: [it.tilt ?? 0, 0, 0] };
  }
  if (it.slot === "face") {
    const y = fix.faceY ?? f.face.y, row = rowAt(f, y);
    const s = (fix.faceW ?? Math.min(f.headWidth, 0.7)) * it.size;
    return { pos: [0, y, row[2] + (meta.depth * s) * 0.18], scale: [s, s, s], rot: [0, 0, 0] };
  }
  const y = fix.neckY ?? f.neck.y, row = rowAt(f, y);
  const s = row[1] * it.size;
  if (it.forward !== undefined) return { pos: [0, y, row[2] + it.forward], scale: [s, s, s], rot: [it.tilt ?? 0, 0, 0] };
  return { pos: [0, y, (row[2] + row[3]) / 2], scale: [s, s * (it.thick ?? 1), s * ((row[2] - row[3]) / Math.max(row[1], 1e-3)) * 1.1], rot: [0, 0, 0] };
}
