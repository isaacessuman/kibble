import { describe, expect, it } from "vitest";
import { readJudge, repeatsKey } from "./duel-rule";

describe("repeatsKey (the contract's strict_json refuses a repeated key)", () => {
  it("passes a plain verdict", () => expect(repeatsKey('{"correct_1": true, "correct_2": false, "reason": "x"}')).toBe(false));
  it("catches a repeated flag", () => expect(repeatsKey('{"correct_1": true, "correct_1": false, "correct_2": true}')).toBe(true));
  it("ignores colons and quotes inside strings", () => expect(repeatsKey('{"reason": "a \\"correct_1\\": b", "correct_1": true}')).toBe(false));
  it("scopes keys per object", () => expect(repeatsKey('{"a": {"k": 1}, "b": {"k": 2}}')).toBe(false));
  it("catches an escaped spelling of the same key", () => expect(repeatsKey('{"correct_1": true, "correct\\u005f1": false}')).toBe(true));
  it("readJudge refuses a repeated key", () => {
    const res = JSON.stringify({ choices: [{ message: { content: '{"correct_1": true, "correct_2": true, "correct_2": false, "reason": "r"}' } }] });
    const j = readJudge(res);
    expect(j.correct1).toBeUndefined();
    expect(j.correct2).toBeUndefined();
  });
  it("readJudge still reads a normal verdict", () => {
    const res = JSON.stringify({ choices: [{ message: { content: '{"correct_1": true, "correct_2": false, "reason": "r"}' } }] });
    expect(readJudge(res)).toEqual({ correct1: true, correct2: false, reason: "r" });
  });
});

import { nameReplies } from "./duel-rule";
describe("judge reasons name the pets", () => {
  it("follows the reading order", () => {
    expect(nameReplies("pet_1 said glove, pet_2 said hand.", "a_first", { a: "Maple", b: "Dozer" })).toBe("Maple said glove, Dozer said hand.");
    expect(nameReplies("Reply 1 is right; reply_2 is not.", "b_first", { a: "Maple", b: "Dozer" })).toBe("Dozer is right; Maple is not.");
  });
});
