import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jwtSignedBy, nrasTokenChecks, replayRtmr3, signerVerified, type AttestationResult } from "./tee-attest";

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

describe("NVIDIA's signed verdict", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-384" });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string; y: string }), kid: "test-kid" };
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = (claims: Record<string, unknown>, key = privateKey, kid = "test-kid") => {
    const head = `${b64({ alg: "ES384", kid })}.${b64(claims)}`;
    return `${head}.${cryptoSign("sha384", Buffer.from(head), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  const nonce = "ab".repeat(32), exp = Math.floor(Date.now() / 1000) + 3600;
  const gpu = { measres: "success", secboot: true, dbgstat: "disabled", hwmodel: "GH100", eat_nonce: nonce, exp };
  const keysFetch = () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ keys: [jwk] })));
  afterEach(() => vi.restoreAllMocks());

  it("passes tokens NVIDIA signed, current, with our nonce and clean GPUs", async () => {
    keysFetch();
    const r = await nrasTokenChecks(sign({ eat_nonce: nonce, exp }), { "GPU-0": sign(gpu) }, nonce);
    expect(r.map((c) => c.ok)).toEqual([true, true, true]);
  });
  it("fails a token signed by anyone else, an old one, another nonce, or a GPU in debug", async () => {
    keysFetch();
    const other = generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey;
    expect((await nrasTokenChecks(sign({ eat_nonce: nonce, exp }, other), { "GPU-0": sign(gpu) }, nonce))[0].ok).toBe(false);
    expect((await nrasTokenChecks(sign({ eat_nonce: nonce, exp: 1000 }), { "GPU-0": sign(gpu) }, nonce))[1].ok).toBe(false);
    expect((await nrasTokenChecks(sign({ eat_nonce: "cd".repeat(32), exp }), { "GPU-0": sign(gpu) }, nonce))[1].ok).toBe(false);
    expect((await nrasTokenChecks(sign({ eat_nonce: nonce, exp }), { "GPU-0": sign({ ...gpu, dbgstat: "enabled" }) }, nonce))[2].ok).toBe(false);
    expect(jwtSignedBy(sign({ a: 1 }).replace(/\.[^.]+\./, `.${b64({ a: 2 })}.`), [jwk])).toBe(false);
  });
});
