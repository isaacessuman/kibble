import { describe, expect, it } from "vitest";
import { bracketChances, duelOpening, seedOrder, sundayOpening, tiltedB, toPpm } from "./opening-odds";

describe("opening odds", () => {
  it("seeds a bracket so the top two meet only in the final", () => {
    expect(seedOrder(4)).toEqual([0, 3, 1, 2]);
    // with 12 pets the round of three has a bye: the top seed gets it, so it opens as the favourite
    const lv = [8, 6, 5, 4, 3, 3, 2, 2, 1, 1, 1, 1];
    const s12 = sundayOpening(lv.map((level, i) => ({ id: String(i + 1), level, wins: 0 })));
    expect(Math.max(...s12.ppm)).toBe(s12.ppm[0]);
    for (const n of [2, 3, 5, 7, 8, 12, 16]) expect([...seedOrder(n)].sort((a, b) => a - b)).toEqual([...Array(n).keys()]);
  });
  it("prices add up and respect the floor", () => {
    const p = toPpm([0.97, 0.02, 0.01]);
    expect(p.reduce((a, b) => a + b, 0)).toBe(1_000_000);
    expect(Math.min(...p)).toBeGreaterThanOrEqual(20_000);
    const d = duelOpening(8, 1);
    expect(d[0]).toBeGreaterThan(d[1]);
    expect(duelOpening(3, 3)).toEqual([500_000, 500_000]);
  });
  it("a bracket's chances add up to one and favour the strong", () => {
    const levels = [8, 1, 3, 6];
    const c = bracketChances(levels, [0, 1, 2, 3]);
    expect(c.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(c[0]).toBeGreaterThan(c[1]);
    const s = sundayOpening(levels.map((level, i) => ({ level, wins: 0, id: String(i + 1) })));
    expect(s.ppm.reduce((a, b) => a + b, 0)).toBe(1_000_000);
    expect(s.order).toContain(0);
  });
  it("shrinks b so the stake stays near the even-odds one", () => {
    const b = 10n ** 24n;
    expect(tiltedB(b, [500_000, 500_000])).toBe(b);
    const t = tiltedB(b, [900_000, 100_000]);
    expect(Number(t) / 1e24 * Math.log(10)).toBeLessThanOrEqual(1.5 * Math.log(2) + 1e-6);
  });
});
