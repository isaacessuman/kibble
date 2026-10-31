/* Auto-accept (arena, 31 Oct): an owner sets rules for a pet on chain (set_auto_accept: max_stake,
   max_level_gap, enabled; 0.01 NEAR refundable deposit) and anyone may then call auto_accept(duel_id) on a
   challenge to that pet that fits; the arena checks the rules again and locks the stake for the owner who
   set them. This is the app's half of that check, so the runner only sends calls that will pass.
   No server-only imports (tests). */

export type AutoAcceptRecord = { owner: string; max_stake: string; max_level_gap: number; enabled: boolean; deposit: string };
export type OpenDuel = { id: number; pet_a: string; pet_b: string; owner_a: string; stake: string; status: string };

/** At most this many duels between the same two pets are accepted in 7 days (arena PAIR_CAP). */
export const PAIR_CAP = 3;

/** Why the arena would refuse auto_accept on `duel`, or null when it fits the rules. */
export function autoAcceptRefusal(duel: OpenDuel, rules: AutoAcceptRecord | null, levels: { a: number; b: number }, pairDuels: number): string | null {
  if (duel.status !== "open") return "not open";
  if (!rules) return "no rules";
  if (!rules.enabled) return "rules off";
  if (rules.owner === duel.owner_a) return "the same owner on both sides";
  if (BigInt(duel.stake) > BigInt(rules.max_stake)) return "stake above the limit";
  if (Math.abs(levels.a - levels.b) > rules.max_level_gap) return "level gap above the limit";
  if (pairDuels >= PAIR_CAP) return "the pair duelled three times this week";
  return null;
}
