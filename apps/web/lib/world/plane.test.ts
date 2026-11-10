import { describe, expect, it } from "vitest";
import { CEILING, HANGARS, floorAt, parked, setAuto, step, takeOff, visit, type Flight, type Hangar } from "./plane";
import { WORLD_BOUNDS as B, heightAt } from "./layout";

const DT = 1 / 30;
/** Flies one trip on autopilot; returns how long it took, or null if it never landed. */
function fly(from: number, to: number, check: (f: Flight) => void, guest = false) {
  const a: Hangar = guest ? visit(HANGARS[from]) : HANGARS[from], b: Hangar = guest ? visit(HANGARS[to]) : HANGARS[to];
  const f = parked(a); takeOff(f, a, b);
  for (let t = 0; t < 180; t += DT) {
    if (step(f, null, DT)) return { t, f };
    check(f);
  }
  return null;
}

describe("the seaplane", () => {
  it("waits at most of the piers", () => {
    expect(HANGARS.length).toBeGreaterThanOrEqual(6);
    for (const h of HANGARS) { expect(heightAt(h.spot.x, h.spot.z), h.dock.name).toBeLessThan(0); expect(Math.hypot(h.guest.x - h.spot.x, h.guest.z - h.spot.z)).toBeGreaterThan(10); }
  });

  it("flies itself from every pier to every other, lands on the water, and never hits a hill or a roof", () => {
    const slow: string[] = [];
    for (const guest of [false, true]) for (let a = 0; a < HANGARS.length; a++) for (let b = 0; b < HANGARS.length; b++) {
      if (a === b) continue;
      const name = `${HANGARS[a].dock.name} to ${HANGARS[b].dock.name}${guest ? " (guest places)" : ""}`;
      const r = fly(a, b, (f) => {
        expect(f.x, name).toBeGreaterThanOrEqual(B.x0); expect(f.x, name).toBeLessThanOrEqual(B.x1);
        expect(f.z, name).toBeGreaterThanOrEqual(B.z0); expect(f.z, name).toBeLessThanOrEqual(B.z1);
        if (f.stage === "fly") expect(f.y, name).toBeGreaterThanOrEqual(floorAt(f.x, f.z) - 0.01);
        // landing, it is low only over the water
        if (f.y < 4 && f.stage !== "park") expect(heightAt(f.x, f.z), `${name} low over land at ${f.x.toFixed(0)},${f.z.toFixed(0)}`).toBeLessThan(0.1);
        expect(f.y).toBeLessThanOrEqual(CEILING + 1);
      }, guest);
      expect(r, `${name} never landed`).not.toBeNull();
      if (r!.t > 90) slow.push(`${name} ${r!.t.toFixed(0)}s`);
      const end = guest ? HANGARS[b].guest : HANGARS[b].spot;
      expect(Math.hypot(r!.f.x - end.x, r!.f.z - end.z)).toBeLessThan(1);
    }
    expect(slow, "trips over a minute and a half").toEqual([]);
  }, 240_000);

  it("in the pet's hands, never flies into the ground or off the edge, whatever the stick does", () => {
    const f = parked(HANGARS[0]); takeOff(f, HANGARS[0], null);
    let seed = 7; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let input = { turn: 0, climb: 0, boost: false };
    for (let t = 0; t < 400; t += DT) {
      if (Math.floor(t * 0.5) !== Math.floor((t - DT) * 0.5)) input = { turn: r() * 2 - 1, climb: r() < 0.4 ? -1 : r() * 2 - 1, boost: r() < 0.3 };
      step(f, input, DT);
      if (f.stage === "fly") expect(f.y).toBeGreaterThanOrEqual(floorAt(f.x, f.z) - 0.01);
      expect(f.x).toBeGreaterThanOrEqual(B.x0); expect(f.x).toBeLessThanOrEqual(B.x1);
      expect(f.z).toBeGreaterThanOrEqual(B.z0); expect(f.z).toBeLessThanOrEqual(B.z1);
    }
    expect(f.stage).toBe("fly");
  });

  it("can't be sent elsewhere once it is down, and given back on the final approach it flies by the safe-height rules", () => {
    const f = parked(HANGARS[0]); takeOff(f, HANGARS[0], HANGARS[2]);
    let sawFinal = false;
    for (let t = 0; t < 180; t += DT) {
      if (f.stage === "final" && !sawFinal) {
        sawFinal = true;
        const g: Flight = { ...f, out: { ...f.out } };
        expect(setAuto(g, null)).toBe(true); expect(g.stage).toBe("fly");
        for (let u = 0; u < 20; u += DT) { step(g, { turn: 0, climb: -1, boost: false }, DT); if (g.stage === "fly") expect(g.y).toBeGreaterThanOrEqual(floorAt(g.x, g.z) - 0.01); }
      }
      if (f.stage === "touch") {
        expect(setAuto(f, null)).toBe(false); expect(setAuto(f, HANGARS[4])).toBe(false);
        expect(() => { for (let u = 0; u < 30 && !step(f, null, DT); u += DT); }).not.toThrow();
        expect(f.stage).toBe("park"); return;
      }
      step(f, null, DT);
    }
    throw new Error("never touched down");
  });
});
