import "server-only";
import { rs256Kid, verifyRs256, type Jwk } from "./jwt-rs256";
import { NEAR_AUTH, nearAuthPath } from "./near-auth-rules";
import { near } from "./near";

/* NEAR Auth tokens checked on our own server, against the keys login.auth.near.org publishes, before the
   site acts on one: a code adoption adds a sign-in's key to an account only for the player who holds that
   sign-in (its ID token), and the relayer pays for a v1.signer call only for a token NEAR Auth really signed. */

let cache: { keys: Jwk[]; at: number } | null = null;
let lastMiss = 0;

async function fetchKeys(): Promise<Jwk[]> {
  const r = await fetch(`https://${NEAR_AUTH.domain}/.well-known/jwks.json`, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
  if (!r.ok) throw new Error("NEAR Auth didn't answer just now. Try again in a moment.");
  const j = (await r.json()) as { keys?: Jwk[] };
  if (!Array.isArray(j.keys)) throw new Error("NEAR Auth didn't answer just now. Try again in a moment.");
  cache = { keys: j.keys, at: Date.now() };
  return j.keys;
}

/** NEAR Auth's signing keys: kept 10 minutes, fetched again (at most every 5 minutes) for a key not in the set. */
async function keysFor(token: string): Promise<Jwk[]> {
  const kid = rs256Kid(token);
  if (cache && Date.now() - cache.at < 10 * 60_000) {
    if (!kid || cache.keys.some((k) => k.kid === kid) || Date.now() - lastMiss < 5 * 60_000) return cache.keys;
    lastMiss = Date.now();
  }
  return fetchKeys();
}

/** The claims of a token NEAR Auth signed for `audience`; throws otherwise. */
export async function verifiedNearAuthClaims(token: string, audience: string): Promise<Record<string, unknown>> {
  return verifyRs256(token, await keysFor(token), { issuer: `https://${NEAR_AUTH.domain}/`, audience });
}

/** The key v1.signer derives for the sign-in this ID token proves. */
export async function provenOwnerKey(idToken: string): Promise<string> {
  if (!NEAR_AUTH.clientId) throw new Error("Google sign-in is not set up here");
  const claims = await verifiedNearAuthClaims(idToken, NEAR_AUTH.clientId);
  const sub = claims.sub;
  if (typeof sub !== "string" || !sub || sub.length > 200 || sub.includes("#")) throw new Error("That sign-in has no user");
  const key = await near().view<string>(NEAR_AUTH.mpcContract, "derived_public_key", { path: nearAuthPath(sub), predecessor: NEAR_AUTH.fastAuthContract, domain_id: 1 }).catch(() => null);
  if (typeof key !== "string" || !/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(key)) throw new Error("NEAR didn't answer just now. Try again in a moment.");
  return key;
}
