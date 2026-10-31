import { describe, expect, it } from "vitest";
import { priceToBook, split } from "./market-math";

const NEAR = 10n ** 24n, MILLI = 10n ** 21n;

describe("market split (same cases as the contract's tests)", () => {
  it("charges 5% of the premium over book, at least 1% of the price, and feeds 1% to the pet", () => {
    expect(split(2n * NEAR, NEAR)).toEqual({ fee: 50n * MILLI, bowl: 20n * MILLI, seller: 2n * NEAR - 70n * MILLI });
    expect(split(NEAR, 3n * NEAR)).toEqual({ fee: 10n * MILLI, bowl: 10n * MILLI, seller: NEAR - 20n * MILLI });
    expect(split(3n * NEAR, NEAR)).toEqual({ fee: 100n * MILLI, bowl: 30n * MILLI, seller: 3n * NEAR - 130n * MILLI });
    expect(split(50n * MILLI, 0n).bowl).toBe(0n);
    for (const [p, b] of [[100n * MILLI, 0n], [NEAR, NEAR], [7n * NEAR, 2n * NEAR], [1n, 0n]] as const) {
      const s = split(p, b);
      expect(s.fee + s.bowl + s.seller).toBe(p);
    }
  });
  it("prices against book value", () => {
    expect(priceToBook(3n * NEAR, 2n * NEAR)).toBe(1.5);
    expect(priceToBook(NEAR, 0n)).toBeNull();
  });
});
