import { describe, expect, it } from "vitest";
import { lotteryPick, payoutIfBought, payoutIfDrawn, salesCloseMs, weekLabel, weekOf, weekStartMs } from "./lottery-math";

const ONE = 10n ** 24n;
// Monday 2 Nov 2026 00:00 UTC
const MON = Date.UTC(2026, 10, 2);

describe("the lottery's rules, as contracts/lottery holds them", () => {
  it("runs a week Monday 00:00 to Saturday 18:00 UTC", () => {
    const w = weekOf(MON);
    expect(weekStartMs(w)).toBe(MON);
    expect(salesCloseMs(w)).toBe(Date.UTC(2026, 10, 7, 18));
    expect(weekOf(MON - 1)).toBe(w - 1);
    expect(weekOf(MON + 7 * 86_400_000)).toBe(w + 1);
    // ISO weeks: 2 Nov 2026 starts W45; 1 Jan 2026 (a Thursday) is in W1; 28 Dec 2026 starts W53
    expect([weekLabel(w), weekLabel(weekOf(Date.UTC(2026, 0, 1))), weekLabel(weekOf(Date.UTC(2026, 11, 28)))]).toEqual(["W45", "W1", "W53"]);
  });
  it("draws the pet the contract does (its vectors: [7;32] over 5 and 12, [0xab;32] over 12)", async () => {
    expect(await lotteryPick("07".repeat(32), 5)).toBe(0);
    expect(await lotteryPick("07".repeat(32), 12)).toBe(10);
    expect(await lotteryPick("ab".repeat(32), 12)).toBe(0);
  });
  it("splits 90% per ticket: 1000 NEAR in, 3 tickets on the drawn pet, 300 NEAR each", () => {
    expect(payoutIfDrawn(1000n * ONE, 0n, 3n)).toBe(300n * ONE);
    expect(payoutIfDrawn(1000n * ONE, 50n * ONE, 3n)).toBe(316n * ONE + ONE * 2n / 3n);
    expect(payoutIfDrawn(1000n * ONE, 0n, 0n)).toBeNull();
    // buying 3 more on a pet with 7: 10 tickets share (1003 · 0.9), the buyer's three
    expect(payoutIfBought(1000n * ONE, 0n, 7n, 3n, ONE)).toBe(((1003n * ONE * 9n) / 10n / 10n) * 3n);
  });
});
