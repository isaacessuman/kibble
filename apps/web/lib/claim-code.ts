/* A claim code binds a payment to the person who made it. The payer's browser makes a random secret
   and puts only its SHA-256 (the code) into the feed transaction as an extra `claim` argument, which
   the contract ignores. Whoever claims the payment must show the secret, and someone watching the
   chain sees only the code, so they can no longer claim a stranger's payment first. */

export type Claim = { secret: string; code: string };

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** In the browser: a fresh secret and its code. */
export async function newClaim(): Promise<Claim> {
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  const code = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  return { secret, code };
}

/** On the server: does the secret open the code written in the transaction's arguments? */
export async function claimMatches(args: { claim?: unknown }, secret: unknown): Promise<boolean> {
  if (typeof args.claim !== "string" || !/^[0-9a-f]{64}$/.test(args.claim)) return false;
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return false;
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))) === args.claim;
}

export const NO_CLAIM = "That payment has no claim code, or the code does not match. Pay again from the Kibble page, which adds one for you.";
