import "server-only";
import { ARENA, PETS, brainForAutoAccept, getPetView, near } from "./near";
import { getDoc, putDoc } from "./db";
import { drawHold, openDuels } from "./arena";
import { marketForDuelStrict } from "./odds";
import { autoAcceptRefusal, type AutoAcceptRecord } from "./auto-accept-rules";

/* The runner's half of on-chain auto-accept (arena `auto_accept`, 31 Oct): for each open challenge whose
   challenged pet has rules that fit, ask the arena to accept on the owner's behalf. The arena checks
   everything again (rules, the owner still owning the pet, not the same owner on both sides, the pair cap)
   and locks the stake exactly as accept_duel does. The brain signs with its own auto_accept-only key (BRAIN_AUTO_ACCEPT_KEY). */

const triedKey = (duelId: number) => `misc-autoaccept-tried-${duelId}`;
const missing = (e: unknown) => /MethodNotFound|MethodResolveError|does not exist while viewing/i.test(e instanceof Error ? e.message : String(e));

/** A pet's auto-accept rules on chain, or null (also null on an arena from before auto-accept). */
export async function autoAcceptOf(petId: string): Promise<AutoAcceptRecord | null> {
  try {
    return (await near().view(ARENA, "auto_accept_of", { pet_id: petId })) as AutoAcceptRecord | null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** Accept every open challenge (up to `limit`) whose pet's rules fit; one line per duel looked at. */
export async function runAutoAccepts(o: { limit?: number } = {}): Promise<string[]> {
  const notes: string[] = [];
  const auto = brainForAutoAccept();
  if (!auto) return notes;
  let sent = 0;
  for (const d of await openDuels(100)) {
    if (sent >= (o.limit ?? 3)) break;
    if (d.status !== "open") continue;
    // a featured or Showtime duel opens its market and holds its riddle draw in the first half minute or
    // so; accepting before that would let anyone draw the riddle early and void the market. So a duel
    // under three minutes old waits, and one with a market but no hold yet is left to its own flow.
    if (Date.now() - d.created_at / 1e6 < 3 * 60_000) { notes.push(`auto-accept duel #${d.id}: waiting (new)`); continue; }
    const m = await marketForDuelStrict(d.id).catch(() => "unknown" as const);
    if (m === "unknown") { notes.push(`auto-accept duel #${d.id}: markets unreadable, next pass`); continue; }
    if (m && BigInt((await drawHold(d.id).catch(() => null)) ?? "0") < BigInt(m.close_at)) { notes.push(`auto-accept duel #${d.id}: waiting for its market's hold`); continue; }
    const rules = await autoAcceptOf(d.pet_b).catch(() => null);
    if (!rules) continue;
    const [a, b] = await Promise.all([getPetView(d.pet_a), getPetView(d.pet_b)]);
    if (!a || !b) continue;
    const pair = Number(await near().view(ARENA, "pair_duels", { pet_a: d.pet_a, pet_b: d.pet_b }).catch(() => 0));
    const why = autoAcceptRefusal(d, rules, { a: a.level, b: b.level }, pair);
    if (why) { notes.push(`auto-accept duel #${d.id}: skipped (${why})`); continue; }
    // the pets contract refuses the lock quietly (the duel just stays open), so mirror its rule first
    // (pets lock_stake_for): awake, the free bowl (the view's balance) covers the stake, and everything
    // locked at once stays under the level's stake cap
    const stake = BigInt(d.stake);
    const policy = (await near().view(PETS, "get_policy", { pet_id: d.pet_b }).catch(() => null)) as { stake_cap?: string } | null;
    const lockWhy = b.mood === "asleep" ? `${b.name} is asleep`
      : BigInt(b.balance ?? "0") < stake ? `${b.name}'s bowl can't cover the stake`
      : policy?.stake_cap && BigInt(b.locked ?? "0") + stake > BigInt(policy.stake_cap) ? `${b.name} has its level's stake cap locked already`
      : null;
    if (lockWhy) { notes.push(`auto-accept duel #${d.id}: skipped (${lockWhy})`); continue; }
    // and in case it still refuses: at most two sends, half an hour apart, then a 12-hour rest (a top-up may fix it)
    const t0 = await getDoc<{ n: number; at: number }>(triedKey(d.id)).catch(() => null);
    const tried = t0 && Date.now() - t0.at < 12 * 3_600_000 ? t0 : null;
    if (tried && tried.n >= 2) { notes.push(`auto-accept duel #${d.id}: paused after ${tried.n} tries (the stake didn't lock)`); continue; }
    if (tried && Date.now() - tried.at < 30 * 60_000) { notes.push(`auto-accept duel #${d.id}: tried ${Math.round((Date.now() - tried.at) / 60_000)} min ago, waiting`); continue; }
    try {
      await auto.call(ARENA, "auto_accept", { duel_id: d.id }, { gas: "120 Tgas" });
      // counted only once it reached the chain: a call that never got there is no try
      await putDoc(triedKey(d.id), "misc", { n: (tried?.n ?? 0) + 1, at: Date.now() }).catch(() => undefined);
      sent++;
      notes.push(`auto-accept duel #${d.id}: sent for ${rules.owner}`);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      // refused on chain (the arena's own checks) is a try too; only a call that never reached it isn't
      if (/panicked|ExecutionError|FunctionCallError|Smart contract|refused|require/i.test(m)) await putDoc(triedKey(d.id), "misc", { n: (tried?.n ?? 0) + 1, at: Date.now() }).catch(() => undefined);
      notes.push(`auto-accept duel #${d.id}: ${m.slice(0, 120)}`);
    }
  }
  return notes;
}
