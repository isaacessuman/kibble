import { describe, expect, it } from "vitest";
import { readVerdict } from "./brief-verdict";

describe("readVerdict", () => {
  it("passes only a clean OK", () => {
    expect(readVerdict("OK")).toEqual({ ok: true });
    expect(readVerdict(" ok.\n")).toEqual({ ok: true });
    expect(readVerdict("<think>hm</think>\nOK")).toEqual({ ok: true });
  });
  it("turns a NO into the poster's reason", () => {
    expect(readVerdict("NO: Pets can't send money.")).toEqual({ ok: false, reason: "Pets can't send money." });
  });
  it("treats anything unexpected as a no", () => {
    expect(readVerdict("OK, but").ok).toBe(false);
    expect(readVerdict("").ok).toBe(false);
    expect(readVerdict("Sure! Here is a poem").ok).toBe(false);
  });
});
