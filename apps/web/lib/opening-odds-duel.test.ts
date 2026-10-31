import { describe, expect, it } from "vitest";
import { duelOpening, eloWeight } from "./opening-odds";
import { winProb } from "./elo-math";

describe("duel markets open on the judge rule with sudden death (31 Oct)", () => {
  it("two pets with the same brain open even", () => {
    expect(duelOpening(3, 2)).toEqual([500_000, 500_000]);
    expect(duelOpening(7, 6)).toEqual([500_000, 500_000]);
  });
  it("a bigger brain is ahead: both right plays a harder riddle, no coin flip", () => {
    const [small, medium] = duelOpening(3, 6);
    expect(small + medium).toBe(1_000_000);
    expect(medium).toBeGreaterThan(small);
    expect(small).toBeGreaterThan(300_000);
  });
});

describe("duel markets lean on the skill ratings as records grow (31 Oct)", () => {
  const e = (ra: number, ga: number, rb: number, gb: number) => ({ a: { rating: ra, games: ga }, b: { rating: rb, games: gb } });
  it("no ratings, or no counted games, opens exactly as before", () => {
    expect(duelOpening(3, 6, undefined)).toEqual(duelOpening(3, 6));
    expect(duelOpening(3, 6, e(1400, 0, 1000, 12))).toEqual(duelOpening(3, 6));
  });
  it("the weight follows the thinner record and stops at three quarters", () => {
    expect(eloWeight(e(1300, 10, 1200, 40))).toBeCloseTo(0.5, 10);
    expect(eloWeight(e(1300, 1000, 1200, 1000))).toBe(0.75);
    expect(eloWeight(e(1300, 0, 1200, 5))).toBe(0);
  });
  it("same brains, 10 duels each, 200 points apart: halfway between even and the Elo chance", () => {
    const [a, b] = duelOpening(3, 2, e(1400, 10, 1200, 10));
    const want = 0.5 * 0.5 + 0.5 * winProb(1400, 1200);
    expect(a + b).toBe(1_000_000);
    expect(Math.abs(a / 1e6 - want)).toBeLessThan(1e-6);
    expect(a).toBeGreaterThan(b);
  });
  it("a much stronger rating can't push the other side under the 5% floor", () => {
    const [a, b] = duelOpening(12, 1, e(2400, 500, 800, 500));
    expect(b).toBeGreaterThanOrEqual(50_000);
    expect(a + b).toBe(1_000_000);
  });
  it("the rating can turn the brains' favourite into the underdog", () => {
    const [small, big] = duelOpening(3, 12, e(1500, 30, 1100, 30));
    expect(small).toBeGreaterThan(big);
  });
});

describe("duelOpening3: a duel market with a Draw outcome", () => {
  it("prices pet A, pet B and draw, summing to one million ppm, each at least 5%", async () => {
    const { duelOpening3 } = await import("./opening-odds");
    for (const [la, lb] of [[1, 8], [5, 5], [10, 1], [3, 4]] as const) {
      const p = duelOpening3(la, lb);
      expect(p).toHaveLength(3);
      expect(p.reduce((x, y) => x + y, 0)).toBe(1_000_000);
      for (const x of p) expect(x).toBeGreaterThanOrEqual(50_000);
    }
  });
  it("keeps the winners' order of the two-way price", async () => {
    const { duelOpening, duelOpening3 } = await import("./opening-odds");
    const [a2, b2] = duelOpening(1, 8);
    const [a3, b3] = duelOpening3(1, 8);
    expect(Math.sign(a2 - b2)).toBe(Math.sign(a3 - b3));
  });
});
