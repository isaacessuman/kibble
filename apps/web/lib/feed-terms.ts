import { thoughtNear, visitorMessageNear } from "./pets";

/* A visitor pays for messages at the price the pet page showed: the price at the pet's level before
   the feed. The feed itself earns XP and can lift the pet into the next brain tier, and the session
   (lib/auth.ts paidSession) is priced after it, so the visitor got fewer messages than they paid for.
   Priced at the lower of the two levels instead, but only while that price still covers the bigger
   brain's thought after the feed fee: the pet must never pay the difference (audit 27 Oct). Crossing
   into level 10 (0.003 paid, 0.003 a thought) doesn't, and keeps the price after the feed. */

/** Mirrors lib/auth.ts MAX_PAID. */
export const MAX_PAID = 50;
const yoctoOf = (near: number) => BigInt(Math.round(near * 1e6)) * 10n ** 18n;

/** A session's terms when the feed moved the pet up a price tier, or null when the price after it stands.
    `paid` is the price now, so a message takes one credit until the pet's price rises again. */
export function feedTierTerms(deposit: bigint, levelBefore: number, levelNow: number, feeBps: number): { messages: number; paid: number } | null {
  const before = visitorMessageNear(levelBefore), now = visitorMessageNear(levelNow);
  if (before >= now) return null;
  if (before * (1 - feeBps / 10_000) < thoughtNear(levelNow)) return null;
  const messages = Math.min(MAX_PAID, Number(deposit / yoctoOf(before)));
  return messages >= 1 ? { messages, paid: now } : null;
}
