import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RULES } from "./odds-rules";

/* The rules page shows RULES; this keeps them equal to the contract's source so the page never drifts. */
describe("odds rules mirror the contract", () => {
  const src = { "lib.rs": readFileSync(new URL("../../../contracts/odds/src/lib.rs", import.meta.url), "utf8"), "pool.rs": readFileSync(new URL("../../../contracts/odds/src/pool.rs", import.meta.url), "utf8") };
  for (const r of RULES) {
    it(`${r.constant} = ${r.rust}`, () => {
      const re = new RegExp(`const ${r.constant}:\\s*\\w+\\s*=\\s*${r.rust.replace(/[*()]/g, (c) => "\\" + c).replace(/\s+/g, "\\s*")}\\s*;`);
      expect(src[r.file]).toMatch(re);
    });
  }
  it("keys are unique", () => { expect(new Set(RULES.map((r) => r.key)).size).toBe(RULES.length); });
});
