import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getDoc: async () => null, putDoc: async () => undefined }));
vi.mock("./odds", () => ({ market: async () => null, markets: async () => [], upgrade10: async () => null }));
vi.mock("./tournament", () => ({ tournamentOf: async () => null, weekOf: () => "" }));
const { SEASONS, REST_MS, restBefore, restOverlapping, seasonNow, seasonOfSunday, sundays } = await import("./season");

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

describe("a rest day between seasons", () => {
  it("starts when Season 1's holds end and lasts 25 hours", () => {
    expect(restBefore(SEASONS[0])).toBeNull();
    const r = restBefore(SEASONS[1])!;
    expect(new Date(r.from).toISOString()).toBe("2026-11-24T10:00:00.000Z");
    expect(new Date(r.until).toISOString()).toBe("2026-11-25T11:00:00.000Z");
    expect(r.until - r.from).toBe(REST_MS);
    // Season 2 still opens three days before its first Sunday
    expect(sundays(SEASONS[1])[0] - r.until).toBeGreaterThan(3 * 86_400_000);
  });
  it("keeps riddle markets off the ending season's pets only when their hold would reach the rest day", () => {
    const riddle = (day: string) => { const open = day + "T00:17:00Z", close = Date.parse(day + "T12:00:00Z"); return restOverlapping(Date.parse(open), close + 2 * 86_400_000); };
    expect(riddle("2026-11-20")).toBeNull(); // holds until 22 Nov 12:00
    expect(riddle("2026-11-22")?.prev.id).toBe("S1"); // until 24 Nov 12:00: into the rest
    expect(riddle("2026-11-25")?.prev.id).toBe("S1"); // opens before the rest ends
    expect(riddle("2026-11-26")).toBeNull();
  });
});
