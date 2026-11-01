import { describe, expect, it } from "vitest";
import { baseline, championPoints, gains, moves, rank, thrivingValue } from "./rankings-math";

const DAY = 86_400_000;
describe("leaderboard boards", () => {
  it("ranks higher first, then the tie-break, then the older pet", () => {
    expect(rank([{ id: "5", value: 2 }, { id: "2", value: 2 }, { id: "9", value: 3 }, { id: "4", value: 2, tie: 1 }]).map((e) => e.id)).toEqual(["9", "4", "2", "5"]);
  });
  it("compares with the newest week-old snapshot, else the oldest day-old one", () => {
    const now = 20 * DAY;
    const snaps = [{ day: "a", at: now - 9 * DAY, values: {} }, { day: "b", at: now - 7 * DAY, values: {} }, { day: "c", at: now - 2 * DAY, values: {} }, { day: "d", at: now - 3_600_000, values: {} }];
    expect(baseline(snaps, now)?.day).toBe("b");
    expect(baseline(snaps.slice(2), now)?.day).toBe("c");
    expect(baseline(snaps.slice(3), now)).toBeNull();
  });
  it("counts places gained and lost, and marks newcomers", () => {
    const now = rank([{ id: "1", value: 30 }, { id: "2", value: 20 }, { id: "3", value: 10 }]);
    expect(moves(now, { "1": 5, "2": 40 })).toEqual({ "1": 1, "2": -1, "3": null });
    expect(moves(now, undefined)).toEqual({ "1": null, "2": null, "3": null });
  });
  it("this week is the gain since the baseline", () => {
    expect(gains([{ id: "1", value: 30 }, { id: "2", value: 5 }], { "1": 25 })).toEqual([{ id: "1", value: 5, tie: 30 }, { id: "2", value: 5, tie: 5 }]);
    expect(gains([{ id: "1", value: 30 }], undefined)).toEqual([{ id: "1", value: 0, tie: 30 }]);
  });
  it("titles outrank season points; thriving is earned less its thinking", () => {
    expect(championPoints(1, 0)).toBeGreaterThan(championPoints(0, 9));
    expect(thrivingValue(0.32, 100, 0.0012)).toBeCloseTo(0.2);
  });
});
