import { describe, expect, it } from "vitest";
import { duelOpening } from "./opening-odds";

describe("duel markets open on the judge rule (30 Oct)", () => {
  it("two pets with the same brain open even", () => {
    expect(duelOpening(3, 2)).toEqual([500_000, 500_000]);
    expect(duelOpening(7, 6)).toEqual([500_000, 500_000]);
  });
  it("a bigger brain is only a little ahead: both right is a coin flip", () => {
    const [small, medium] = duelOpening(3, 6);
    expect(small + medium).toBe(1_000_000);
    expect(medium).toBeGreaterThan(small);
    expect(small).toBeGreaterThan(420_000);
  });
});
