import type { Market } from "./odds";

/* Which pets Kibble Odds holds on the pets contract, and until when (Isaac 25 Oct): a pet with an
   open riddle-of-the-day, Sunday or season market is held until that market can be settled, so its
   owner can't retire it or pass it on to throw the result. Season pets play every Sunday of their
   season, so they are held until it ends (the 25 Oct audit, option A). Duels hold nothing. */

const DAY = 86_400_000;
/** How long after a market closes its pets stay held: time for the result, the 2-hour challenge
    window and a retry; a riddle nobody settled is voided a day after its close anyway. */
export const HOLD_AFTER_CLOSE = 2 * DAY;
/** The contract refuses a hold longer than 45 days from now. */
const LONGEST = 44 * DAY;

const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);

export const holdsPets = (m: Pick<Market, "kind">) => m.kind.kind === "riddle" || m.kind.kind === "tournament" || m.kind.kind === "season";

/** When a market's pets may go free (ms), and which pets it holds. */
export function holdOf(m: Pick<Market, "kind" | "outcomes" | "close_at">, now: number): { pets: string[]; until: number } {
  const pets = m.kind.kind === "riddle" ? [m.kind.pet] : m.outcomes.filter((o) => /^\d+$/.test(o));
  return { pets, until: Math.min(ms(m.close_at) + HOLD_AFTER_CLOSE, now + LONGEST) };
}

/** The open markets whose pets should be held right now. */
export function holdingMarkets<M extends Pick<Market, "kind" | "outcomes" | "close_at" | "status">>(all: M[], now: number): M[] {
  return all.filter((m) => m.status === "open" && holdsPets(m) && ms(m.close_at) + HOLD_AFTER_CLOSE > now);
}

/** Each pet's rightful hold end (ms) from the open riddle, Sunday and season markets; pets not listed should be free. */
export function wantedHolds(all: Array<Pick<Market, "kind" | "outcomes" | "close_at" | "status">>, now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of holdingMarkets(all, now)) {
    const { pets, until } = holdOf(m, now);
    for (const id of pets) out.set(id, Math.max(out.get(id) ?? 0, until));
  }
  return out;
}

/** What the admin signs to bring the chain's holds in line: release a hold nothing needs, shorten one
    that runs past what its markets need (the season holds of 24 Oct). `current` is each pet's hold
    end on chain (ms), from market_hold_of; a hold that is already right, or shorter, is left alone. */
export function holdFixes(current: Record<string, number | null>, wanted: Map<string, number>, now: number): Array<{ pet: string; until: number | null }> {
  const fixes: Array<{ pet: string; until: number | null }> = [];
  for (const [pet, end] of Object.entries(current)) {
    if (end === null || end <= now) continue;
    const want = wanted.get(pet);
    if (want === undefined || want <= now) fixes.push({ pet, until: null });
    else if (end > want + 60_000) fixes.push({ pet, until: want });
  }
  return fixes.sort((a, b) => Number(a.pet) - Number(b.pet));
}
