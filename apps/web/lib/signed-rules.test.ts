import { describe, expect, it } from "vitest";
import { drawWinner, matchRefereePromptSha, matchRequest, nextSlot, petAnswerPromptSha, petAnswerRequest, readContent, readWinner, riddlesCommitment, seasonTable, slotName, slotPlan } from "./signed-rules";

/* Upgrade 10's rules against the contract's own vectors (contracts/odds/src/tests.rs, the v10_* tests). */

describe("the pinned prompts", () => {
  it("hash to what the admin registers (set_signer_key)", () => {
    // a change here means a new registration on chain, which waits a day: change both together
    expect(petAnswerPromptSha()).toBe("a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d");
    expect(matchRefereePromptSha()).toBe("e53f83abb59e83cb0d9c281dc7d32139a3378ced9fa75879ab07d73e649e5493");
  });
});

describe("the canonical calls", () => {
  it("ask a pet with exactly the keys the contract accepts", () => {
    const body = petAnswerRequest("Qwen/Qwen3.8-27B", "odds.kibble.near:7", "3", "What has keys?");
    expect(Object.keys(body).sort()).toEqual(["chat_template_kwargs", "max_tokens", "messages", "model", "temperature"]);
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(120);
    expect(JSON.parse(body.messages[1].content)).toEqual({ market: "odds.kibble.near:7", pet: "3", riddle: "What has keys?" });
  });
  it("ask the match referee about one slot, both pets and both replies", () => {
    const body = matchRequest("z-ai/glm-5.3-flash", slotName("odds.kibble.near", "9", 2, 1), "4", "8", { text: "t", answer: "a", accepted: ["a"] }, "ra", "rb");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(Object.keys(JSON.parse(body.messages[1].content))).toEqual(["match", "pet_A", "pet_B", "riddle", "answer", "accepted", "reply_A", "reply_B"]);
    expect(JSON.parse(body.messages[1].content).match).toBe("odds.kibble.near:9:2:1");
  });
  it("read a pet's answer byte for byte and the referee's pick as the contract does", () => {
    const res = (content: string) => JSON.stringify({ id: "x", choices: [{ message: { content } }] });
    expect(readContent(res("  A clock! "))).toBe("  A clock! ");
    expect(readContent(res("   "))).toBeUndefined();
    expect(readContent(res("x".repeat(2001)))).toBeUndefined();
    expect(readWinner(res('{"winner":"B","reason":"r"}')).winner).toBe("b");
    expect(readWinner(res('{"winner":"Draw"}')).winner).toBe("draw");
    expect(readWinner(res('{"winner":"both"}')).winner).toBeUndefined();
  });
});

describe("the bracket", () => {
  it("is signed::next_slot", () => {
    expect(nextSlot(8, [])).toEqual({ round: 1, index: 0, a: 0, b: 1 });
    expect(nextSlot(8, [1, 2, 5, 7])).toEqual({ round: 2, index: 0, a: 1, b: 2 });
    expect(nextSlot(8, [1, 2, 5, 7, 2, 5])).toEqual({ round: 3, index: 0, a: 2, b: 5 });
    expect(nextSlot(8, [1, 2, 5, 7, 2, 5, 5])).toBeNull();
    expect(nextSlot(5, [0, 3, 3])).toEqual({ round: 3, index: 0, a: 3, b: 4 });
    expect(nextSlot(6, [0, 2, 4, 2])).toEqual({ round: 3, index: 0, a: 2, b: 4 });
  });
  it("plays n - 1 matches, planned by round before anything is played", () => {
    expect(slotPlan(5)).toEqual([{ round: 1, index: 0 }, { round: 1, index: 1 }, { round: 2, index: 0 }, { round: 3, index: 0 }]);
    for (let n = 2; n <= 16; n++) {
      const plan = slotPlan(n);
      expect(plan.length).toBe(n - 1);
      const w: number[] = [];
      for (const s of plan) {
        const next = nextSlot(n, w)!;
        expect({ round: next.round, index: next.index }).toEqual(s);
        w.push(next.a);
      }
      expect(nextSlot(n, w)).toBeNull();
    }
  });
  it("gives a draw to the higher level, then to pet A", () => {
    expect(drawWinner(3, 7)).toBe("b");
    expect(drawWinner(7, 3)).toBe("a");
    expect(drawWinner(3, 3)).toBe("a");
  });
  it("commits its riddles like the contract", () => {
    // v10_the_commitment_matches_the_app
    const s1 = "617e3e0b1220560a9e5af22cfd724bec8e29ef9c719322cb10304d99959b8607";
    const s2 = "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881"; // sha256("x")
    expect(riddlesCommitment([s1, s2])).toBe("c364a48b2e9a25da55edcdc88cfd8b8985654ba18349d6186cf9a04a1b570427");
  });
});

describe("the season table", () => {
  const pets = ["8", "3", "5", "12"];
  it("counts 1 to play, 1 a win, 1 the title, like pointsFrom", () => {
    expect(seasonTable(pets, [1, 1, 1, 1], [[0, 2, 2]]).map((r) => [r.pet, r.points])).toEqual([["5", 4], ["8", 2], ["3", 1], ["12", 1]]);
  });
  it("breaks ties on titles, wins, the level at the open, then the lower id", () => {
    expect(seasonTable(pets, [1, 4, 1, 9], [[0, 2, 2]])[2].pet).toBe("12");
    expect(seasonTable(pets, [1, 4, 1, 4], [[0, 2, 2]]).slice(2).map((r) => r.pet)).toEqual(["3", "12"]);
    expect(seasonTable(pets, [2, 1, 3, 1], [[0, 2, 0], [0, 2, 2]]).slice(0, 2).map((r) => [r.pet, r.points, r.titles, r.won])).toEqual([["5", 6, 1, 3], ["8", 6, 1, 3]]);
  });
});
