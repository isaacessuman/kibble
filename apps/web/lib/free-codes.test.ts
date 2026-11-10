import { describe, expect, it } from "vitest";
import { FREE_HOLD_MS, FREE_NOTE, freePetsLeft, waitingFreeCodes } from "./free-codes";

describe("freePetsLeft", () => {
  it("keeps the reserve and counts whole pets", () => { expect(freePetsLeft(4.71, 0.65, 0)).toBe(1); expect(freePetsLeft(69.1, 0.65, 0)).toBe(100); });
  it("holds a share for each code still waiting", () => { expect(freePetsLeft(10, 0.65, 3)).toBe(6); expect(freePetsLeft(10, 0.65, 20)).toBe(0); });
  it("gives nothing at or below the reserve, or on a failed read", () => { expect(freePetsLeft(4, 0.65, 0)).toBe(0); expect(freePetsLeft(0.5, 0.65, 0)).toBe(0); expect(freePetsLeft(NaN, 0.65, 0)).toBe(0); expect(freePetsLeft(10, 0, 0)).toBe(0); });
});

describe("waitingFreeCodes", () => {
  const now = 10 * FREE_HOLD_MS;
  it("counts only recent, unused, unrevoked free codes", () => {
    expect(waitingFreeCodes([
      { created: now - 1000, note: FREE_NOTE },
      { created: now - 1000, note: FREE_NOTE, used: { at: 1 } },
      { created: now - 1000, note: FREE_NOTE, revoked: 5 },
      { created: now - FREE_HOLD_MS, note: FREE_NOTE },
      { created: now - 1000, note: "for a judge" },
    ], now)).toBe(1);
  });
});
