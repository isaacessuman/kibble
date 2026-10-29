/* Small pure rules the server checks before it spends gas, model time or the house's money. Kept
   apart from the routes so they can be unit-tested (lib/guard-rules.test.ts). */

/** One person, one IP group: an IPv4 address as it is, an IPv6 address by its /64 (one home or phone
    gets a whole /64, so counting single v6 addresses would let one person look like millions). */
export function ipGroup(ip: string): string {
  const s = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  if (!s.includes(":")) return s;
  const halves = s.split("::");
  if (halves.length > 2) return s;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? Array(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  const full = [...head, ...fill, ...tail];
  return `${full.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(":")}::/64`;
}

/** Whether a retried step may run again: at most `max` attempts, each one waiting twice as long as
    the last (1, 2, 4… minutes from the failure). `waitMs` says how long until the next one may run. */
export function retryGate(attempts: number, lastAt: number, now: number, max = 3): { ok: boolean; waitMs: number; spent: boolean } {
  if (attempts >= max) return { ok: false, waitMs: 0, spent: true };
  if (attempts === 0) return { ok: true, waitMs: 0, spent: false };
  const wait = 60_000 * 2 ** (attempts - 1) - (now - lastAt);
  return wait > 0 ? { ok: false, waitMs: wait, spent: false } : { ok: true, waitMs: 0, spent: false };
}

/** What to do about a Sunday prize whose award may or may not have landed. `titlesBefore` is the
    champion's Sunday-title count read before the award was sent; the contract adds one title with
    every tournament award, so a higher count now means the prize was paid. Without both numbers
    nothing is sent again: a person checks (never pay twice). */
export type PrizeClaim = { state: "waiting" | "paying" | "paid" | "failed" | "no-prize"; at: number; titlesBefore?: number; marketId?: string };
export function prizeAction(c: PrizeClaim, titlesNow: number | null, now: number): "done" | "wait" | "mark-paid" | "pay" | "review" {
  if (c.state === "paid") return "done";
  // a send in flight (or one that just failed) gets time to land before anyone looks again
  if (now - c.at < (c.state === "paying" ? 10 : 50) * 60_000) return "wait";
  if (c.titlesBefore === undefined || titlesNow === null) return "review";
  return titlesNow > c.titlesBefore ? "mark-paid" : "pay";
}

/** What the chain says about a week's prize: the Odds market's status and its final winner (status
    "resolved" only), and the pets contract's `award_of_market` (undefined when that view isn't deployed,
    in which case the champion's title count before and now stands in for it, as `prizeAction`). */
export type PrizeChain = { status: "open" | "resolved" | "void" | null; winner: string | null; awardedTo: string | null | undefined; titlesNow: number | null };

/** The prize follows the chain (28 Oct): it goes only to the winner Kibble Odds finalized, once the
    market is final, and never twice (the contract pays once per market and says to whom). */
export function prizeStep(c: PrizeClaim, chain: PrizeChain, now: number): "done" | "wait" | "mark-paid" | "pay" | "no-prize" | "review" {
  if (c.state === "paid" || c.state === "no-prize") return "done";
  if (chain.awardedTo) return "mark-paid";
  if (chain.status === "void") return "no-prize";
  if (chain.status !== "resolved" || !chain.winner) return "wait";
  if (chain.awardedTo === null) return c.state === "paying" && now - c.at < 10 * 60_000 ? "wait" : "pay";
  // the contract can't say: never send twice, fall back on the titles
  return c.state === "waiting" ? "pay" : prizeAction(c, chain.titlesNow, now);
}

/** The duel id a create_duel transaction made, from the arena's own log in its callback ("duel 12
    open"), or null when the stake wasn't locked ("duel 12 dropped") or no such log is there.
    create_duel itself returns only whether the lock worked, not the id. */
export function duelIdFromOutcome(outcome: unknown): { id: number | null; dropped: boolean } {
  const o = outcome as { receipts_outcome?: Array<{ outcome?: { logs?: string[] } }> } | null | undefined;
  for (const r of o?.receipts_outcome ?? []) {
    for (const line of r.outcome?.logs ?? []) {
      const m = /^duel (\d+) (open|dropped)\b/.exec(line);
      if (m) return m[2] === "open" ? { id: Number(m[1]), dropped: false } : { id: null, dropped: true };
    }
  }
  return { id: null, dropped: false };
}

/** A Stars order that needs a person: one marked for review, or one paid more than five minutes ago
    whose delivery never finished (the webhook died part way). */
export const STALE_PAID_MS = 5 * 60_000;
export function orderNeedsReview(o: { status: string; at: number; paidAt?: number }, now: number): boolean {
  return o.status === "review" || (o.status === "paid" && now - (o.paidAt ?? o.at) > STALE_PAID_MS);
}

// ------------------------------------------------------------------ looks (the pets contract's own checks, read first)

export type LooksNow = { owned: string[]; worn: Partial<Record<string, string>>; titles: number };
export type ChainLookLite = { kind: string; slot: string | null; price: string; until: string | null; champions_only: boolean };
export type BowlNow = { mood: string; balance: string };

/** Why paying `price` from the bowl would be refused, or null. The daily cap is left to the contract:
    the view can't tell whether today's spending has rolled over yet, and a wrong guess would refuse a fair buy. */
export function bowlProblem(pet: BowlNow, price: bigint): string | null {
  if (price <= 0n) return null;
  if (pet.mood === "asleep" || BigInt(pet.balance) === 0n) return "Pet is asleep";
  if (BigInt(pet.balance) < price) return "Not enough kibble in the bowl for that";
  return null;
}

/** A call that would change nothing: the route answers with the pet as it is and sends no transaction
    (the shop asks to wear what a buy already put on, say), rather than refusing. */
export const NO_CHANGE = "Nothing to change";

/** Why equip_look_for would fail, NO_CHANGE when it would do nothing, or null when it can go. */
export function wearProblem(looks: LooksNow, slot: string, sku: string | null, look: ChainLookLite | null | undefined): string | null {
  if (sku === null) return looks.worn[slot] ? null : NO_CHANGE;
  if (looks.worn[slot] === sku) return NO_CHANGE;
  if (!looks.owned.includes(sku)) return "Buy it first";
  if (look && look.slot !== slot) return "That look goes in another slot";
  return null;
}

/** Why buy_look_for would fail, or null when it can go. `now` in ms; `until` on chain is in ns. */
export function buyProblem(sku: string, look: ChainLookLite | null | undefined, looks: LooksNow, pet: BowlNow, now: number): string | null {
  if (!look) return "No such look";
  if (look.kind === "reward") return "Rewards come with the season pass";
  if (look.kind === "earned") return "That look is earned, not sold";
  if (look.until && now * 1e6 >= Number(look.until)) return "That look has left the shop";
  if (look.champions_only && looks.titles < 1) return "Only for Sunday champions";
  if (look.kind !== "rename" && looks.owned.includes(sku)) return "Already owned";
  return bowlProblem(pet, BigInt(look.price));
}

/** Why dress_for would fail, NO_CHANGE when it would change nothing, or null. `items` is the classic wardrobe from the `items` view. */
export function dressProblem(worn: string[], items: Array<{ slug: string; slot: string; price: string }>, pet: BowlNow & { outfit?: string[]; wardrobe?: string[]; looks?: Array<[string, string]> }): string | null {
  const slots = new Set<string>();
  let price = 0n;
  for (const slug of worn) {
    const item = items.find((i) => i.slug === slug);
    if (!item) return "No such item";
    if (slots.has(item.slot)) return "One thing per slot: head, neck or face";
    slots.add(item.slot);
    if (!(pet.wardrobe ?? []).includes(slug)) price += BigInt(item.price);
  }
  const same = [...worn].sort().join(",") === [...(pet.outfit ?? [])].sort().join(",");
  // the same outfit again is a no-op, unless a shop look in one of its slots would come off
  if (same && !(pet.looks ?? []).some(([s]) => slots.has(s))) return NO_CHANGE;
  return bowlProblem(pet, price);
}
