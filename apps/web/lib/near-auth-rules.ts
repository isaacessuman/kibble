import { base58, base64 } from "@scure/base";
import type { Tx, TxAction } from "./guest-tx";

/* NEAR Auth (docs.auth.near.org): a Google or email sign-in at login.auth.near.org, and an MPC key on v1.signer
   derived from that sign-in through fast-auth.near. The same sign-in always derives the same ed25519 key; a
   Kibble account made with that key as its full-access key is the player's own NEAR account. To sign, the
   player approves the exact transaction at login.auth.near.org, which hands back a JWT carrying its bytes
   (the `fatxn` claim); fast-auth.near checks that JWT and has v1.signer sign sha256 of those bytes.
   What the browser and the server share: the settings, the wire form of a transaction, and the checks. */

export const NEAR_AUTH = {
  domain: process.env.NEXT_PUBLIC_NEAR_AUTH_DOMAIN || "login.auth.near.org",
  clientId: process.env.NEXT_PUBLIC_NEAR_AUTH_CLIENT_ID || "",
  signingAudience: process.env.NEXT_PUBLIC_NEAR_AUTH_SIGNING_AUDIENCE || "auth0.jwt.fast-auth.near",
  fastAuthContract: process.env.NEXT_PUBLIC_NEAR_AUTH_CONTRACT || "fast-auth.near",
  mpcContract: process.env.NEXT_PUBLIC_NEAR_AUTH_MPC_CONTRACT || "v1.signer",
};

/** Off until the approved client id is set (NEXT_PUBLIC_NEAR_AUTH_CLIENT_ID): the nav then offers wallets only. */
export const nearAuthEnabled = () => NEAR_AUTH.clientId !== "";

/** The MPC derivation path for one sign-in (the SDK's getPath). */
export const nearAuthPath = (sub: string, domain = NEAR_AUTH.domain) => `jwt#https://${domain}/#${sub}`;
/** The guard fast-auth.near checks the JWT with (the SDK's guardId). */
export const nearAuthGuard = (domain = NEAR_AUTH.domain) => `jwt#https://${domain}/`;

/** Accounts Kibble makes, the only signers whose MPC signatures the site pays gas for. */
export const SOCIAL_SUFFIXES = [".guests.kibble.near"];

/** How the sign-in was made, for the account menu ("google-oauth2|…" is Google; the rest is email or a passkey). */
export const signInKind = (sub: string): "Google" | "email" => (sub.startsWith("google-oauth2|") ? "Google" : "email");

/* ---------- a transaction on the wire (JSON), and back ---------- */

export type WireAction =
  | { kind: "functionCall"; methodName: string; args: string /* base64 */; gas: string; deposit: string }
  | { kind: "transfer"; deposit: string }
  | { kind: "addKey"; publicKey: string; permission: "fullAccess" | { receiverId: string; methodNames: string[]; allowance: string | null } };

export type WireTx = { signerId: string; publicKey: string; nonce: string; receiverId: string; blockHash: string; actions: WireAction[] };

