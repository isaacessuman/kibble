import { describe, expect, it } from "vitest";
import { mondayOf, pairByLevel, tally } from "./rivalry-rules";

describe("rivalries", () => {
  it("finds the Monday of a week", () => {
    expect(mondayOf(Date.parse("2026-10-25T12:00:00Z"))).toBe("2026-10-19"); // a Sunday
    expect(mondayOf(Date.parse("2026-10-26T00:30:00Z"))).toBe("2026-10-26");
  });
  it("pairs neighbours by level, odd one out", () => {
    const r = pairByLevel([{ id: "1", level: 3 }, { id: "2", level: 9 }, { id: "3", level: 4 }, { id: "4", level: 8 }, { id: "5", level: 1 }]);
    expect(r.pairs).toEqual([["2", "4"], ["3", "1"]]);
    expect(r.bye).toBe("5");
  });
  it("caps points per day so money can't buy a rivalry", () => {
    const t = tally({ a: { meals: 40, chats: 1 }, b: { meals: 2, chats: 9 } }, 1);
    expect(t).toEqual({ meals: 5, chats: 4, riddles: 1, points: 12 });
  });
});
