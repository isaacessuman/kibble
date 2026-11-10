import { describe, expect, it } from "vitest";
import { BOXES, DOORS, LANDMARKS, NOTICE, PATHS, SPAWN, TREES, VISITOR_SPOTS, heightAt, islandName, pathMask, pushOut, walkable } from "./layout";

/* Flood fill from the spawn on a 1-unit grid, walking only where a pet really can. */
function reach() {
  const X0 = -240, Z0 = -200, NX = 480, NZ = 360;
  const seen = new Uint8Array(NX * NZ);
  const free = (x: number, z: number) => {
    if (!walkable(x, z)) return false;
    const p = pushOut(x, z);
    return Math.hypot(p.x - x, p.z - z) < 0.01;
  };
  const q: number[] = [];
  const start = (Math.round(SPAWN.x) - X0) + (Math.round(SPAWN.z) - Z0) * NX;
  seen[start] = 1; q.push(start);
  for (let h = 0; h < q.length; h++) {
    const c = q[h], cx = c % NX, cz = (c - cx) / NX;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= NX || nz >= NZ) continue;
      const k = nx + nz * NX;
      if (seen[k] || !free(nx + X0, nz + Z0)) continue;
      seen[k] = 1; q.push(k);
    }
  }
  return (x: number, z: number, r = 3) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const gx = Math.round(x) + dx - X0, gz = Math.round(z) + dz - Z0;
      if (gx >= 0 && gz >= 0 && gx < NX && gz < NZ && seen[gx + gz * NX]) return true;
    }
    return false;
  };
}

describe("the world's map", () => {
  const can = reach();
  it("puts the spawn on open land", () => { expect(walkable(SPAWN.x, SPAWN.z)).toBe(true); });
  it("stands every door on land", () => { for (const d of DOORS) expect(walkable(d.x, d.z), d.place.id).toBe(true); });
  it("lets a pet walk from the lawn to every door", () => { for (const d of DOORS) expect(can(d.x, d.z), d.place.id).toBe(true); });
  it("lets a pet walk to every landmark on the other islands", () => { for (const l of LANDMARKS) expect(can(l.x, l.z, Math.ceil(l.r) + 3), l.id).toBe(true); });
  it("gives the site's other pages a door each on Kibble Quay", () => {
    for (const id of ["predict", "trade", "earn", "lottery", "hire", "stats", "prove", "judges", "my", "adopt"]) {
      const d = DOORS.find((x) => x.place.id === id)!;
      expect(d, id).toBeTruthy(); expect(islandName(d.x, d.z), id).toBe("Kibble Quay");
    }
    expect(new Set(BOXES.map((b) => b.place)).size).toBe(BOXES.length);
  });
  it("can reach the notice board and every visitor's spot", () => {
    expect(can(NOTICE.x, NOTICE.z)).toBe(true);
    for (const v of VISITOR_SPOTS) { expect(walkable(v.x, v.z)).toBe(true); expect(BOXES.some((b) => v.x > b.x0 - 1 && v.x < b.x1 + 1 && v.z > b.z0 - 1 && v.z < b.z1 + 1), `${v.x},${v.z}`).toBe(false); }
  });
  it("keeps trees off the paths and out of the buildings", () => {
    for (const t of TREES) {
      expect(pathMask(t.x, t.z)).toBeLessThan(0.03);
      expect(BOXES.some((b) => t.x > b.x0 && t.x < b.x1 && t.z > b.z0 && t.z < b.z1)).toBe(false);
    }
  });
  it("has paths with land under them", () => {
    for (const p of PATHS) for (const k of [0, 0.5, 1]) expect(heightAt(p.a.x + (p.b.x - p.a.x) * k, p.a.z + (p.b.z - p.a.z) * k)).toBeGreaterThan(0.1);
  });
  it("is the same world on every load", () => { expect(TREES.length).toBeGreaterThan(200); expect(heightAt(12.5, -40.25)).toBe(heightAt(12.5, -40.25)); });
});
