import { describe, expect, it } from "vitest";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { rs256Kid, verifyRs256, type Jwk } from "./jwt-rs256";

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const ours = pair();
const theirs = pair();
const jwk = (k: ReturnType<typeof pair>, kid: string): Jwk => ({ ...(k.publicKey.export({ format: "jwk" }) as Jwk), kid, alg: "RS256", use: "sig" });
const keys = [jwk(ours, "k1")];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const claims = { iss: "https://login.auth.near.org/", aud: "client-1", sub: "google-oauth2|123", exp: now + 600 };
const want = { issuer: "https://login.auth.near.org/", audience: "client-1" };

function token(c: Record<string, unknown> = claims, header: Record<string, unknown> = { alg: "RS256", typ: "JWT", kid: "k1" }, key = ours.privateKey) {
  const head = `${b64(header)}.${b64(c)}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}

describe("an RS256 token against a key set", () => {
  it("passes when one of the keys signed it, for this issuer and audience, unexpired", () => {
    expect(verifyRs256(token(), keys, want).sub).toBe("google-oauth2|123");
    expect(verifyRs256(token({ ...claims, aud: ["other", "client-1"] }), keys, want).sub).toBe("google-oauth2|123");
  });
  it("refuses a token signed by another key, or with its claims changed after signing", () => {
    expect(() => verifyRs256(token(claims, undefined, theirs.privateKey), keys, want)).toThrow(/isn't signed by NEAR Auth/);
    const [h, , s] = token().split(".");
    expect(() => verifyRs256(`${h}.${b64({ ...claims, sub: "google-oauth2|victim" })}.${s}`, keys, want)).toThrow(/isn't signed by NEAR Auth/);
    expect(() => verifyRs256(token(claims, { alg: "RS256", kid: "unknown" }), keys, want)).toThrow(/isn't signed by NEAR Auth/);
  });
  it("refuses HS256 and unsigned tokens, so the public key is never an HMAC secret", () => {
    const head = `${b64({ alg: "HS256", kid: "k1" })}.${b64(claims)}`;
    const hs = `${head}.${createHmac("sha256", JSON.stringify(keys[0])).update(head).digest("base64url")}`;
    expect(rs256Kid(hs)).toBeNull();
    expect(() => verifyRs256(hs, keys, want)).toThrow(/isn't signed the way/);
    expect(() => verifyRs256(`${b64({ alg: "none", kid: "k1" })}.${b64(claims)}.`, keys, want)).toThrow();
    expect(() => verifyRs256("not-a-jwt", keys, want)).toThrow();
  });
  it("refuses another issuer, another audience, an expired or not-yet-valid token", () => {
    expect(() => verifyRs256(token({ ...claims, iss: "https://evil.example/" }), keys, want)).toThrow(/not from NEAR Auth/);
    expect(() => verifyRs256(token({ ...claims, aud: "auth0.jwt.fast-auth.near" }), keys, want)).toThrow(/not for this site/);
    expect(() => verifyRs256(token({ ...claims, exp: now - 3600 }), keys, want)).toThrow(/expired/);
    expect(() => verifyRs256(token({ ...claims, exp: undefined }), keys, want)).toThrow(/expired/);
    expect(() => verifyRs256(token({ ...claims, nbf: now + 3600 }), keys, want)).toThrow(/not valid yet/);
  });
});
