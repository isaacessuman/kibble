/* The market's split of a sale, the same as contracts/market/src/lib.rs `split` (tested against the same
   numbers): Kibble takes 5% of the premium over book value, at least 1% of the price; 1% of the price is fed
   into the pet's own bowl (if it is at least 0.001 NEAR, the pets contract's minimum feed); the seller gets
   the rest. Used for previews; the contract's own `quote` is the source of truth. */
export type MarketFees = { premium_fee_bps: number; min_fee_bps: number; bowl_bps: number };
export const DEFAULT_FEES: MarketFees = { premium_fee_bps: 500, min_fee_bps: 100, bowl_bps: 100 };
const MIN_FEED = 10n ** 21n;

export function split(price: bigint, book: bigint, f: MarketFees = DEFAULT_FEES): { fee: bigint; bowl: bigint; seller: bigint } {
  const premium = price > book ? price - book : 0n;
  let fee = (premium * BigInt(f.premium_fee_bps)) / 10_000n;
  const floor = (price * BigInt(f.min_fee_bps)) / 10_000n;
  if (floor > fee) fee = floor;
  let bowl = (price * BigInt(f.bowl_bps)) / 10_000n;
  if (bowl < MIN_FEED) bowl = 0n;
  if (fee > price - bowl) fee = price - bowl;
  return { fee, bowl, seller: price - fee - bowl };
}

/** Price as a multiple of book value (null when the pet holds nothing). */
export const priceToBook = (price: bigint, book: bigint): number | null => (book > 0n ? Number((price * 1000n) / book) / 1000 : null);
