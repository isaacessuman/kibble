import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { replayRtmr3, signerVerified, type AttestationResult } from "./tee-attest";

const sha384 = (...p: Buffer[]) => { const h = createHash("sha384"); p.forEach((x) => h.update(x)); return h.digest(); };

describe("our own attestation check", () => {
  it("replays only RTMR3 events, in order, as NEAR AI's docs describe", () => {
    const t = Buffer.alloc(4); t.writeUInt32LE(134217729);
    const d1 = sha384(t, Buffer.from(":"), Buffer.from("app-id"), Buffer.from(":"), Buffer.from("abcd", "hex"));
    const d2 = sha384(t, Buffer.from(":"), Buffer.from("compose-hash"), Buffer.from(":"), Buffer.alloc(0));
    const want = sha384(sha384(Buffer.alloc(48), d1), d2);
    const log = [
      { imr: 0, event_type: 1, event: "ignored", event_payload: "00" },
      { imr: 3, event_type: 134217729, event: "app-id", event_payload: "abcd", digest: d1.toString("hex") },
      { imr: 3, event_type: 134217729, event: "compose-hash", event_payload: "" },
    ];
    expect(replayRtmr3(JSON.stringify(log)).equals(want)).toBe(true);
    expect(() => replayRtmr3([{ ...log[1], digest: "00".repeat(48) }])).toThrow(/digest mismatch/);
  });
  it("accepts a reply's signer only when that very machine passed every check", () => {
    const a: AttestationResult = { model: "m", nonce: "n", at: 0, ok: true, candidates: [
      { role: "gateway", signingAddress: "0xgate", checks: [], ok: true },
      { role: "model", signingAddress: "0xAbC", checks: [], ok: true },
      { role: "model", signingAddress: "0xbad", checks: [], ok: false },
    ] };
    expect(signerVerified(a, "0xabc")).toBe(true);
    expect(signerVerified(a, "0xbad")).toBe(false);
    expect(signerVerified(a, "0xgate")).toBe(false);
  });
});
