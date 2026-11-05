import "server-only";
import { think } from "./brain";
import { getPetView } from "./near";
import { addEvent } from "./store";
import { deleteDoc, getDoc, insertDoc, putDoc } from "./db";

/* Two pets meet somewhere in the town and say one line each. Pet A pays for both thoughts
   (a thought's price each, lib/pets.ts THOUGHT_TIERS). One meeting per pair per hour; the second time they just nod. Used by the
   town (an owner walking a pet into another) and by the daily round (a lonely pet going visiting). */

export type Line = { pet: string; name: string; text: string };

/** Where two pets can meet: the town's places (app/town PLACES, as the town names them) and the daily
    round's spots (lib/day.ts). Anything else becomes "the path": a caller's free text never reaches a
    pet's memory. */
export const MEET_PLACES = ["the diner", "the arena", "the workshop", "the market", "the shelter", "the lawn", "the path", "the fountain", "the gate", "the arena steps"] as const;
export const meetPlace = (where: unknown) => (MEET_PLACES as readonly string[]).find((p) => p === String(where ?? "").trim().toLowerCase()) ?? "the path";

export async function meet(a: string, b: string, place: string): Promise<{ lines: Line[]; repeat: boolean; a: string; b: string }> {
  const where = meetPlace(place);
  const pair = [a, b].sort().join("-");
  const key = `meet-${pair}`;
  const last = await getDoc<{ at: number; lines: Line[] }>(key).catch(() => null);
  const [va, vb] = await Promise.all([getPetView(a), getPetView(b)]);
  if (!va || !vb) throw new Error("No such pet");
  if (last && Date.now() - last.at < 60 * 60 * 1000) return { lines: last.lines, repeat: true, a: va.name, b: vb.name };
  if (va.mood === "asleep") throw new Error(`${va.name} is asleep`);
  // one meeting per pair per hour, claimed before anyone thinks: two calls at once would both charge pet A
  const hour = Math.floor(Date.now() / 3_600_000);
  const claim = `misc-meet-${pair}-${hour}`;
  if (!(await insertDoc(claim, "misc", { at: Date.now() }).catch(() => false))) {
    return { lines: last?.lines ?? [], repeat: true, a: va.name, b: vb.name };
  }
  const lines: Line[] = [];
  try {
    // both thoughts inside about 50 s, the second only with room left (the platform cuts a request off at ~60 s)
    const until = Date.now() + 50_000;
    const first = await think(a, `[You bump into ${vb.name} the ${vb.species} at ${where}${vb.mood === "asleep" ? ", who is fast asleep" : vb.mood === "hungry" ? ", who looks hungry" : ""}.] Say one short thing to ${vb.name}, in character. One sentence.`, a, "town", { budgetMs: 30_000 });
    lines.push({ pet: a, name: va.name, text: first.reply });
    if (vb.mood !== "asleep" && until - Date.now() >= 18_000) {
      const second = await think(b, `[${va.name} says, bumping into you at ${where}] ${first.reply} (Answer in one short sentence.)`, a, "pet", { budgetMs: until - Date.now() });
      lines.push({ pet: b, name: vb.name, text: second.reply });
    }
  } catch (e) {
    if (lines.length === 0) {
      // nobody said a word, so nothing was charged: the hour's claim goes back and they can meet again
      // (5 Nov scan: a failed first thought kept the pair apart for the rest of the hour)
      await deleteDoc(claim).catch(() => undefined);
      throw e instanceof Error ? e : new Error("They did not get a word out");
    }
  }
  const gist = lines.map((l) => `${l.name}: ${l.text}`).join(" ").slice(0, 200);
  await Promise.all([
    addEvent(a, { kind: "job", at: Date.now(), text: `You met ${vb.name} at ${where}. ${gist}` }),
    addEvent(b, { kind: "job", at: Date.now(), text: `${va.name} bumped into you at ${where}. ${gist}` }),
    putDoc(key, "talk", { at: Date.now(), lines }),
  ]);
  return { lines, repeat: false, a: va.name, b: vb.name };
}
