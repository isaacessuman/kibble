import "server-only";
import { createHash } from "node:crypto";
import { bumpDoc } from "./db";

/* One rate limiter for every route, kept in the store so every server instance agrees.
   `scope` is what is being limited (a route), `who` is the caller (an IP, an account, a pet). */

export function callerIp(req: Request) {
  // Netlify sets x-nf-client-connection-ip at the edge; x-forwarded-for can be supplied by the client
  const edge = req.headers.get("x-nf-client-connection-ip")?.trim();
  if (edge) return edge;
  const fwd = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  return fwd || (process.env.NODE_ENV === "production" ? "unknown" : "local");
}

/** Pet ids are the contract's token ids: small decimal integers. Anything else is refused before it reaches a store key or a view. */
export const validPetId = (id: unknown) => typeof id === "string" && /^\d{1,10}$/.test(id);

/** Throws a friendly error when `who` has done `scope` more than `max` times in the window. */
export async function rateLimit(scope: string, who: string, max: number, windowMs: number, message?: string) {
  if (who === "local" && process.env.NODE_ENV !== "production") return;
  const bucket = Math.floor(Date.now() / windowMs);
  const key = `misc-rate-${scope}-${createHash("sha256").update(who).digest("hex").slice(0, 20)}-${bucket}`;
  // one atomic increment: a burst of parallel requests cannot all see the old count
  // fails closed: if the store can't count, nothing that costs money or model time goes through unmetered
  const n = await bumpDoc(key, "misc", "n", 1, { max }).catch(() => undefined);
  if (n === undefined) throw new Error("Kibble is busy for a moment. Try again shortly.");
  if (n === null) throw new Error(message ?? "Too many requests for now. Give it a few minutes.");
}
