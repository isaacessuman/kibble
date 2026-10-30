import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { DUEL_JUDGE_PROMPT, decide, decisionLine, duelJudgePromptSha, judgeRequest, readJudge, seedBit, words } from "./duel-rule";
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
  it("counts words and reads the seed like the contract", () => {
    const table: Array<[string, number]> = [["A candle.", 2], ["  candle  ", 1], ["It's an icicle!", 4], ["**Icicle** — a spike of ice", 5], ["", 0], ["...", 0], ["Ünïcödé 42 x", 3], ["café-au-lait", 3], ["🐶 dog", 1]];
    for (const [t, n] of table) expect(words(t)).toBe(n);
    const seed = (x: number) => Buffer.alloc(32, x).toString("hex");
    expect([seedBit(seed(7), "order"), seedBit(seed(7), "tie")]).toEqual([true, true]);
    expect([seedBit(seed(3), "order"), seedBit(seed(3), "tie")]).toEqual([false, false]);
  });
  it("decides as the contract does, in reading order", () => {
    const s7 = Buffer.alloc(32, 7).toString("hex"), s3 = Buffer.alloc(32, 3).toString("hex");
    // seed 7 reads pet B first: correct_1 is pet B's
    expect(decide(s7, "A snowman.", "Icicle.", true, false)).toMatchObject({ winner: "b", by: "only_correct", order: "b_first", correct: { a: false, b: true } });
    expect(decide(s3, "Icicle.", "It is surely an icicle, of course.", true, true)).toMatchObject({ winner: "a", by: "shorter", words: { a: 1, b: 7 } });
    expect(decide(s7, "An icicle.", "The icicle!", true, true)).toMatchObject({ winner: "b", by: "tiebreak", tiebreak: "b" });
    expect(decide(s3, "An icicle.", "The icicle!", true, true)).toMatchObject({ winner: "a", by: "tiebreak", tiebreak: "a" });
    expect(decide(s3, "x", "y", false, false)).toMatchObject({ winner: "draw", by: "both_wrong" });
    const names = { a: "Mochi", b: "Biscuit" };
    expect(decisionLine(decide(s3, "Icicle.", "It is an icicle, plainly.", true, true), names)).toBe("Both right; Mochi's answer was shorter (1 word vs 5)");
    expect(decisionLine(decide(s7, "An icicle.", "The icicle!", true, true), names)).toBe("Both right in 2 words; the draw picked Biscuit");
  });
  it("reads a verdict as the contract does", () => {
    const res = (content: string) => JSON.stringify({ id: "x", choices: [{ message: { content } }] });
    expect(readJudge(res('{"correct_1": true, "correct_2": "no", "reason": "r"}'))).toEqual({ correct1: true, correct2: false, reason: "r" });
    expect(readJudge(res('{"winner":"A"}')).correct1).toBeUndefined();
  });
});
