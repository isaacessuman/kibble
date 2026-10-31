import { describe, expect, it } from "vitest";
import { bestOpponents, computeTable, counts, fairness, formOf, ordered, streakOf, unrated, winProb, type Game } from "./elo-math";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
let n = 0;
const g = (a: string, b: string, winner: Game["winner"], at = NOW - 30 * DAY + n, extra: Partial<Game> = {}): Game => ({ id: `duel-${++n}`, seq: n, at, a, b, winner, source: "duel", ownerA: `o${a}`, ownerB: `o${b}`, ...extra });

describe("Elo math", () => {
  it("two new pets: the winner gains 16, the loser drops 16", () => {
    const t = computeTable([g("1", "2", "a")], NOW);
    expect(t.pets["1"].rating).toBe(1216);
    expect(t.pets["2"].rating).toBe(1184);
  });
  it("a draw between equals moves nobody; a draw against a stronger pet gains", () => {
    expect(computeTable([g("1", "2", "draw")], NOW).pets["1"].rating).toBe(1200);
    const t = computeTable([g("1", "2", "a"), g("1", "2", "a"), g("1", "3", "draw")], NOW);
    expect(t.pets["3"].rating).toBeGreaterThan(1200);
    expect(t.pets["1"].rating).toBeLessThan(computeTable([g("1", "2", "a"), g("1", "2", "a")], NOW).pets["1"].rating);
  });
  it("is zero-sum: the ratings always add up to 1200 a pet", () => {
    const games = [g("1", "2", "a"), g("2", "3", "b"), g("3", "1", "draw"), g("4", "1", "a"), g("2", "4", "b")];
    const t = computeTable(games, NOW);
    const sum = Object.values(t.pets).reduce((s, p) => s + p.rating, 0);
    expect(Math.abs(sum - 1200 * 4)).toBeLessThanOrEqual(2); // rounding
  });
  it("the win probability is 1/(1+10^((Rb-Ra)/400))", () => {
    expect(winProb(1200, 1200)).toBe(0.5);
    expect(winProb(1600, 1200)).toBeCloseTo(10 / 11, 10);
    expect(winProb(1200, 1600)).toBeCloseTo(1 / 11, 10);
  });
  it("an upset pays more than an expected win", () => {
    const base = [g("1", "2", "a"), g("1", "3", "a"), g("1", "4", "a")]; // 1 is strong now
    const t = computeTable(base, NOW);
    const upset = computeTable([...base, g("5", "1", "a")], NOW).pets["5"].rating - 1200;
    const expected = computeTable([...base, g("1", "5", "a")], NOW).pets["1"].rating - t.pets["1"].rating;
    expect(upset).toBeGreaterThan(16);
    expect(expected).toBeLessThan(16);
  });
});

describe("order and what counts", () => {
  it("plays games by time, not by the order they were found in", () => {
    const early = g("1", "2", "a", NOW - 10 * DAY), late = g("2", "3", "a", NOW - 5 * DAY);
    expect(computeTable([late, early], NOW)).toEqual(computeTable([early, late], NOW));
    expect(ordered([late, early]).map((x) => x.id)).toEqual([early.id, late.id]);
  });
  it("order matters: the same results in another order give other ratings", () => {
    const x = [g("1", "2", "a", NOW - 3 * DAY), g("2", "3", "a", NOW - 2 * DAY)];
    const y = [g("2", "3", "a", NOW - 3 * DAY), g("1", "2", "a", NOW - 2 * DAY)];
    expect(computeTable(x, NOW).pets["2"].rating).not.toBe(computeTable(y, NOW).pets["2"].rating);
  });
  it("same time: the game's own sequence decides (Sunday bracket order)", () => {
    const a = g("1", "2", "a", NOW, { seq: 1, id: "sunday-w-1" }), b = g("1", "3", "b", NOW, { seq: 0, id: "sunday-w-0" });
    expect(ordered([a, b]).map((x) => x.id)).toEqual(["sunday-w-0", "sunday-w-1"]);
  });
  it("skips a duel between two pets of the same owner, and a pet against itself", () => {
    const farm = g("1", "2", "a", NOW, { ownerA: "alice", ownerB: "alice" });
    expect(counts(farm)).toBe(false);
    expect(counts(g("1", "1", "a"))).toBe(false);
    const t = computeTable([farm, g("1", "3", "b")], NOW);
    expect(t.skipped).toBe(1);
    expect(t.games).toBe(1);
    expect(t.pets["2"]).toBeUndefined();
    expect(t.pets["1"].rating).toBe(1184);
  });
  it("counts a game whose owners are unknown (a Sunday match)", () => {
    expect(counts(g("1", "2", "a", NOW, { ownerA: null, ownerB: null, source: "sunday" }))).toBe(true);
  });
});

