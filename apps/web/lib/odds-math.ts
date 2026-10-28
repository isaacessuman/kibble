/* The market maker's maths in floating point, for drawing only: price history, candles and the
   price ladder. The contract (contracts/odds/src/lmsr.rs) does the real thing in integers; nothing
   here decides a price anyone pays. Amounts in NEAR. */

export function prices(q: number[], b: number): number[] {
  const m = Math.max(...q);
  const e = q.map((x) => Math.exp((x - m) / b));
  const s = e.reduce((a, c) => a + c, 0);
  return e.map((x) => x / s);
}
export function cost(q: number[], b: number): number {
  const m = Math.max(...q);
  return m + b * Math.log(q.reduce((a, x) => a + Math.exp((x - m) / b), 0));
}
/** Shares of `i` that `spend` NEAR buys (fees already taken off). */
export function sharesFor(q: number[], b: number, i: number, spend: number): number {
  let lo = 0, hi = spend * 50 + 10;
  const c0 = cost(q, b);
  for (let k = 0; k < 80; k++) {
    const mid = (lo + hi) / 2;
    const a = q.slice(); a[i] += mid;
    if (cost(a, b) - c0 > spend) hi = mid; else lo = mid;
  }
  return lo;
}
export function proceedsFor(q: number[], b: number, i: number, shares: number): number {
  const a = q.slice(); a[i] -= Math.min(shares, q[i]);
  return cost(q, b) - cost(a, b);
}

export type Tr = { at: number; outcome: number; buy: boolean; shares: number; near: number };
/** Every outcome's price after each logged trade, rebuilt from the share counts. */
export function history(current: number[], b: number, trades: Tr[]): Array<{ at: number; p: number[] }> {
  const q = current.slice();
  for (const t of trades) q[t.outcome] -= t.buy ? t.shares : -t.shares; // back to the start of the log
  const out = [{ at: trades[0]?.at ?? Date.now(), p: prices(q.map((x) => Math.max(0, x)), b) }];
  for (const t of trades) {
    q[t.outcome] += t.buy ? t.shares : -t.shares;
    out.push({ at: t.at, p: prices(q.map((x) => Math.max(0, x)), b) });
  }
  return out;
}

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
/** One outcome's price as candles of `bucketMs`, carrying the close forward through quiet buckets. */
export function candles(points: Array<{ at: number; p: number; v: number }>, bucketMs: number, from: number, to: number): Candle[] {
  const out: Candle[] = [];
  let last = points[0]?.p ?? 0;
  let j = 0;
  for (let t = from; t < to; t += bucketMs) {
    const c: Candle = { t, o: last, h: last, l: last, c: last, v: 0 };
    while (j < points.length && points[j].at < t + bucketMs) {
      const p = points[j].p;
      c.h = Math.max(c.h, p); c.l = Math.min(c.l, p); c.c = p; c.v += points[j].v; last = p; j++;
    }
    out.push(c);
  }
  return out;
}

export const PET_COLORS = ["#3b8cf0", "#8a6cf0", "#f08a24", "#2fb37a", "#e8566c", "#d08bd8", "#e0a24a", "#4fb6c8"];
export const yocto = (s: string | bigint) => Number(BigInt(s) / 10n ** 18n) / 1e6;
/** A market's opening tilt (upgrade 13) is stored in micro-shares, not yocto: tilt_of returns e.g.
    "4820542" for 4.82 shares. Read with yocto() it was 10^18 too small (28 Oct: every preview on a tilted
    market priced as if the odds were even). */
export const microShares = (s: string | bigint) => Number(BigInt(s)) / 1e6;
export const toYocto = (n: number) => ((BigInt(Math.round(n * 1e6)) * 10n ** 24n) / 1_000_000n).toString();
