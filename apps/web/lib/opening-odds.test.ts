import { describe, expect, it } from "vitest";
import { bracketChances, depthB, duelOpening, duelOpening3, roundsSplit, seedOrder, stakeOf, sundayOpening, tiltedB, toPpm } from "./opening-odds";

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
  it("sizes markets from the pool, deeper as it grows", () => {
    const at12 = depthB("duel", 2, 12), at100 = depthB("duel", 2, 100);
    expect(Number(at12) / 1e24).toBeGreaterThan(0.95);
    expect(Number(at12) / 1e24).toBeLessThan(1.1);
    expect(Number(at100) / Number(at12)).toBeCloseTo(100 / 12, 1);
    expect(stakeOf(at12, 2)).toBeCloseTo(0.72, 2);
    expect(stakeOf(depthB("tournament", 12, 12), 12)).toBeCloseTo(3.6, 1);
  });
});

describe("a Sunday seated by the draw", async () => {
  const { sundayOpeningRandomSeats } = await import("./opening-odds");
  it("prices every pet over random seats, highest level first, and adds to 100%", () => {
    const pets = [3, 4, 7, 1, 6, 2, 5, 2, 2, 1, 1, 1].map((level, i) => ({ id: String(i + 1), level, wins: 0 }));
    const ppm = sundayOpeningRandomSeats(pets, true);
    expect(ppm.reduce((a, b) => a + b, 0)).toBe(1_000_000);
    expect(ppm.indexOf(Math.max(...ppm))).toBe(2); // the level-7 pet
    expect(sundayOpeningRandomSeats(pets, true)).toEqual(ppm); // reproducible
  });
});

describe("judged Sundays (odds upgrade 18)", () => {
  it("gives draws to the higher level, so level counts more than under the referee", async () => {
    const { judgedMatchWin, bracketChances } = await import("./opening-odds");
    for (const d of [1, 2, 3] as const) {
      const hi = judgedMatchWin(5, 3, d), lo = judgedMatchWin(3, 5, d);
      expect(hi + lo).toBeCloseTo(1, 9);
      expect(hi).toBeGreaterThan(0.5);
    }
    const c = bracketChances([6, 5, 4, 3], [0, 1, 2, 3], "judged");
    expect(c.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 9);
    expect(c[0]).toBeGreaterThan(c[3]);
  });
});

describe("personal duels (rule 4, 3 Nov)", () => {
  it("draw less: both wrong plays an easier round instead of ending it", () => {
    for (const [la, lb] of [[3, 3], [6, 6], [2, 8], [12, 12]]) {
      const old = roundsSplit(la, lb), now = roundsSplit(la, lb, true);
      expect(now.a + now.b + now.draw).toBeCloseTo(1, 9);
      expect(old.a + old.b + old.draw).toBeCloseTo(1, 9);
      expect(now.draw).toBeLessThan(old.draw);
      expect(duelOpening3(la, lb, undefined, undefined, true)[2]).toBeLessThan(duelOpening3(la, lb)[2]);
    }
  });
});
