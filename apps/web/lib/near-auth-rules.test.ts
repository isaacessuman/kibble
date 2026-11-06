import { describe, expect, it } from "vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, base64 } from "@scure/base";
import { transactionBytes } from "./guest-tx";
import { ed25519String, fatxnBytes, jwtClaims, mpcEd25519Signature, nearAuthGuard, nearAuthPath, signInKind, signingTokenProblem, socialTxProblem, txFromWire, type WireTx } from "./near-auth-rules";

const key = ed25519String(ed25519.getPublicKey(ed25519.utils.randomSecretKey()));
const wire = (over: Partial<WireTx> = {}): WireTx => ({
  signerId: "fern.guests.kibble.near",
  publicKey: key,
  nonce: "1000001",
  receiverId: "pets.kibble.near",
  blockHash: base58.encode(new Uint8Array(32).fill(3)),
  actions: [{ kind: "functionCall", methodName: "feed", args: base64.encode(new TextEncoder().encode('{"pet_id":"7"}')), gas: "30000000000000", deposit: "100000000000000000000000" }],
  ...over,
});
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url(claims)}.sig`;

describe("NEAR Auth settings", () => {
  it("derives the SDK's path and guard for a sign-in", () => {
    expect(nearAuthPath("google-oauth2|123")).toBe("jwt#https://login.auth.near.org/#google-oauth2|123");
    expect(nearAuthGuard()).toBe("jwt#https://login.auth.near.org/");
  });
  it("names how the player signed in", () => {
    expect(signInKind("google-oauth2|123")).toBe("Google");
    expect(signInKind("email|abc")).toBe("email");
  });
});

describe("a transaction on the wire", () => {
  it("decodes to the encoder's input", () => {
    const tx = txFromWire(wire());
    expect(tx.nonce).toBe(1_000_001n);
    expect(tx.actions[0]).toMatchObject({ kind: "functionCall", methodName: "feed", deposit: 10n ** 23n });
    expect(transactionBytes(tx).length).toBeGreaterThan(100);
  });
  it("refuses malformed accounts, keys, amounts and actions", () => {
    expect(() => txFromWire(wire({ signerId: "Bad Account" }))).toThrow();
    expect(() => txFromWire(wire({ publicKey: "ed25519:short" }))).toThrow();
    expect(() => txFromWire(wire({ nonce: "-1" }))).toThrow();
    expect(() => txFromWire(wire({ nonce: (2n ** 64n).toString() }))).toThrow();
    expect(() => txFromWire(wire({ actions: [] }))).toThrow();
    expect(() => txFromWire(wire({ actions: [{ kind: "deleteAccount" } as never] }))).toThrow();
    expect(() => txFromWire(wire({ blockHash: "abc" }))).toThrow();
  });
});

describe("what the site pays to have signed", () => {
  it("Kibble calls from a Kibble account", () => {
    expect(socialTxProblem(wire())).toBeNull();
    expect(socialTxProblem(wire({ receiverId: "arena.kibble.near" }))).toBeNull();
  });
  it("a key added to the account itself", () => {
    expect(socialTxProblem(wire({ receiverId: "fern.guests.kibble.near", actions: [{ kind: "addKey", publicKey: key, permission: { receiverId: "arena.kibble.near", methodNames: [], allowance: "1" } }] }))).toBeNull();
  });
  it("nothing for other accounts or other contracts", () => {
    expect(socialTxProblem(wire({ signerId: "someone.near" }))).toMatch(/Kibble accounts/);
    expect(socialTxProblem(wire({ receiverId: "wrap.near" }))).toMatch(/Kibble calls/);
    expect(socialTxProblem(wire({ receiverId: "notkibble.near" }))).toMatch(/Kibble calls/);
    expect(socialTxProblem(wire({ actions: [{ kind: "addKey", publicKey: key, permission: "fullAccess" }] }))).toMatch(/own account/);
  });
});

describe("the approval token", () => {
  const bytes = transactionBytes(txFromWire(wire()));
  const good = { iss: "https://login.auth.near.org/", aud: ["auth0.jwt.fast-auth.near", "https://login.auth.near.org/userinfo"], exp: Math.floor(Date.now() / 1000) + 600, sub: "google-oauth2|123", fatxn: Array.from(bytes) };
  it("reads the claims", () => {
    expect(jwtClaims(jwt(good)).sub).toBe("google-oauth2|123");
    expect(() => jwtClaims("not-a-jwt")).toThrow();
  });
  it("passes when it is NEAR Auth's, for signing, unexpired and for these bytes", () => {
    expect(signingTokenProblem(jwtClaims(jwt(good)), bytes)).toBeNull();
    expect(signingTokenProblem({ ...good, aud: "auth0.jwt.fast-auth.near" }, bytes)).toBeNull();
  });
  it("refuses another issuer, audience, an old one, or another transaction", () => {
    expect(signingTokenProblem({ ...good, iss: "https://evil.example/" }, bytes)).toMatch(/not from NEAR Auth/);
    expect(signingTokenProblem({ ...good, aud: "https://api.auth.near.org" }, bytes)).toMatch(/not for signing/);
    expect(signingTokenProblem({ ...good, exp: 1 }, bytes)).toMatch(/expired/);
    expect(signingTokenProblem({ ...good, sub: "a#b" }, bytes)).toMatch(/no user/);
    const other = transactionBytes(txFromWire(wire({ nonce: "1000002" })));
    expect(signingTokenProblem(good, other)).toMatch(/different transaction/);
    expect(signingTokenProblem({ ...good, fatxn: undefined }, bytes)).toMatch(/different transaction/);
  });
  it("reads the bytes as an array or as a JSON string of one", () => {
    expect(fatxnBytes([1, 2, 3])).toEqual(Uint8Array.of(1, 2, 3));
    expect(fatxnBytes("[1,2,3]")).toEqual(Uint8Array.of(1, 2, 3));
    expect(fatxnBytes([1, 256])).toBeNull();
    expect(fatxnBytes("nope")).toBeNull();
  });
});

describe("v1.signer's ed25519 answer", () => {
  const secret = ed25519.utils.randomSecretKey();
  const msg = new Uint8Array(32).fill(7);
  const sig = ed25519.sign(msg, secret);
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  it("as a plain signature array", () => {
    expect(mpcEd25519Signature({ scheme: "Ed25519", signature: Array.from(sig) })).toEqual(sig);
  });
  it("as big_r and s, with or without a prefix byte, and still verifies", () => {
    const out = mpcEd25519Signature({ big_r: { affine_point: "02" + hex(sig.subarray(0, 32)) }, s: { scalar: hex(sig.subarray(32)) } });
    expect(out).toEqual(sig);
    expect(ed25519.verify(out, msg, ed25519.getPublicKey(secret))).toBe(true);
    expect(mpcEd25519Signature({ big_r: { affine_point: hex(sig.subarray(0, 32)) }, s: { scalar: hex(sig.subarray(32)) } })).toEqual(sig);
  });
  it("refuses anything else", () => {
    expect(() => mpcEd25519Signature({ signature: [1, 2] })).toThrow();
    expect(() => mpcEd25519Signature(null)).toThrow();
  });
});
