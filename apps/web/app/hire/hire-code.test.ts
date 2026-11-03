import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { code } from "./hire-client";

/* The curl sample must survive any brief: quotes, $, backticks, ! (history expansion), newlines. */
describe("hire curl sample", () => {
  const nasty = `Name my "Café" — it's $5, \`echo hi\`, 100% !important!\nSecond line\\end`;
  it("posts the brief byte for byte", () => {
    const text = code("curl", "https://playkibble.com", "3", "naming", nasty);
    const post = text.slice(text.indexOf("TX=")).replace(/^TX=.*$/m, "").replace(/curl -s -X POST \S+ -H 'Content-Type: application\/json' \\\n\s*-d /, "printf %s ");
    const out = execFileSync("bash", ["-c", `set -H; SECRET=abc TX=hash; ${post}`], { encoding: "utf8" });
    const body = JSON.parse(out);
    expect(body).toEqual({ txHash: "hash", claimSecret: "abc", kind: "naming", brief: nasty });
  });
});
