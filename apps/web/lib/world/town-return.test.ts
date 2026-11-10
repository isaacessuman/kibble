import { describe, expect, it } from "vitest";
import { parseSpot } from "./town-return";

const good = { x: 12.5, z: -40, heading: 3.1, yaw: 0.4, pitch: 0.34, dist: 10.5, door: true };

describe("parseSpot", () => {
  it("reads a saved spot", () => { expect(parseSpot(JSON.stringify(good))).toEqual(good); });
  it("refuses anything it cannot place you with", () => {
    for (const bad of [null, "", "not json", "null", "[]", JSON.stringify({ ...good, x: "12" }), JSON.stringify({ ...good, yaw: null }), JSON.stringify({ x: 1, z: 2 }), JSON.stringify({ ...good, door: "yes" })]) expect(parseSpot(bad)).toBeNull();
  });
});
