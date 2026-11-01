import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getDoc: async () => null, putDoc: async () => undefined }));
import { PRIZE_CAP, sundayPrize, validPrize } from "./prize-config";

describe("the Sunday prize setting", () => {
  it("is XP only unless the admin sets one, never above the contract's cap", async () => {
    expect(await sundayPrize()).toBe("0");
    expect(validPrize("0")).toBe(true);
    expect(validPrize(PRIZE_CAP.toString())).toBe(true);
    expect(validPrize("20000000000000000000000")).toBe(true); // 0.02
    expect(validPrize((PRIZE_CAP + 10n ** 21n).toString())).toBe(false);
    expect(validPrize("12345")).toBe(false); // not whole thousandths
    expect(validPrize("-1")).toBe(false);
  });
});
