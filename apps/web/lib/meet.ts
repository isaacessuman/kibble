import "server-only";
import { think } from "./brain";
import { getPetView } from "./near";
import { addEvent } from "./store";
import { getDoc, putDoc } from "./db";

/* Two pets meet somewhere in the town and say one line each. Pet A pays for both thoughts
   (0.0008 NEAR each). One meeting per pair per hour; the second time they just nod. Used by the
   town (an owner walking a pet into another) and by the daily round (a lonely pet going visiting). */

export type Line = { pet: string; name: string; text: string };

export async function meet(a: string, b: string, where: string): Promise<{ lines: Line[]; repeat: boolean; a: string; b: string }> {
  const pair = [a, b].sort().join("-");
  const key = `meet-${pair}`;
  const last = await getDoc<{ at: number; lines: Line[] }>(key).catch(() => null);
  const [va, vb] = await Promise.all([getPetView(a), getPetView(b)]);
  if (!va || !vb) throw new Error("No such pet");
  if (last && Date.now() - last.at < 60 * 60 * 1000) return { lines: last.lines, repeat: true, a: va.name, b: vb.name };
  if (va.mood === "asleep") throw new Error(`${va.name} is asleep`);
  const lines: Line[] = [];
  try {
    const first = await think(a, `[You bump into ${vb.name} the ${vb.species} at ${where}${vb.mood === "asleep" ? ", who is fast asleep" : vb.mood === "hungry" ? ", who looks hungry" : ""}.] Say one short thing to ${vb.name}, in character. One sentence.`, a);
    lines.push({ pet: a, name: va.name, text: first.reply });
    if (vb.mood !== "asleep") {
      const second = await think(b, `[${va.name} says, bumping into you at ${where}] ${first.reply} (Answer in one short sentence.)`, a);
      lines.push({ pet: b, name: vb.name, text: second.reply });
    }
  } catch (e) {
    if (lines.length === 0) throw e instanceof Error ? e : new Error("They did not get a word out");
  }
  const gist = lines.map((l) => `${l.name}: ${l.text}`).join(" ").slice(0, 200);
  await Promise.all([
    addEvent(a, { kind: "job", at: Date.now(), text: `You met ${vb.name} at ${where}. ${gist}` }),
    addEvent(b, { kind: "job", at: Date.now(), text: `${va.name} bumped into you at ${where}. ${gist}` }),
    putDoc(key, "talk", { at: Date.now(), lines }),
  ]);
  return { lines, repeat: false, a: va.name, b: vb.name };
}
