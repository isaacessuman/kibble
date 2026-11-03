import { describe, expect, it } from "vitest";
import personalities from "@content/personalities.json";
import { createHash } from "node:crypto";
import { DUEL_SIGNERS, PET_DUEL_PROMPT, PET_MOOD_PROMPT, petMoodPromptSha, drawWinner, duelModelFor, duelTier, matchRefereePromptSha, matchRequest, nextSlot, petAnswerPromptSha, petAnswerRequest, petDuelPromptSha, readContent, readWinner, riddleRefereeRequest, riddlesCommitment, seasonTable, slotName, slotPlan } from "./signed-rules";

/* Upgrade 10's rules against the contract's own vectors (contracts/odds/src/tests.rs, the v10_* tests). */

describe("the pinned prompts", () => {
  it("hash to what the admin registers (set_signer_key)", () => {
    // a change here means a new registration on chain, which waits a day: change both together
    expect(petAnswerPromptSha()).toBe("a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d");
    expect(matchRefereePromptSha()).toBe("e53f83abb59e83cb0d9c281dc7d32139a3378ced9fa75879ab07d73e649e5493");
  });
});

describe("drawn duel riddles", () => {
  // contracts/arena/src/tests.rs signed_duels::the_draw_is_the_apps: the pick and the tree are the arena's
  it("pick and pool like the arena", async () => {
    const { duelPick, poolFor, duelPools } = await import("./duel-pools");
    const { leaf, merkleRoot } = await import("./riddle-pool-math");
    expect(duelPick(Buffer.alloc(32, 7).toString("hex"), 5)).toBe(2);
    expect(duelPick(Buffer.alloc(32, 3).toString("hex"), 51)).toBe(22);
    const pool = Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, text: `Riddle e number ${i}?`, answer: `anse${i}`, accepted: [`anse${i}`], salt: "" }));
    expect(merkleRoot(pool.map(leaf))).toBe("56454d91fcd76f660365ae8d1562fea5c9ffceba23889c165c65416c53106c63");
    const cases: Array<[number, number, number]> = [[1, 1, 0], [3, 4, 1], [3, 3, 0], [4, 4, 1], [9, 10, 2], [9, 9, 1], [2, 30, 2], [0, 0, 0]];
    for (const [a, b, want] of cases) expect(poolFor(a, b)).toBe(want);
    const p = duelPools();
    expect(p.lists.map((l) => l.every((r, i) => i === 0 || l[i - 1].id < r.id))).toEqual([true, true, true]);
    // what docs/DEPLOY-ARENA-DRAWS.md registers with set_riddle_pools: change the bank, change both
    expect({ roots: p.roots, sizes: p.sizes }).toEqual({ roots: ["ebcadd4b7ecd8bd147bc979cfe9788ca69fe5c083f93e73fad755361f2b631ed", "c263be0989003e7d106989dbb6636df7ec5882811fd79e59b4f013a79eac5ce1", "c5b1af638481f1456427bf42dc085d45c5f788ae8cf433f233103613316c64a3"], sizes: [48, 51, 49] });
  });
});

