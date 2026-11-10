import { DOORS, FOUNTAIN, insideBox, pushOut, walkable } from "./layout";

/* The two free games on the notice board. Nothing here is on chain and no score leaves the browser. */

export const DASH_SECONDS = 45;
/** Kibble Dash: pieces scattered round the lawn and its streets, in the same places every time. */
export const DASH: Array<{ x: number; z: number }> = Array.from({ length: 24 }, (_, i) => {
  const a = i * 2.39996, r = 8 + Math.sqrt(i / 24) * 26, p = pushOut(FOUNTAIN.x + Math.cos(a) * r * 1.5, FOUNTAIN.z + Math.sin(a) * r * 0.7, 1.4);
  return p;
}).filter((p) => walkable(p.x, p.z) && !insideBox(p.x, p.z));

const at = (id: string) => { const d = DOORS.find((x) => x.place.id === id)!; return { x: d.x, z: d.z, name: d.place.name }; };
/** Harbour Lap: round the town by its front doors and back to the fountain, against your own best time. */
export const LAP = [at("arena"), at("trophy"), at("library"), at("townhall"), at("nursery"), at("shop"), at("market"), { x: FOUNTAIN.x, z: FOUNTAIN.z + 7, name: "the fountain" }];
export const LAP_RADIUS = 6;

const bestKey = (kind: "dash" | "lap", petId: string) => `kibble.isles.best.${kind}.${petId}`;
export function bestOf(kind: "dash" | "lap", petId: string): number | null { try { const v = Number(localStorage.getItem(bestKey(kind, petId))); return v > 0 ? v : null; } catch { return null; } }
/** Saves a result if it beats the old one (more kibble, or a shorter lap) and says whether it did. */
export function saveBest(kind: "dash" | "lap", petId: string, v: number) {
  const old = bestOf(kind, petId), better = old === null || (kind === "dash" ? v > old : v < old);
  if (better) try { localStorage.setItem(bestKey(kind, petId), String(v)); } catch { /* private window */ }
  return better;
}
