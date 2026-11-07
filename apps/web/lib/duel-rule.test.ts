import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { DUEL_JUDGE_PROMPT, MAX_ROUNDS, panelFlags, decide, decideRounds, decisionLine, MOODS, seedMoods, duelJudgePromptSha, judgeRequest, judgeRound, playsOn, readJudge, roundLabel, roundsLine, seedBit } from "./duel-rule";
import { duelPick, pathPick, pathPool, roundPick, roundPool } from "./duel-pools";
import { MATCH_REFEREE_PROMPT } from "./signed-rules";

/* The duel judge against the arena contract's own vectors (contracts/arena/src/tests.rs,
   signed_duels::words_and_the_rule_are_the_apps and the_canonical_bytes_are_the_apps). */

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("the duel judge", () => {
  it("has its own prompt, registered as duel_judge (Sunday matches keep theirs)", () => {
    expect(duelJudgePromptSha()).toBe("5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319");
    expect(DUEL_JUDGE_PROMPT).not.toBe(MATCH_REFEREE_PROMPT);
  });
  it("asks in the contract's exact bytes", () => {
    const tricky = "Say \"hi\" \\ then\nnew\tline \u0001\u001f\u007f é 🐶   </script>";
    const r = { text: tricky, answer: "a \"clock\"", accepted: ["clock", "a clock\n"] };
    const j = judgeRequest("m/x", "arena.kibble.near:duel:7", r, "12", tricky, "3", "B");
    j.messages[0].content = "J";
    expect(sha(JSON.stringify(j))).toBe("2d6cc4e4ee776cb684c976a7d771073d03291ba39e61c040d183a35398530703");
    expect(Object.keys(JSON.parse(judgeRequest("m", "d", r, "1", "x", "2", "y").messages[1].content))).toEqual(["duel", "riddle", "answer", "accepted", "pet_1", "reply_1", "pet_2", "reply_2"]);
  });
  it("reads the seed like the contract", () => {
    const seed = (x: number) => Buffer.alloc(32, x).toString("hex");
    expect([seedBit(seed(7), "order"), seedBit(seed(7), "tie")]).toEqual([true, true]);
    expect([seedBit(seed(3), "order"), seedBit(seed(3), "tie")]).toEqual([false, false]);
  });
  it("decides as the contract does, in reading order", () => {
    const s7 = Buffer.alloc(32, 7).toString("hex"), s3 = Buffer.alloc(32, 3).toString("hex");
    // seed 7 reads pet B first: correct_1 is pet B's
    expect(decide(s7, true, false)).toMatchObject({ winner: "b", by: "only_correct", order: "b_first", correct: { a: false, b: true } });
    expect(decide(s3, true, false)).toMatchObject({ winner: "a", by: "only_correct", order: "a_first" });
    // both right: the seed's tie bit, whatever was said
    expect(decide(s7, true, true)).toMatchObject({ winner: "b", by: "tiebreak", tiebreak: "b" });
    expect(decide(s3, true, true)).toMatchObject({ winner: "a", by: "tiebreak", tiebreak: "a" });
    expect(decide(s3, false, false)).toMatchObject({ winner: "draw", by: "both_wrong" });
    const names = { a: "Mochi", b: "Biscuit" };
    expect(decisionLine(decide(s7, true, true), names)).toBe("Both right; the draw picked Biscuit");
    expect(decisionLine(decide(s7, false, true), names)).toBe("Only Mochi was right");
    expect(decisionLine(decide(s3, false, false), names)).toBe("Neither was right, so the stakes go back");
  });
  it("reads a verdict as the contract does", () => {
    const res = (content: string) => JSON.stringify({ id: "x", choices: [{ message: { content } }] });
    expect(readJudge(res('{"correct_1": true, "correct_2": "no", "reason": "r"}'))).toEqual({ correct1: true, correct2: false, reason: "r" });
    expect(readJudge(res('{"winner":"A"}')).correct1).toBeUndefined();
  });
});

