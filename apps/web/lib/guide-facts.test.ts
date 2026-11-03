import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FACTS, PALETTE_WEIGHTS, PERSONALITY_IDS, PERSONALITY_WEIGHTS, breedTraitOdds, cometOdds, speciesOdds, traitOdds, weightedOdds } from "./guide-facts";

/* The guide shows FACTS; this keeps each one equal to the source that enforces it, so the page never drifts. */
const root = new URL("../../../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, root), "utf8");
const YOCTO = 10n ** 24n;

describe("guide facts mirror the code", () => {
  for (const f of FACTS) {
    it(`${f.key} = ${f.value} (${f.file})`, () => {
      const m = read(f.file).match(new RegExp(f.pattern));
      expect(m, `pattern not found in ${f.file}`).not.toBeNull();
      const raw = m![1].replace(/_/g, "");
      const got = f.scale === "yoctoNear" ? Number((BigInt(raw) * 1_000_000n) / YOCTO) / 1_000_000 : f.scale === "bpsPct" ? Number(raw) / 100 : Number(raw);
      expect(got).toBe(f.value);
    });
  }
  it("keys are unique", () => { expect(new Set(FACTS.map((f) => f.key)).size).toBe(FACTS.length); });
  it("birth weights and personality order match pet.rs", () => {
    const src = read("contracts/pets/src/pet.rs");
    expect(src).toContain(`const PALETTE_WEIGHTS: [u32; 6] = [${PALETTE_WEIGHTS.join(", ")}];`);
    expect(src).toContain(`const PERSONALITY_WEIGHTS: [u32; 8] = [${PERSONALITY_WEIGHTS.join(", ")}];`);
    expect(src).toContain(`const PERSONALITIES: [&str; 8] = [${PERSONALITY_IDS.map((p) => `"${p}"`).join(", ")}];`);
    // the roll the odds below assume: one byte modulo 100 per trait, modulo 6 for species
    expect(src).toMatch(/weighted\(b\(1\) % 100, &PALETTE_WEIGHTS\)/);
    expect(src).toMatch(/weighted\(b\(2\) % 100, &PERSONALITY_WEIGHTS\)/);
    expect(src).toMatch(/match b\(0\) % 6/);
    expect(src).toMatch(/match b\(3\) % 100 \{\s*0\.\.=4 => Trait::Crown,\s*5\.\.=9 => Trait::Halo,\s*10\.\.=14 => Trait::Shades,\s*15\.\.=19 => Trait::Sparkle/);
    expect(src).toMatch(/\(None, None\) => 5,/);
    expect(src).toMatch(/byte\(5\) % 100 == 0/);
  });
  it("the odds the contract actually rolls", () => {
    expect(weightedOdds(PALETTE_WEIGHTS)).toEqual([28.1, 22.3, 19.9, 14.8, 10.9, 3.9]);
    expect(weightedOdds(PERSONALITY_WEIGHTS)).toEqual([18.8, 17.6, 16.4, 13.7, 9.4, 8.6, 7.8, 7.8]);
    expect(traitOdds()).toEqual({ any: 23.4, each: 5.86 });
    expect(breedTraitOdds()).toEqual([5.9, 29.3, 58.6]);
    expect(cometOdds()).toBe(1.17);
    expect(speciesOdds().every((p) => p > 16 && p < 17)).toBe(true);
  });
});
