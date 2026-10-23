import { describe, expect, it } from "vitest";
import { formFor, isHungerNote } from "./care-rules";

describe("growing up", () => {
  const rec = (h: number, a = 0) => ({ hungryDays: h, asleepDays: a });
  it("a duel winner becomes a Champion", () => expect(formFor({ duelWins: 6, duelLosses: 2, fedBy: 1 }, rec(9))).toBe("champion"));
  it("wins must outnumber losses", () => expect(formFor({ duelWins: 5, duelLosses: 7, fedBy: 1 }, rec(0))).toBe("cherished"));
  it("a pet the town feeds becomes Social", () => expect(formFor({ duelWins: 0, duelLosses: 0, fedBy: 5 }, rec(4))).toBe("social"));
  it("two or fewer missed days is Cherished", () => expect(formFor({ duelWins: 0, duelLosses: 0, fedBy: 1 }, rec(1, 1))).toBe("cherished"));
  it("lean days make it Scrappy", () => expect(formFor({ duelWins: 0, duelLosses: 0, fedBy: 1 }, rec(2, 1))).toBe("scrappy"));
  it("the town-board note is hunger, not food", () => {
    expect(isHungerNote("Your bowl was getting low, so you put a note on the town board asking for a meal.")).toBe(true);
    expect(isHungerNote("kibble.near fed you 0.05 NEAR")).toBe(false);
  });
});
