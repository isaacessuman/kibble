import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const D = vi.hoisted(() => ({ doc: null as unknown }));
vi.mock("./db", () => ({ getDoc: async () => D.doc, putDoc: async (_k: string, _t: string, d: unknown) => { D.doc = d; } }));
import { PRIZE_CAP, setSundayPrize, sundayPrize, validPrize } from "./prize-config";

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

  it("is stored and read plainly, so \"00\" is XP only like \"0\"", async () => {
    await setSundayPrize("00", "admin.near");
    expect((D.doc as { yocto: string }).yocto).toBe("0");
    D.doc = { yocto: "020000000000000000000000" };
    expect(await sundayPrize()).toBe("20000000000000000000000");
    D.doc = null;
  });
});