describe("form, streak, week's change, rank", () => {
  it("form is the last five, oldest first; the streak is the current run", () => {
    const games = [g("1", "2", "b"), g("1", "2", "a"), g("1", "3", "draw"), g("1", "2", "b"), g("1", "4", "a"), g("1", "3", "a"), g("1", "2", "a")];
    const p = computeTable(games, NOW).pets["1"];
    expect(p.form).toBe("DLWWW");
    expect(p.streak).toBe("W3");
    expect([p.wins, p.losses, p.draws, p.games]).toEqual([4, 2, 1, 7]);
    expect(computeTable(games, NOW).pets["2"].streak).toBe("L1");
    expect(formOf([])).toBe("");
    expect(streakOf(["D", "D"])).toBe("D2");
  });
  it("change7d is the rating gained inside the last seven days", () => {
    const t = computeTable([g("1", "2", "a", NOW - 20 * DAY), g("1", "3", "a", NOW - 2 * DAY)], NOW);
    const before = computeTable([g("1", "2", "a", NOW - 20 * DAY)], NOW).pets["1"].rating;
    expect(t.pets["1"].change7d).toBe(t.pets["1"].rating - before);
    expect(t.pets["2"].change7d).toBe(0); // nothing this week
    expect(t.pets["3"].change7d).toBeLessThan(0); // first game this week, from 1200
  });
  it("ranks by rating, ties share a rank", () => {
    const t = computeTable([g("1", "2", "a"), g("3", "4", "a")], NOW);
    expect(t.pets["1"].rank).toBe(1);
    expect(t.pets["3"].rank).toBe(1);
    expect(t.pets["2"].rank).toBe(3);
  });
  it("an unplayed pet is 1200 with no rank", () => {
    expect(unrated("9")).toMatchObject({ rating: 1200, games: 0, form: "", streak: "", rank: null });
  });
});

describe("matchmaking", () => {
  it("fair within 100, tough when the opponent is 150+ higher, easy when 150+ lower", () => {
    expect(fairness(1200, 1300)).toBe("fair");
    expect(fairness(1200, 1100)).toBe("fair");
    expect(fairness(1200, 1350)).toBe("tough");
    expect(fairness(1200, 1050)).toBe("easy");
    expect(fairness(1200, 1420)).toBe("tough");
  });
  it("best opponents: closest rating first, never itself, at most n", () => {
    const pool = [
      { pet: "1", rating: 1200, games: 3 }, { pet: "2", rating: 1250, games: 1 }, { pet: "3", rating: 1150, games: 5 },
      { pet: "4", rating: 1500, games: 9 }, { pet: "5", rating: 900, games: 2 },
    ];
    const best = bestOpponents({ pet: "1", rating: 1200 }, pool, 3);
    expect(best.map((p) => p.pet)).toEqual(["3", "2", "4"]); // 50 apart: more games first; then 300 (4) vs 300 (5): more games
    expect(best[0]).toMatchObject({ gap: -50, fairness: "fair" });
    expect(best[2]).toMatchObject({ fairness: "tough" });
    expect(best[2].winChance).toBeCloseTo(winProb(1200, 1500), 2);
  });
});
