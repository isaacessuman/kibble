import { describe, expect, it } from "vitest";
import { HANDICAP, fight, type Fighter } from "./fight";
import { filmPlan } from "./film-plan";

const cat: Fighter = { level: 12, species: "cat", mind: "hype", rare: "crown", mood: "content", stance: "aggressive" };
const pup: Fighter = { level: 15, species: "pup", mind: "grumpy", rare: "none", mood: "content", stance: "balanced" };

describe("film plan", () => {
  it("plans five frames and four shots that follow the record", () => {
    for (let i = 0; i < 40; i++) {
      const seed = (i + 1).toString(16).padStart(64, "c");
      const bout = fight(cat, pup, seed, HANDICAP);
      const p = filmPlan({ name: "Mochi", fighter: cat }, { name: "Biscuit", fighter: pup }, bout);
      expect(p.frames).toHaveLength(5);
      expect(p.shots).toHaveLength(4);
      expect(p.winner).toBe(bout.winner);
      // the HUD ends where the record ends
      const last = [...p.beats].reverse().find((b) => b.hp)!;
      expect(last.hp).toEqual(bout.steps[bout.steps.length - 1].hp);
      // the knockout is called only when there is one
      expect(p.beats.some((b) => b.call === "K.O.!")).toBe(bout.knockout);
      // health never goes up between beats (no mend in these pets)
      const hps = p.beats.filter((b) => b.hp).map((b) => b.hp!);
      for (let k = 1; k < hps.length; k++) for (const s of [0, 1]) expect(hps[k][s]).toBeLessThanOrEqual(hps[k - 1][s]);
      // the winner is named in the final call
      expect(p.beats[p.beats.length - 1].call).toBe(`${(bout.winner === 0 ? "Mochi" : "Biscuit").toUpperCase()} WINS!`);
    }
  });
  it("names each pet, its trait and the special in the prompts", () => {
    const bout = fight(cat, pup, "a".repeat(64), HANDICAP);
    const p = filmPlan({ name: "Mochi", fighter: cat }, { name: "Biscuit", fighter: pup }, bout);
    expect(p.frames[0]).toContain("golden crown");
    expect(p.frames[0]).toContain("floppy dog ears");
    // every frame keeps it family friendly
    for (const f of p.frames) expect(f).toContain("no blood");
  });
});