/* Sudden death (rule 3, 31 Oct) against signed_duels::the_rounds_rule_is_the_apps. */
describe("sudden death", () => {
  const T = { a: true, b: true }, A = { a: true, b: false }, B = { a: false, b: true }, N = { a: false, b: false };
  it("decides on the first round with exactly one pet right, like the contract", () => {
    expect(decideRounds([A])).toEqual({ winner: "a", by: "only_correct", round: 1 });
    expect(decideRounds([T, B])).toEqual({ winner: "b", by: "only_correct", round: 2 });
    expect(decideRounds([T, N])).toEqual({ winner: "draw", by: "both_wrong", round: 2 });
    expect(decideRounds([T, T, T])).toEqual({ winner: "draw", by: "all_tied", round: 3 });
    expect(decideRounds([T, T, A])).toEqual({ winner: "a", by: "only_correct", round: 3 });
    expect(() => decideRounds([T])).toThrow("play round 2");
    expect(() => decideRounds([A, T])).toThrow("Round 1 decided the duel");
    expect(() => decideRounds([T, T, T, T])).toThrow();
    expect(() => decideRounds([])).toThrow();
    expect([playsOn(T, 1), playsOn(T, 2), playsOn(T, 3), playsOn(A, 1)]).toEqual([true, true, false, false]);
    expect(MAX_ROUNDS).toBe(3);
  });
  it("says it as the contract does, with the pets' names", () => {
    const n = { a: "Judge", b: "Maple" };
    expect(roundsLine(decideRounds([A]), n)).toBe("Only Judge was right.");
    expect(roundsLine(decideRounds([T, B]), n)).toBe("Both right in round 1; only Maple was right in round 2.");
    expect(roundsLine({ winner: "draw", by: "both_wrong", round: 3 }, n)).toBe("Both right in rounds 1 to 2; neither was right in round 3; stakes back.");
    expect(roundsLine(decideRounds([T, T, T]), n)).toBe("Both right in all 3 rounds; a draw, stakes back.");
  });
  it("labels, orders, pools and picks each round like the contract", () => {
    expect(roundLabel("arena.near:duel:7", 1)).toBe("arena.near:duel:7");
    expect(roundLabel("arena.near:duel:7", 3)).toBe("arena.near:duel:7:round:3");
    const s7 = Buffer.alloc(32, 7).toString("hex");
    // seed 7 reads pet B first: correct_1 is pet B's
    expect(judgeRound(s7, true, false)).toEqual({ order: "b_first", correct: { a: false, b: true } });
    expect([roundPool(0, 1), roundPool(0, 2), roundPool(0, 3), roundPool(1, 3), roundPool(2, 2)]).toEqual([0, 1, 2, 2, 2]);
    expect(duelPick(s7, 5)).toBe(2);
    expect(roundPick(s7, 5, [2])).toBe(3);
    expect(roundPick(s7, 5, [2, 3])).toBe(4);
    expect(roundPick(s7, 2, [0, 1])).toBe(duelPick(s7, 2));
  });
});

/* The judge panel (31 Oct) against signed_duels::the_panel_rule_is_the_apps. */
describe("the judge panel", () => {
  const A = { a: true, b: false }, T = { a: true, b: true }, B = { a: false, b: true }, N = { a: false, b: false };
  it("takes two agreeing judges, or each pet's majority of three", () => {
    expect(panelFlags([A, A])).toEqual(A);
    expect(() => panelFlags([A, T])).toThrow("pass the third");
    expect(panelFlags([A, T, B])).toEqual(T);
    expect(panelFlags([T, N, B])).toEqual(B);
    expect(panelFlags([T, T, N])).toEqual(T); // three are taken even when two agree (1 Nov)
    expect(panelFlags([B])).toEqual(B);
  });
});

