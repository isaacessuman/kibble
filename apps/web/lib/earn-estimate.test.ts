import { describe, expect, it } from "vitest";
import { betEdge, duelEdge, estimate, type EstimateIn } from "./earn-estimate";

const none: EstimateIn = { apy: 4.5, wallet: 0, jar: 0, duelsPerWeek: 0, stake: 0.01, duelWin: 0.5, betsPerWeek: 0, betSize: 0.1, betWin: 0.5, studFee: 0, studsPerMonth: 0, thoughtsPerDay: 0, level: 1 };

describe("the /money estimator", () => {
  it("breaks even on duels at about 52.6%", () => {
    expect(duelEdge(1, 1 / 1.9)).toBeCloseTo(0, 10);
    expect(duelEdge(0.02, 0.5)).toBeLessThan(0);
    expect(duelEdge(0.02, 0.6)).toBeGreaterThan(0);
  });
  it("charges the fee on an even-odds bet, so a coin flip loses a little", () => {
    expect(betEdge(1, 0.5)).toBeCloseTo(-0.03, 10);
    expect(betEdge(1, 1)).toBeCloseTo(0.94, 10);
  });
  it("counts the jar's yield less Kibble's 10%, in the bowl", () => {
    const e = estimate({ ...none, jar: 10 });
    expect(e.bowl.mid).toBeCloseTo(10 * 0.045 * 0.9, 10);
    expect(e.wallet.mid).toBe(0);
  });
  it("gives a range for the risky ways, and subtracts the pet's thoughts", () => {
    const e = estimate({ ...none, duelsPerWeek: 10, stake: 0.02, duelWin: 0.55, thoughtsPerDay: 10 });
    expect(e.total.low).toBeLessThan(e.total.mid);
    expect(e.total.mid).toBeLessThan(e.total.high);
    expect(e.lines.find((l) => l.id === "thoughts")!.year.mid).toBeCloseTo(-10 * 0.0012 * 365, 10);
  });
  it("adds no yield when the rate couldn't be read", () => {
    expect(estimate({ ...none, apy: null, wallet: 50, jar: 50 }).total.mid).toBe(0);
  });
});
