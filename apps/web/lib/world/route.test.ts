import { describe, expect, it } from "vitest";
import { DOORS, KART_SPOTS, LANDMARKS, SPAWN, heightAt, insideBox, pathMask, walkable } from "./layout";
import { DOCKS } from "./ferry";
import { alongRoute, routeFrom, routeSpots, routeTo } from "./route";
import { STEPS } from "./campaign";

const straight = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe("the way along the paths", () => {
  it("is a web of a sensible size", () => { expect(routeSpots()).toBeGreaterThan(300); expect(routeSpots()).toBeLessThan(4000); });

  it("reaches every place the story sends a pet, every door and every landmark, from the lawn", () => {
    const goals = [...STEPS.filter((s) => s.at).map((s) => ({ name: s.id, ...s.at! })), ...DOORS.map((d) => ({ name: d.place.id, x: d.x, z: d.z })), ...LANDMARKS.map((l) => ({ name: l.id, x: l.x, z: l.z }))];
    for (const g of goals) {
      const r = routeFrom(routeTo(g.x, g.z), SPAWN.x, SPAWN.z);
      expect(r.joined, g.name).toBe(true);
      expect(r.total, g.name).toBeGreaterThan(straight(SPAWN, g) * 0.97);
      expect(r.total, g.name).toBeLessThan(straight(SPAWN, g) * 3.5 + 40);
    }
  });

  it("never points across the water", () => {
    for (const l of LANDMARKS) {
      const r = routeFrom(routeTo(l.x, l.z), SPAWN.x, SPAWN.z);
      // the last few metres up to a landmark can stand off the path's end; everything before that is ground or bridge
      for (let d = 0; d < r.total - 12; d += 2) { const p = alongRoute(r.pts, d); expect(walkable(p.x, p.z), `${l.id} at ${Math.round(d)} m`).toBe(true); }
    }
  });

  it("finds the way to every ferry pier", () => {
    // (all but Kartwheel Cay's: the track's island has no bridge, so the way there says "take a ferry")
    for (const d of DOCKS) expect(routeFrom(routeTo(d.stand.x, d.stand.z), SPAWN.x, SPAWN.z).joined, d.name).toBe(d.name !== "Kartwheel Cay");
  });

  it("gives the same answer from the far end back", () => {
    const l = LANDMARKS[0], out = routeFrom(routeTo(l.x, l.z), SPAWN.x, SPAWN.z).total, back = routeFrom(routeTo(SPAWN.x, SPAWN.z), l.x, l.z).total;
    expect(Math.abs(out - back)).toBeLessThan(25);
  });
});

describe("where the go-karts wait", () => {
  it("has a kart by the lawn and one for every island the story visits", () => {
    expect(KART_SPOTS.length).toBeGreaterThanOrEqual(12);
    expect(KART_SPOTS.filter((k) => straight(k, SPAWN) < 30).length).toBeGreaterThanOrEqual(2);
    for (const s of STEPS) if (s.at) expect(Math.min(...KART_SPOTS.map((k) => straight(k, s.at!))), s.id).toBeLessThan(90);
  });
  it("parks each on firm ground beside a path, clear of walls and of each other", () => {
    for (const k of KART_SPOTS) {
      expect(walkable(k.x, k.z)).toBe(true); expect(heightAt(k.x, k.z)).toBeGreaterThan(1); expect(insideBox(k.x, k.z)).toBe(false);
      expect(pathMask(k.x, k.z)).toBeLessThan(0.3);
      for (const o of KART_SPOTS) if (o !== k) expect(straight(o, k)).toBeGreaterThan(11.9);
    }
  });
});