describe("personal duels (rule 4, 3 Nov): the arena's decide_rounds_as, rounds_line_as and path_pool", () => {
  const T = { a: true, b: true }, W = { a: false, b: false }, A = { a: true, b: false }, B = { a: false, b: true };
  it("plays on after both wrong, and draws only after three tied rounds (contracts/arena tests hold the same table)", () => {
    expect(decideRounds([W, A], true)).toEqual({ winner: "a", by: "only_correct", round: 2 });
    expect(decideRounds([T, W, B], true)).toEqual({ winner: "b", by: "only_correct", round: 3 });
    expect(decideRounds([W, W, W], true)).toEqual({ winner: "draw", by: "both_wrong", round: 3 });
    expect(decideRounds([W, W, T], true)).toEqual({ winner: "draw", by: "all_tied", round: 3 });
    expect(() => decideRounds([W], true)).toThrow(/Both pets were wrong in round 1: play round 2/);
    expect(() => decideRounds([T], true)).toThrow(/Both pets were right in round 1: play round 2/);
    expect(decideRounds([W])).toEqual({ winner: "draw", by: "both_wrong", round: 1 }); // rule 3 unchanged
    expect([playsOn(W, 1, true), playsOn(W, 1), playsOn(T, 2, true), playsOn(W, 3, true), playsOn(A, 1, true)]).toEqual([true, false, true, false, false]);
  });
  it("words the result as the contract does", () => {
    const n = { a: "Judge", b: "Maple" };
    expect(roundsLine({ winner: "a", by: "only_correct", round: 1 }, n, true)).toBe("Only Judge was right.");
    expect(roundsLine({ winner: "b", by: "only_correct", round: 2 }, n, true)).toBe("Round 1 tied; only Maple was right in round 2.");
    expect(roundsLine({ winner: "a", by: "only_correct", round: 3 }, n, true)).toBe("Rounds 1 to 2 tied; only Judge was right in round 3.");
    expect(roundsLine({ winner: "draw", by: "both_wrong", round: 3 }, n, true)).toBe("Tied in all 3 rounds; a draw, stakes back.");
    expect(roundsLine({ winner: "draw", by: "all_tied", round: 3 }, n, true)).toBe("Tied in all 3 rounds; a draw, stakes back.");
  });
  it("follows the tied rounds to a harder or an easier pool, never asking one riddle twice", () => {
    expect([pathPool(1, []), pathPool(1, [W]), pathPool(0, [W]), pathPool(1, [T, T]), pathPool(2, [T]), pathPool(1, [T, W]), pathPool(2, [W, W])]).toEqual([1, 0, 0, 2, 2, 1, 0]);
    const seed = "07".repeat(32);
    // both missed round 1 (pool 1): round 2 is pool 0's pick; then both right: back to pool 1, past round 1's index
    const r2 = pathPick([{ pool: 1, index: duelPick(seed, 3), correct: W }], seed, [5, 3, 4]);
    expect(r2).toEqual({ pool: 0, index: duelPick(seed, 5) });
    const r3 = pathPick([{ pool: 1, index: duelPick(seed, 3), correct: W }, { ...r2, correct: T }], seed, [5, 3, 4]);
    expect(r3).toEqual({ pool: 1, index: roundPick(seed, 3, [duelPick(seed, 3)]) });
    expect(r3.index).not.toBe(duelPick(seed, 3));
  });
});

describe("moods (rule 5, 3 Nov): the arena's moods_of", () => {
  it("gives the two pets two different moods from the round's seed (the contract's vectors)", () => {
    expect(seedMoods("07".repeat(32))).toEqual({ a: "steady", b: "careful" });
    expect(seedMoods("ab".repeat(32))).toEqual({ a: "curious", b: "bold" });
    const seen = new Set<string>();
    for (let x = 0; x < 256; x++) {
      const m = seedMoods(x.toString(16).padStart(2, "0").repeat(32));
      expect(m.a).not.toBe(m.b);
      seen.add(m.a);
    }
    expect(seen.size).toBe(MOODS.length);
  });
});

// the arena's own table (contracts/arena/src/tests.rs the_reason_names_the_pets_in_the_judges_reading_order)
describe("nameReplies is the arena's name_replies", () => {
  it("names the pets in the judge's reading order", async () => {
    const { nameReplies } = await import("./duel-rule");
    const n = { a: "Dozer", b: "Crumb" };
    const r = "The answer is a raise, which pet 2 gave, while pet 1 answered a deal.";
    expect(nameReplies(r, "b_first", n)).toBe("The answer is a raise, which Dozer gave, while Crumb answered a deal.");
    expect(nameReplies(r, "a_first", n)).toBe("The answer is a raise, which Crumb gave, while Dozer answered a deal.");
    expect(nameReplies("Reply_1 and ANSWER-2 and answer 1; pet12, carpet 1, pet 3, mypet_1 stay", "a_first", n)).toBe("Dozer and Crumb and Dozer; pet12, carpet 1, pet 3, mypet_1 stay");
    expect(nameReplies("pet1. Pet 2", "b_first", n)).toBe("Crumb. Dozer");
  });
});
