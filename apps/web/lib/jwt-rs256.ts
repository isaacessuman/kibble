import { createPublicKey, verify } from "node:crypto";

/* An RS256 JWT checked against a JSON Web Key Set, with node's own crypto (lib/near-auth-verify.ts fetches
   NEAR Auth's set). Only RS256: login.auth.near.org also lists HS256, and a token that names it is refused,
   so a public key can never be used as an HMAC secret. */

export type Jwk = { kid?: string; kty?: string; alg?: string; use?: string; n?: string; e?: string };

const part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;

/** The token's kid, or null when it isn't an RS256 JWT. */
export function rs256Kid(token: string): string | null {
  const [h] = token.split(".");
  try {
    const header = part(h) as { alg?: unknown; kid?: unknown };
    return header.alg === "RS256" && typeof header.kid === "string" ? header.kid : null;
  } catch {
    return null;
  }
}

/** The claims of a token whose signature one of `keys` made, checked for issuer, audience and time; throws otherwise. */
export function verifyRs256(token: string, keys: Jwk[], want: { issuer: string; audience: string; now?: number; leeway?: number }): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Bad token");
  const kid = rs256Kid(token);
  if (!kid) throw new Error("That token isn't signed the way NEAR Auth signs");
  const jwk = keys.find((k) => k.kid === kid && k.kty === "RSA" && (!k.alg || k.alg === "RS256") && (!k.use || k.use === "sig"));
  if (!jwk?.n || !jwk.e) throw new Error("That token isn't signed by NEAR Auth");
  const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
  const ok = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("That token isn't signed by NEAR Auth");
  const claims = part(parts[1]);
  if (!claims || typeof claims !== "object") throw new Error("Bad token");
  const c = claims as Record<string, unknown>;
  const now = want.now ?? Math.floor(Date.now() / 1000);
  const leeway = want.leeway ?? 60;
  if (c.iss !== want.issuer) throw new Error("That token is not from NEAR Auth");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(want.audience)) throw new Error("That token is not for this site");
  if (typeof c.exp !== "number" || c.exp + leeway < now) throw new Error("Your sign-in has expired. Sign in again.");
  if (typeof c.nbf === "number" && c.nbf - leeway > now) throw new Error("That token is not valid yet");
  return c;
}
