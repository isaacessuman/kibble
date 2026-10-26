import "server-only";
import { getDoc, insertDoc } from "./db";
import { poolInfo } from "./odds";

/* The KLP price over time, for the Earn page's APR: one reading a day (the first hourly run of each UTC
   day writes it, later runs leave it). The APR is the last seven days' change in the price, scaled to a
   year; it shows only once a reading from seven days ago exists, so a new pool never shows a number
   made from a few hours of luck. */

const key = (day: string) => `misc-klp-price-${day}`;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const SCALE = 1_000_000_000n; // the price kept to 9 decimals

function priceOf(p: { value: string; total_shares: string } | null): number | null {
  if (!p) return null;
  const shares = BigInt(p.total_shares);
  return shares > 0n ? Number((BigInt(p.value) * SCALE) / shares) / Number(SCALE) : null;
}

/** The hourly clock: note today's price once. */
export async function recordKlpPrice(now = Date.now()): Promise<string> {
  const price = priceOf(await poolInfo());
  if (price === null) return "klp: no shares yet";
  const wrote = await insertDoc(key(dayOf(now)), "misc", { price, at: now }).catch(() => false);
  return wrote ? `klp: ${price.toFixed(6)}` : "klp: already noted today";
}

/** The 7-day APR (a fraction, 0.12 = 12%), or null until a reading from 7 days ago exists. */
export async function klpApr7d(now = Date.now(), current?: { value: string; total_shares: string } | null): Promise<{ apr: number; since: string } | null> {
  const since = dayOf(now - 7 * 86_400_000);
  const then = await getDoc<{ price: number }>(key(since)).catch(() => null);
  const price = priceOf(current === undefined ? await poolInfo() : current);
  if (!then?.price || price === null) return null;
  return { apr: (price / then.price - 1) * (365 / 7), since };
}
