/* Where you were in the town when you went through a door, kept for this tab only. Coming back to /town (by the
   button, the nav or the browser's back) puts you there again, once. `door` says you left for a page you may
   want to come back from, as opposed to leaving the town on purpose. No three.js here, so a test can prove it. */
export type TownSpot = { x: number; z: number; heading: number; yaw: number; pitch: number; dist: number; door: boolean };

const KEY = "kibble.town.return";

export function parseSpot(raw: string | null): TownSpot | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<TownSpot> | null;
    if (!s || typeof s !== "object") return null;
    const { x, z, heading, yaw, pitch, dist } = s;
    if (![x, z, heading, yaw, pitch, dist].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    return s.door === true || s.door === false ? (s as TownSpot) : null;
  } catch { return null; }
}

export function rememberSpot(spot: TownSpot) { try { sessionStorage.setItem(KEY, JSON.stringify(spot)); } catch { /* private window: you start at the fountain */ } }

/** Read and forget: a spot is used once. */
export function takeSpot(): TownSpot | null {
  try { const s = parseSpot(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); return s; } catch { return null; }
}

export function cameThroughDoor(): boolean {
  try { return parseSpot(sessionStorage.getItem(KEY))?.door === true; } catch { return false; }
}
