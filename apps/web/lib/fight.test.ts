import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { beats, fight, fightTerms, styleOf, type Fighter } from "./fight";

/* The arena contract's own fights (contracts/arena/src/fight.rs shared_vectors): the replay must play
   every one exactly as the contract does. */
type Vector = { a: Fighter; b: Fighter; seed: string; winner: 0 | 1; knockout: boolean; turns: number; max_hp: [number, number]; steps: number; digest: string };
const vectors: Vector[] = JSON.parse(readFileSync(join(__dirname, "../../../contracts/arena/src/fixtures/fight-vectors.json"), "utf8"));

describe("fight replay", () => {
  it("plays the contract's 48 fights move for move", () => {
    expect(vectors.length).toBe(48);
    for (const v of vectors) {
      const f = fight(v.a, v.b, v.seed);
      expect({ winner: f.winner, knockout: f.knockout, turns: f.turns, max_hp: f.max_hp, steps: f.steps.length, digest: f.digest }).toEqual({
        winner: v.winner, knockout: v.knockout, turns: v.turns, max_hp: v.max_hp, steps: v.steps, digest: v.digest,
      });
    }
  });
  it("the style triangle", () => {
    expect(beats(styleOf("cat"), styleOf("pup"))).toBe(true);
    expect(beats(styleOf("pup"), styleOf("bot"))).toBe(true);
    expect(beats(styleOf("owl"), styleOf("frog"))).toBe(true);
    expect(beats(styleOf("pup"), styleOf("cat"))).toBe(false);
  });
});

describe("fight terms", () => {
  it("hashes the text the arena hashes (contracts/arena tests: the_terms_hash_is_the_apps)", () => {
    const a: Fighter = { level: 7, species: "cat", mind: "hype", rare: "crown", mood: "content" };
    const b: Fighter = { level: 9, species: "blob", mind: "sage", rare: "none", mood: "hungry" };
    // accounts(5) in near-sdk's test utils is "fargo"
    expect(fightTerms("fargo", 4, a, b)).toBe("de2434ba5a69221975d5132adb798c855653cf01bc275902093e97c889975c8b");
  });
});
