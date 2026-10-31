import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getDoc: async () => null, putDoc: async () => undefined }));
vi.mock("./odds", () => ({ market: async () => null, markets: async () => [], upgrade10: async () => null }));
vi.mock("./tournament", () => ({ tournamentOf: async () => null, weekOf: () => "" }));
const { SEASONS, seasonNow, seasonOfSunday, sundays } = await import("./season");

const day = (s: string) => new Date(s).getTime();

describe("seasons run back to back", () => {
  it("keeps Season 1 as it was", () => {
    expect(sundays(SEASONS[0]).map((t) => new Date(t).toISOString().slice(0, 10))).toEqual(["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"]);
  });
  it("starts Season 2 the Monday after Season 1's last Sunday, with four Sundays", () => {
    const s2 = SEASONS[1];
    expect(s2.id).toBe("S2");
    expect(new Date(s2.start).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(sundays(s2).map((t) => new Date(t).toISOString().slice(0, 10))).toEqual(["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20"]);
  });
  it("puts every Sunday in exactly one season", () => {
    for (let t = day("2026-11-01T10:00:00Z"); t < day("2027-06-01T00:00:00Z"); t += 7 * 86_400_000) {
      expect(SEASONS.filter((s) => sundays(s).includes(t))).toHaveLength(1);
      expect(seasonOfSunday(t)).not.toBeNull();
    }
  });
  it("shows the old season for its settling week", () => {
    expect(seasonNow(day("2026-11-25T00:00:00Z"))?.id).toBe("S1");
    expect(seasonNow(day("2026-11-30T00:00:00Z"))?.id).toBe("S2");
  });
});
