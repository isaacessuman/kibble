import { describe, expect, it } from "vitest";
import { streakFrom } from "./streak-rules";
import type { CareDay } from "./care-rules";

const days = (pattern: string, end = "2026-10-25") => {
  const t = Date.parse(`${end}T00:00:00Z`);
  return [...pattern].map((c, i) => ({ day: new Date(t - (pattern.length - 1 - i) * 86_400_000).toISOString().slice(0, 10), care: c === "x", state: c === "x" ? "fed" : "quiet", hungry: false, asleep: false })) as CareDay[];
};

describe("streakFrom", () => {
  it("counts a run ending today", () => expect(streakFrom(days("..xxxx")).streak).toBe(4));
  it("keeps yesterday's run alive before today is done", () => { const s = streakFrom(days("xxx.")); expect([s.streak, s.today]).toEqual([3, false]); });
  it("forgives one missed day in a week", () => { const s = streakFrom(days("xxx.xxx")); expect(s.streak).toBe(6); expect(s.frozen.length).toBe(1); });
  it("does not forgive two missed days running", () => expect(streakFrom(days("xxx..xx")).streak).toBe(2));
  it("lets a missed yesterday wait for today", () => { const s = streakFrom(days("xxx..")); expect([s.streak, s.frozen.length]).toEqual([3, 1]); });
  it("names the next reward", () => expect(streakFrom(days("xxxxx")).next).toMatchObject({ at: 7, left: 2 }));
  it("points at the collar after the bandana", () => expect(streakFrom(days("x".repeat(9))).next).toMatchObject({ at: 30, left: 21 }));
});
