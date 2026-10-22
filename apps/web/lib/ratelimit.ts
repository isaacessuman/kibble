import "server-only";
import { createHash } from "node:crypto";
import { getDoc, putDoc } from "./db";

/* One rate limiter for every route, kept in the store so every server instance agrees.
   `scope` is what is being limited (a route), `who` is the caller (an IP, an account, a pet). */

export function callerIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-nf-client-connection-ip") || "local";
}

/** Throws a friendly error when `who` has done `scope` more than `max` times in the window. */
export async function rateLimit(scope: string, who: string, max: number, windowMs: number, message?: string) {
  if (who === "local") return;
  const bucket = Math.floor(Date.now() / windowMs);
  const key = `misc-rate-${scope}-${createHash("sha256").update(who).digest("hex").slice(0, 20)}-${bucket}`;
  const rec = (await getDoc<{ n: number }>(key).catch(() => null)) ?? { n: 0 };
  if (rec.n >= max) throw new Error(message ?? "Too many requests for now. Give it a few minutes.");
  await putDoc(key, "misc", { n: rec.n + 1 }).catch(() => undefined);
}
