import { describe, expect, it } from "vitest";
import { DOCKS } from "./ferry";
import { TOWN_Y, heightAt, islandName, pushOut, walkable } from "./layout";
import { routeFrom, routeTo } from "./route";
import { CAY, LAP, PADDOCK, ROAD_HW, STAND, TRACK, VERGE, besideTrack, placeOn, trackAt, trackDist } from "./track";

describe("the race track on Kartwheel Cay", () => {
  it("is one closed lap of about 415 metres, a step every metre", () => {
    expect(LAP).toBeGreaterThan(380); expect(LAP).toBeLessThan(460); expect(TRACK.length).toBe(Math.round(LAP));
    const a = TRACK[TRACK.length - 1], b = TRACK[0]; expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1.2);
  });
  it("stands on flat dry ground, sand and all, with room to spare before the water", () => {
    for (let i = 0; i < TRACK.length; i += 3) for (const off of [-(ROAD_HW + VERGE + 6), -(ROAD_HW + VERGE), 0, ROAD_HW + VERGE, ROAD_HW + VERGE + 6]) {
      // level out to the edge of the sand, and still firm ground (the very top of the beach) six metres past it
      const p = besideTrack(TRACK[i].d, off); expect(heightAt(p.x, p.z), `step ${i}, ${off} m off`).toBeGreaterThan(Math.abs(off) > ROAD_HW + VERGE ? TOWN_Y - 0.12 : TOWN_Y - 0.01); expect(islandName(p.x, p.z)).toBe("Kartwheel Cay");
    }
  });
  it("never runs close beside another stretch of itself, and has no bend too tight for a kart", () => {
    let near = Infinity; const n = TRACK.length;
    for (let i = 0; i < n; i += 2) for (let j = i + 45; j < n; j += 2) { if (n - j + i < 45) continue; near = Math.min(near, Math.hypot(TRACK[i].x - TRACK[j].x, TRACK[i].z - TRACK[j].z)); }
    expect(near).toBeGreaterThan(2 * (ROAD_HW + VERGE) + 3);
    expect(Math.max(...TRACK.map((s) => Math.abs(s.turn)))).toBeLessThan(1 / 9.5);
  });
  it("knows where on the lap any spot is", () => {
    for (const d of [0, 37.5, 120, 222.2, 300, LAP - 4]) for (const off of [-5, 0, 3.3]) { const p = besideTrack(d, off), q = placeOn(p.x, p.z)!; expect(Math.abs(q.off - off)).toBeLessThan(0.35); expect(Math.min(Math.abs(q.d - d), LAP - Math.abs(q.d - d))).toBeLessThan(0.8); }
    expect(placeOn(0, 0)).toBeNull(); expect(trackDist(0, 0)).toBeGreaterThan(1e6);
    const s = trackAt(LAP + 10), t = trackAt(10); expect(Math.hypot(s.x - t.x, s.z - t.z)).toBeLessThan(1e-6);
  });
  it("has its paddock on open ground inside the circuit, a walk from the island's own ferry pier", () => {
    expect(walkable(PADDOCK.x, PADDOCK.z)).toBe(true); expect(trackDist(PADDOCK.x, PADDOCK.z)).toBeGreaterThan(ROAD_HW + VERGE + 4);
    // (a pet can stand on it: the only thing near is its own flag pole, a step away)
    const q = pushOut(PADDOCK.x, PADDOCK.z); expect(Math.hypot(q.x - PADDOCK.x, q.z - PADDOCK.z)).toBeLessThan(0.01);
    expect(Math.hypot((PADDOCK.x - CAY.cx) / CAY.rx, (PADDOCK.z - CAY.cz) / CAY.rz)).toBeLessThan(0.6);
    // the grandstand (its front row to its back wall, end to end) stands clear of the road, its sand and its tyre walls
    for (const dx of [-STAND.len / 2 - 0.5, 0, STAND.len / 2 + 0.5]) for (const dz of [-0.8, 4, 8.6]) expect(trackDist(STAND.x + dx, STAND.z + dz), `${dx}, ${dz}`).toBeGreaterThan(ROAD_HW + VERGE + 1.8);
    expect(Math.hypot(PADDOCK.x - STAND.x, PADDOCK.z - (STAND.z + 8.6))).toBeGreaterThan(8);
    const dock = DOCKS.find((d) => d.name === "Kartwheel Cay"); expect(dock).toBeDefined();
    expect(routeFrom(routeTo(PADDOCK.x, PADDOCK.z), dock!.stand.x, dock!.stand.z).joined).toBe(true);
  });
});
