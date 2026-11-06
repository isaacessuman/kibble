import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLAT, HANDICAP, OPEN, beats, fight, fightOdds, fightTerms, styleOf, type Fighter } from "./fight";

/* The arena contract's own fights (contracts/arena/src/fight.rs shared_vectors): the replay must play
   every one exactly as the contract does. */
type Vector = { a: Fighter; b: Fighter; mode: number; seed: string; winner: 0 | 1; knockout: boolean; turns: number; max_hp: [number, number]; steps: number; digest: string };
const vectors: Vector[] = JSON.parse(readFileSync(join(__dirname, "../../../contracts/arena/src/fixtures/fight-vectors.json"), "utf8"));

describe("fight replay", () => {
  it("plays the contract's 60 fights move for move, under every rule set", () => {
    expect(vectors.length).toBe(60);
    expect(new Set(vectors.map((v) => v.mode))).toEqual(new Set([OPEN, FLAT, HANDICAP]));
    for (const v of vectors) {
      const f = fight(v.a, v.b, v.seed, v.mode);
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
    const a: Fighter = { level: 7, species: "cat", mind: "hype", rare: "crown", mood: "content", stance: "aggressive" };
    const b: Fighter = { level: 9, species: "blob", mind: "sage", rare: "none", mood: "hungry", stance: "balanced" };
    // accounts(5) in near-sdk's test utils is "fargo"
    expect(fightTerms("fargo", 4, OPEN, a, b)).toBe("374ec41b394b6e0c077de1d37c52c45b92e88c3a851464880ea1dfaeadfbf364");
  });
});

describe("fight odds", () => {
  it("are even for twins and favour the higher level without settling it", () => {
    const p = (level: number, species = "cat"): Fighter => ({ level, species, mind: "poet", rare: "none", mood: "content", stance: "balanced" });
    expect(Math.abs(fightOdds(p(10), p(10), OPEN) - 0.5)).toBeLessThan(0.06);
    // open: a level 1 against a level 50 fights as a level 47, and keeps a real chance
    const low = fightOdds(p(1), p(50), OPEN);
    expect(low).toBeGreaterThan(0.25);
    expect(low).toBeLessThan(0.5);
    // flat: levels don't count; handicap: nor does the species matchup
    expect(Math.abs(fightOdds(p(1), p(50), FLAT) - 0.5)).toBeLessThan(0.06);
    expect(Math.abs(fightOdds(p(1, "frog"), p(50, "blob"), HANDICAP) - 0.5)).toBeLessThan(0.07);
  });
});