const ACCOUNT = /^(?=.{2,64}$)(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;
const UINT = /^\d{1,39}$/;

/** "ed25519:<base58>" to its 32 bytes, or a throw. */
export function ed25519Bytes(key: string): Uint8Array {
  const m = /^ed25519:([1-9A-HJ-NP-Za-km-z]{43,44})$/.exec(key);
  const bytes = m ? base58.decode(m[1]) : null;
  if (!bytes || bytes.length !== 32) throw new Error("Bad key");
  return bytes;
}
export const ed25519String = (bytes: Uint8Array) => `ed25519:${base58.encode(bytes)}`;

const amount = (s: unknown, max: bigint): bigint => {
  if (typeof s !== "string" || !UINT.test(s)) throw new Error("Bad amount");
  const n = BigInt(s);
  if (n > max) throw new Error("Bad amount");
  return n;
};
const U64 = 2n ** 64n - 1n;
const U128 = 2n ** 128n - 1n;

/** A wire transaction as the encoder's input (lib/guest-tx.ts transactionBytes), refusing anything malformed. */
export function txFromWire(w: WireTx): Tx {
  if (!w || typeof w !== "object") throw new Error("Bad transaction");
  if (typeof w.signerId !== "string" || !ACCOUNT.test(w.signerId) || typeof w.receiverId !== "string" || !ACCOUNT.test(w.receiverId)) throw new Error("Bad account");
  const blockHash = typeof w.blockHash === "string" ? base58.decode(w.blockHash) : null;
  if (!blockHash || blockHash.length !== 32) throw new Error("Bad block hash");
  if (!Array.isArray(w.actions) || w.actions.length < 1 || w.actions.length > 10) throw new Error("Bad actions");
  const actions = w.actions.map((a): TxAction => {
    if (a?.kind === "functionCall") {
      if (typeof a.methodName !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(a.methodName) || typeof a.args !== "string" || a.args.length > 8_000) throw new Error("Bad call");
      return { kind: "functionCall", methodName: a.methodName, args: base64.decode(a.args), gas: amount(a.gas, U64), deposit: amount(a.deposit, U128) };
    }
    if (a?.kind === "transfer") return { kind: "transfer", deposit: amount(a.deposit, U128) };
    if (a?.kind === "addKey") {
      const p = a.permission;
      if (p === "fullAccess") return { kind: "addKey", publicKey: ed25519Bytes(a.publicKey), permission: "fullAccess" };
      if (!p || typeof p.receiverId !== "string" || !ACCOUNT.test(p.receiverId) || !Array.isArray(p.methodNames) || p.methodNames.length > 20 || p.methodNames.some((m) => typeof m !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(m))) throw new Error("Bad key permission");
      return { kind: "addKey", publicKey: ed25519Bytes(a.publicKey), permission: { receiverId: p.receiverId, methodNames: p.methodNames, allowance: p.allowance === null ? null : amount(p.allowance, U128) } };
    }
    throw new Error("Bad action");
  });
  return { signerId: w.signerId, publicKey: ed25519Bytes(w.publicKey), nonce: amount(w.nonce, U64), receiverId: w.receiverId, blockHash, actions };
}

/* ---------- what the server checks before its relayer pays for an MPC signature ---------- */

/** Why the site won't pay gas to sign this one, or null. The signer must be an account Kibble made, and the
    call must go to a Kibble contract, or to the account itself (adding a key on a new device). */
export function socialTxProblem(w: WireTx): string | null {
  if (!SOCIAL_SUFFIXES.some((s) => w.signerId.endsWith(s))) return "Google sign-in signs for Kibble accounts only";
  const toSelf = w.receiverId === w.signerId;
  const toKibble = w.receiverId === "kibble.near" || w.receiverId.endsWith(".kibble.near");
  if (!toSelf && !toKibble) return "Google sign-in signs Kibble calls only";
  if (!toSelf && w.actions.some((a) => a.kind === "addKey")) return "Keys are added to your own account only";
  return null;
}

/** The claims of a JWT, unverified (fast-auth.near verifies the signature on chain; this only reads). */
export function jwtClaims(token: string): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Bad token");
  const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
  const json = new TextDecoder().decode(base64.decode(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
  const claims = JSON.parse(json) as unknown;
  if (!claims || typeof claims !== "object") throw new Error("Bad token");
  return claims as Record<string, unknown>;
}

/** The bytes a signing JWT asks v1.signer to sign (its `fatxn` claim), or null. */
export function fatxnBytes(claim: unknown): Uint8Array | null {
  const v = typeof claim === "string" ? (() => { try { return JSON.parse(claim) as unknown; } catch { return null; } })() : claim;
  if (!Array.isArray(v) || v.length === 0 || v.length > 10_000 || v.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) return null;
  return Uint8Array.from(v as number[]);
}

/** Why a signing JWT is not one for this site and this transaction, or null. */
export function signingTokenProblem(claims: Record<string, unknown>, bytes: Uint8Array, now = Date.now()): string | null {
  if (claims.iss !== `https://${NEAR_AUTH.domain}/`) return "That approval is not from NEAR Auth";
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(NEAR_AUTH.signingAudience)) return "That approval is not for signing";
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now) return "That approval has expired. Try again.";
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.includes("#") || claims.sub.length > 256) return "That approval has no user";
  const signed = fatxnBytes(claims.fatxn);
  if (!signed || signed.length !== bytes.length || signed.some((b, i) => b !== bytes[i])) return "That approval is for a different transaction";
  return null;
}

/** v1.signer's ed25519 answer (as fast-auth.near returns it) as the 64 signature bytes (the SDK's recoverEd25519). */
export function mpcEd25519Signature(result: unknown): Uint8Array {
  const r = result as { signature?: unknown; big_r?: { affine_point?: string }; s?: { scalar?: string } } | null;
  if (Array.isArray(r?.signature)) {
    const sig = Uint8Array.from(r.signature as number[]);
    if (sig.length !== 64) throw new Error("Bad MPC signature");
    return sig;
  }
  const R = r?.big_r?.affine_point;
  const S = r?.s?.scalar;
  if (typeof R !== "string" || typeof S !== "string") throw new Error("Bad MPC signature");
  const fit = (hex: string) => {
    let b = Uint8Array.from(hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);
    if (b.length === 33) b = b.subarray(1);
    if (b.length > 32) b = b.subarray(b.length - 32);
    const out = new Uint8Array(32);
    out.set(b, 32 - b.length);
    return out;
  };
  const out = new Uint8Array(64);
  out.set(fit(R), 0);
  out.set(fit(S), 32);
  return out;
}
