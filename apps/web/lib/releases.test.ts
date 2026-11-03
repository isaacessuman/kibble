import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import releases from "./releases.json";

/* The Prover's contracts check reads lib/releases.json; it must be the release record in docs/ exactly. */
describe("releases", () => {
  it("lib/releases.json is docs/releases.json", () => {
    expect(releases).toEqual(JSON.parse(readFileSync(new URL("../../../docs/releases.json", import.meta.url), "utf8")));
  });
  it("names a code hash and a reproducible build for each contract", () => {
    for (const [acct, r] of Object.entries(releases as Record<string, { code_hash: string; build: string }>)) {
      expect(acct).toMatch(/\.kibble\.near$/);
      expect(r.code_hash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/);
      expect(r.build).toMatch(/reproducible-wasm .* at [0-9a-f]{40}$/);
    }
  });
});
