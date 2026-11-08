import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SEASONS, chainId, firstCounted, replacedChainId, sundays } from "./season";

// Season 1 was voided and reopened on chain as S1b (8 Nov): the calendar keeps its four Sundays, the chain market
// counts W46 and W47, and it opens only once the old S1 market has ended
describe("season 1 reopened as S1b", () => {
  it("names S1b on chain, counts from 15 Nov, and replaces S1", () => {
    const s1 = SEASONS[0];
    expect(s1.id).toBe("S1");
    expect(chainId(s1)).toBe("S1b");
    expect(replacedChainId(s1)).toBe("S1");
    expect(sundays(s1).map((t) => new Date(t).toISOString().slice(0, 10))).toEqual(["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"]);
    expect(new Date(firstCounted(s1)).toISOString()).toBe("2026-11-15T10:00:00.000Z");
  });
  it("leaves every later season as it was", () => {
    const s2 = SEASONS[1];
    expect([chainId(s2), replacedChainId(s2), firstCounted(s2)]).toEqual(["S2", null, sundays(s2)[0]]);
  });
});
