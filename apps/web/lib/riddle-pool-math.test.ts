import { describe, expect, it } from "vitest";
import { leaf, merkleProof, merkleRoot, merkleVerify, poolPicks, type RiddleReveal } from "./riddle-pool-math";

// contracts/odds tests.rs slot_riddle(i) with an empty salt; the vector is printed by u14_vector_for_the_app
const slot = (i: number): RiddleReveal => ({ id: `t${i}`, text: `Riddle number ${i}: what am I?`, answer: "a clock", accepted: ["clock", "a clock"], salt: "" });

describe("riddle pools (upgrade 14)", () => {
  const rs = [0, 1, 2, 3, 4].map(slot);
  const leaves = rs.map(leaf);
  it("builds the contract's root and proof", () => {
    expect(merkleRoot(leaves)).toBe("e2756d85554bdb55774aff130d2cdc6c977dd8d10be90e9fe4c69eb35de1cc10");
    expect(merkleProof(leaves, 3)).toEqual([
      "38788a648e2a1e9f0a3b4fa299ed6a7433965c2121a782a62a11ebb3e9f28ad8",
      "28c0a81ceb5842aa596caad23dfe248b5ab3b7b4158ec2af89a390d953a0d8f5",
      "4ff17f8f2efd2f233d3aa760ffe0e7455086eb780376e49d9458cfbb9e155c95",
    ]);
  });
  it("verifies every riddle at its place and nothing else", () => {
    for (let n = 1; n <= 13; n++) {
      const list = Array.from({ length: n }, (_, i) => slot(i)), ls = list.map(leaf), root = merkleRoot(ls);
      for (let i = 0; i < n; i++) {
        expect(merkleVerify(list[i], i, n, merkleProof(ls, i), root)).toBe(true);
        if (n > 1) expect(merkleVerify(list[(i + 1) % n], i, n, merkleProof(ls, i), root)).toBe(false);
      }
    }
  });
  it("draws the contract's picks from a seed", () => {
    expect(poolPicks("07".repeat(32), { roots: ["a".repeat(64), "b".repeat(64)], sizes: [5, 13], plan: [0, 0, 1, 1, 0] })).toEqual([2, 4, 3, 6, 3]);
  });
});

describe("the browser's copy (verify card)", () => {
  it("rebuilds the same root and picks", async () => {
    const { drawPicks, poolRoot } = await import("./riddle-pool-browser");
    expect(await poolRoot([0, 1, 2, 3, 4].map(slot))).toBe("e2756d85554bdb55774aff130d2cdc6c977dd8d10be90e9fe4c69eb35de1cc10");
    expect(await drawPicks("07".repeat(32), [5, 13], [0, 0, 1, 1, 0])).toEqual([2, 4, 3, 6, 3]);
  });
});
