import "server-only";
import { ARENA, brainForAutoAccept, getPetView, near } from "./near";
import { getDoc, putDoc } from "./db";
import { openDuels } from "./arena";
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
    const rules = await autoAcceptOf(d.pet_b).catch(() => null);
    if (!rules) continue;
    const [a, b] = await Promise.all([getPetView(d.pet_a), getPetView(d.pet_b)]);
    if (!a || !b) continue;
    const pair = Number(await near().view(ARENA, "pair_duels", { pet_a: d.pet_a, pet_b: d.pet_b }).catch(() => 0));
    const why = autoAcceptRefusal(d, rules, { a: a.level, b: b.level }, pair);
    if (why) { notes.push(`auto-accept duel #${d.id}: skipped (${why})`); continue; }
    // the pets contract refuses the lock quietly (the duel just stays open) when the bowl can't cover the
    // stake, so check what we can first, and never re-send a duel more than twice, half an hour apart
    if (BigInt(b.balance ?? "0") - BigInt(b.locked ?? "0") < BigInt(d.stake)) { notes.push(`auto-accept duel #${d.id}: skipped (${b.name}'s bowl can't cover the stake)`); continue; }
    const tried = await getDoc<{ n: number; at: number }>(triedKey(d.id)).catch(() => null);
    if (tried && tried.n >= 2) { notes.push(`auto-accept duel #${d.id}: gave up after ${tried.n} tries (the stake didn't lock)`); continue; }
    if (tried && Date.now() - tried.at < 30 * 60_000) { notes.push(`auto-accept duel #${d.id}: tried ${Math.round((Date.now() - tried.at) / 60_000)} min ago, waiting`); continue; }
    try {
      await putDoc(triedKey(d.id), "misc", { n: (tried?.n ?? 0) + 1, at: Date.now() });
      await auto.call(ARENA, "auto_accept", { duel_id: d.id }, { gas: "120 Tgas" });
      sent++;
      notes.push(`auto-accept duel #${d.id}: sent for ${rules.owner}`);
    } catch (e) {
      notes.push(`auto-accept duel #${d.id}: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
    }
  }
  return notes;
}
