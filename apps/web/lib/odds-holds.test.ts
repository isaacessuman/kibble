import { describe, expect, it } from "vitest";
import { holdFixes, wantedHolds } from "./odds-holds";
import type { Market } from "./odds";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 25, 9);
const ns = (ms: number) => String(BigInt(ms) * 1_000_000n);
type M = Pick<Market, "kind" | "outcomes" | "close_at" | "status">;
const riddle = (pet: string, close: number, status: M["status"] = "open"): M => ({ kind: { kind: "riddle", day: "2026-10-25", pet }, outcomes: ["yes", "no"], close_at: ns(close), status });
const sunday = (pets: string[], close: number): M => ({ kind: { kind: "tournament", week: "2026-W44" }, outcomes: pets, close_at: ns(close), status: "open" });
const season = (pets: string[], close: number): M => ({ kind: { kind: "season", season: "s1" }, outcomes: pets, close_at: ns(close), status: "open" });

describe("Odds holds", () => {
  it("holds riddle and Sunday pets until two days after the close, and never for a season", () => {
    const w = wantedHolds([riddle("3", NOW + 3_600_000), sunday(["3", "5"], NOW + DAY), season(["1", "3", "5", "7"], NOW + 31 * DAY)], NOW);
    expect(w.get("3")).toBe(NOW + 3 * DAY);
    expect(w.get("5")).toBe(NOW + 3 * DAY);
    expect(w.has("1")).toBe(false);
    expect(w.has("7")).toBe(false);
  });

  it("skips settled markets and ones long past their close", () => {
    const w = wantedHolds([riddle("3", NOW - DAY, "resolved"), riddle("4", NOW - 3 * DAY)], NOW);
    expect(w.size).toBe(0);
  });

  it("releases the season holds and shortens the rest", () => {
    const seasonEnd = NOW + 31 * DAY;
    const fixes = holdFixes({ "1": seasonEnd, "3": seasonEnd, "5": NOW + 2 * DAY, "8": null, "9": NOW - 1 }, new Map([["3", NOW + 2 * DAY], ["5", NOW + 2 * DAY]]), NOW);
    expect(fixes).toEqual([{ pet: "1", until: null }, { pet: "3", until: NOW + 2 * DAY }]);
  });
});
