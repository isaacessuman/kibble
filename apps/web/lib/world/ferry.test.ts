import { describe, expect, it } from "vitest";
import { DOCKS, destinations, route, sailable, smooth } from "./ferry";
import { heightAt, walkable } from "./layout";

describe("the ferry", () => {
  it("stands each dock on its pier and berths each boat in open water", () => {
    for (const d of DOCKS) {
      expect(walkable(d.stand.x, d.stand.z), d.name).toBe(true);
      expect(heightAt(d.berth.x, d.berth.z), d.name).toBeLessThan(0.05);
      expect(sailable(d.out.x, d.out.z) || destinations(d).length > 0, d.name).toBe(true);
    }
  });
  it("can sail from every dock to most of the others", () => {
    for (const d of DOCKS) expect(destinations(d).length, `${d.name}: ${destinations(d).map((x) => x.name).join(", ")}`).toBeGreaterThanOrEqual(3);
  });
  it("keeps every route at sea, off the land and out from under the bridges", () => {
    for (const a of DOCKS) for (const b of destinations(a)) {
      const r = route(a, b); expect(r, `${a.name} to ${b.name}`).not.toBeNull();
      const s = smooth(r!, 1.5);
      // the first and last few units are the boat leaving and reaching its berth beside the pier
      for (let i = 0; i < s.pts.length; i++) { if (s.len[i] < 16 || s.total - s.len[i] < 16) continue; const p = s.pts[i]; expect(heightAt(p.x, p.z), `${a.name} to ${b.name} at ${p.x.toFixed(0)},${p.z.toFixed(0)}`).toBeLessThan(0.05); }
      expect(s.total).toBeLessThan(1400);
    }
  }, 60_000); // all 90 routes: a few seconds alone, longer beside a running dev server
});
