/* The weekly pet lottery's rules (contracts/lottery/src/lib.rs), kept pure so the page, the server, the
   browser's own proof check and pnpm verify all compute them the same way (lib/lottery-math.test.ts holds
   them against the contract's vectors). No server-only imports: the browser runs it too. */

const NS = 1_000_000_000n;
const DAY = 86_400n * NS;
export const WEEK_NS = 7n * DAY;
/** 1 Jan 1970 was a Thursday: three days on, a Monday-based week starts. */
const MONDAY_SHIFT = 3n * DAY;
/** Sales close Saturday 18:00 UTC: 5 days and 18 hours after Monday 00:00. */
const SALES_OPEN_FOR = 5n * DAY + 18n * 3_600n * NS;
/** Kibble's cut of a week's sales, fixed in the contract (FEE_BPS). */
export const FEE_BPS = 1_000n;

/** The week a time (ms) falls in. */
export const weekOf = (ms: number): number => Number((BigInt(Math.floor(ms)) * 1_000_000n + MONDAY_SHIFT) / WEEK_NS);
/** Monday 00:00 UTC of week `w`, in ms. */
export const weekStartMs = (w: number): number => Number((BigInt(w) * WEEK_NS - MONDAY_SHIFT) / 1_000_000n);
/** When week `w`'s ticket sales close (Saturday 18:00 UTC), in ms. */
export const salesCloseMs = (w: number): number => Number((BigInt(w) * WEEK_NS - MONDAY_SHIFT + SALES_OPEN_FOR) / 1_000_000n);

/** Week `w` as people call it: its ISO week number, "W45" (the Sunday markets name weeks the same way). */
export function weekLabel(w: number): string {
  const d = new Date(weekStartMs(w) + 3 * 86_400_000); // the week's Thursday decides its ISO year
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstMonday = Date.UTC(d.getUTCFullYear(), 0, 4) - ((jan4.getUTCDay() + 6) % 7) * 86_400_000;
  return `W${Math.floor((weekStartMs(w) - firstMonday) / (7 * 86_400_000)) + 1}`;
}

const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
/** The drawn pet's index among `n`: sha256(seed ‖ "lottery"), its first 8 bytes big-endian, mod n
    (the contract's `pick`). Web Crypto, so the browser checks a draw on its own. */
export async function lotteryPick(seedHex: string, n: number): Promise<number> {
  const seed = hexToBytes(seedHex);
  const tag = new TextEncoder().encode("lottery");
  const buf = new Uint8Array(seed.length + tag.length);
  buf.set(seed);
  buf.set(tag, seed.length);
  const h = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", buf));
  let x = 0n;
  for (let i = 0; i < 8; i++) x = (x << 8n) | BigInt(h[i]);
  return Number(x % BigInt(n));
}

/** What a week's draw would pay each ticket on a pet with `onPet` tickets, if drawn now: the sales less the
    fee, plus the rollover, split per ticket (the contract's `draw`). Null with no ticket on it. */
export function payoutIfDrawn(salesYocto: bigint, carryYocto: bigint, onPet: bigint): bigint | null {
  if (onPet <= 0n) return null;
  const prize = salesYocto - (salesYocto * FEE_BPS) / 10_000n + carryYocto;
  return prize / onPet;
}
/** The same for someone about to buy `buying` more on that pet at `price`: their tickets count too. */
export function payoutIfBought(salesYocto: bigint, carryYocto: bigint, onPet: bigint, buying: bigint, price: bigint): bigint {
  const sales = salesYocto + buying * price;
  return (sales - (sales * FEE_BPS) / 10_000n + carryYocto) / (onPet + buying) * buying;
}
