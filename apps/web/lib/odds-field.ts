/* Who a market bars. The odds contract keeps at most 16 barred accounts and silently drops the rest
   (contracts/odds/src/lib.rs open_market: `barred.truncate(16)`, then adds the brain and the admin), so
   a field whose owners don't fit can't open safely: an owner past the cap could bet on their own pet. */

/** The odds contract's cap on a market's barred list. */
export const BARRED_CAP = 16;

/** The field that fits: pets in rank order, each kept while its owner is already barred or there is
    still room for one more name, so the lowest-ranked pets whose owners would add new names go first.
    Returns the kept pets' ids, in rank order. */
export function fitBarred(ranked: Array<{ id: string; owner: string }>, house: string[], cap = BARRED_CAP): string[] {
  const names = new Set(house);
  const kept: string[] = [];
  for (const p of ranked) {
    if (!names.has(p.owner)) {
      if (names.size >= cap) continue;
      names.add(p.owner);
    }
    kept.push(p.id);
  }
  return kept;
}