describe("signed duel tiers", () => {
  it("follow the arena's tier_of, and big pets answer with the medium enclave until the 397B signs", () => {
    expect([0, 1, 4, 5, 9, 10, 40].map(duelTier)).toEqual(["pet_small", "pet_small", "pet_small", "pet_medium", "pet_medium", "pet_big", "pet_big"]);
    expect(duelModelFor(3)).toBe("Qwen/Qwen3.8-27B");
    expect(duelModelFor(7)).toBe("Qwen/Qwen3.6-35B-A3B-FP8");
    expect(duelModelFor(12)).toBe("Qwen/Qwen3.6-35B-A3B-FP8");
    expect(DUEL_SIGNERS.pet_big.address).toBe(DUEL_SIGNERS.pet_medium.address);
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

describe("the exact bytes (odds upgrade 11)", () => {
  // contracts/odds/src/tests.rs r4_a1_the_canonical_bytes_are_the_apps: the contract rebuilds each request
  // and compares bytes, so JSON.stringify of these bodies must hash to the contract's vectors
  const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
  const tricky = "Say \"hi\" \\ then\nnew\tline \u0001\u001f\u007f é 🐶 \u2028 </script>";
  const r = { text: tricky, answer: "a \"clock\"", accepted: ["clock", "a clock\n"] };
  it("are the contract's for a pet answer, a match and a riddle verdict", () => {
    const pet = petAnswerRequest("m/x", "odds.kibble.near:7", "3", tricky);
    pet.messages[0].content = `P ${tricky}`; // the contract takes the prompt from the request (hash checked)
    expect(sha(JSON.stringify(pet))).toBe("f3b1cf2e463b23cfc4bb29f1a8a70e649d163640379d97fdba7e6dbf273b5114");
    const match = matchRequest("m/x", "odds.kibble.near:9:2:1", "4", "8", r, tricky, "B");
    match.messages[0].content = "M";
    expect(sha(JSON.stringify(match))).toBe("376a0e63f33870758a3e924bd70b3f54f0e07c71d71a2942a33b6d5e20fe4246");
    expect(sha(JSON.stringify(riddleRefereeRequest("m/x", "R", "odds.kibble.near:7", r, tricky)))).toBe("85c4f2e2bb762dae1b03b5713eb01f32e5632f181803bcbd647defa44afd140d");
  });
  // contracts/arena/src/tests.rs signed_duels::the_canonical_bytes_are_the_apps: a signed duel's calls name
  // "<arena>:duel:<id>" and the arena rebuilds them byte for byte too
  // contracts/arena/src/tests.rs the_personal_rule_is_the_apps: a personal duel's (rule 4) answer request
  it("are the arena's for a personal duel's answer, with the pet's personality", () => {
    const body = petAnswerRequest("m", "arena.near:duel:7", "1", "What?", "sage");
    body.messages[0].content = "S";
    expect(JSON.stringify(body)).toBe('{"model":"m","messages":[{"role":"system","content":"S"},{"role":"user","content":"{\\"market\\":\\"arena.near:duel:7\\",\\"personality\\":\\"sage\\",\\"pet\\":\\"1\\",\\"riddle\\":\\"What?\\"}"}],"max_tokens":120,"temperature":0,"chat_template_kwargs":{"enable_thinking":false}}');
    expect(petAnswerRequest("m", "x", "1", "What?", "sage").messages[0].content).toBe(PET_DUEL_PROMPT);
    expect(petAnswerRequest("m", "x", "1", "What?").messages[0].content).not.toBe(PET_DUEL_PROMPT);
    // every personality a pet can have is named in the prompt (content/personalities.json)
    for (const p of personalities.personalities) expect(PET_DUEL_PROMPT).toContain(`${p.id}:`);
    expect(PET_DUEL_PROMPT).toContain("plain, or any other:");
    // the hash set_signer_key registers (docs/DEPLOY-ARENA-PERSONAL.md): a prompt edit needs a new registration
    expect(petDuelPromptSha()).toBe("b151580931ce929b5bb8d7439ba7b181c83b144aafd212e4f0b52df65fdee106");
  });
  // contracts/arena/src/tests.rs moods_are_two_different_ones_from_the_seed: a rule-5 answer request
  it("are the arena's for an answer with a mood, rule 5", () => {
    const body = petAnswerRequest("m", "arena.near:duel:7", "1", "What?", "sage", "bold");
    body.messages[0].content = "S";
    expect(JSON.stringify(body)).toBe('{"model":"m","messages":[{"role":"system","content":"S"},{"role":"user","content":"{\\"market\\":\\"arena.near:duel:7\\",\\"mood\\":\\"bold\\",\\"personality\\":\\"sage\\",\\"pet\\":\\"1\\",\\"riddle\\":\\"What?\\"}"}],"max_tokens":120,"temperature":0,"chat_template_kwargs":{"enable_thinking":false}}');
    expect(petAnswerRequest("m", "x", "1", "What?", "sage", "bold").messages[0].content).toBe(PET_MOOD_PROMPT);
    for (const p of personalities.personalities) expect(PET_MOOD_PROMPT).toContain(`${p.id}:`);
    for (const m of ["careful", "bold", "curious", "stubborn", "dreamy", "steady", "playful", "practical"]) expect(PET_MOOD_PROMPT).toContain(`${m}:`);
    // the hash set_signer_key registers with moods (docs/DEPLOY-ARENA-MOODS.md)
    expect(petMoodPromptSha()).toBe("63f49d87355e01c92b8fa9d692af4b0c37f67b6ff35a47e0a1077e086e3cd031");
  });
  it("are the arena's for a duel's pet answer and verdict", () => {
    const pet = petAnswerRequest("m/x", "arena.kibble.near:duel:7", "3", tricky);
    pet.messages[0].content = `P ${tricky}`;
    expect(sha(JSON.stringify(pet))).toBe("a75d6f874b40e88b75314afd3b6e312f06a8728436758e45f1003db9bfb9b95d");
    const verdict = matchRequest("m/x", "arena.kibble.near:duel:7", "3", "12", r, tricky, "B");
    verdict.messages[0].content = "M";
    expect(sha(JSON.stringify(verdict))).toBe("7b856feaa717d4140958c42b3627350b7a254a15dba7bde6b157fbe0531c036a");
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

describe("upgrade 18: judged Sunday matches", () => {
  it("reads the answers in the order the contract sets (signed::reads_b_first, same vectors)", async () => {
    const { matchReadsBFirst } = await import("./signed-rules");
    expect(["odds.kibble.near:22:1:0", "odds.kibble.near:22:1:1", "odds.kibble.near:22:2:0", "odds.kibble.near:22:3:0", "odds.near:1:1:0"].map(matchReadsBFirst)).toEqual([true, true, true, false, true]);
  });
  it("shows an answer without leaked reasoning, never changing short or clean ones", async () => {
    const { shownAnswer } = await import("./signed-rules");
    expect(shownAnswer("Hmm, maybe a map? No.</think>\n\nA clock.")).toBe("A clock.");
    expect(shownAnswer("A clock.")).toBe("A clock.");
    expect(shownAnswer("thinking</think>")).toBe("thinking</think>");
  });
});

