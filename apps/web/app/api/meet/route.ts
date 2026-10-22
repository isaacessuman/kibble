import { NextResponse } from "next/server";
import { requireOwner, type Session } from "@/lib/auth";
import { think } from "@/lib/brain";
import { getPetView } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { getDoc, putDoc } from "@/lib/db";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Two pets meet on a path in the town and say one line each. The caller must own pet A, which
   pays for both thoughts (0.0008 NEAR each). One meeting per pair per hour, so a pet bumping into
   the same friend all afternoon does not drain a bowl; the second time they just nod. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: string; petA?: string; petB?: string; where?: string };
  const a = String(body.petA ?? ""), b = String(body.petB ?? "");
  const where = String(body.where ?? "the lawn").slice(0, 40);
  if (!validPetId(a) || !validPetId(b)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  let s: Session;
  try { s = await requireOwner(body.token, a); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner of a pet can start a meeting" }, { status: 403 }); }
  if (!b || a === b) return NextResponse.json({ error: "Two different pets, please" }, { status: 400 });
  const pair = [a, b].sort().join("-");
  const key = `meet-${pair}`;
  const last = await getDoc<{ at: number; lines: Line[] }>(key).catch(() => null);
  if (last && Date.now() - last.at < 60 * 60 * 1000) return NextResponse.json({ lines: last.lines, repeat: true });
  try {
    await rateLimit("meet", s.accountId, 20, 60 * 60 * 1000, "Twenty meetings an hour is plenty.");
    await rateLimit("meet-ip", callerIp(req), 40, 60 * 60 * 1000, "Slow down a little.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const [va, vb] = await Promise.all([getPetView(a), getPetView(b)]);
  if (!va || !vb) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (va.mood === "asleep") return NextResponse.json({ error: `${va.name} is asleep` }, { status: 409 });
  const lines: Line[] = [];
  try {
    const first = await think(a, `[You bump into ${vb.name} the ${vb.species} at ${where}${vb.mood === "asleep" ? ", who is fast asleep" : vb.mood === "hungry" ? ", who looks hungry" : ""}.] Say one short thing to ${vb.name}, in character. One sentence.`, a);
    lines.push({ pet: a, name: va.name, text: first.reply });
    if (vb.mood !== "asleep") {
      const second = await think(b, `[${va.name} says, bumping into you at ${where}] ${first.reply} (Answer in one short sentence.)`, a);
      lines.push({ pet: b, name: vb.name, text: second.reply });
    }
  } catch (e) {
    if (lines.length === 0) return NextResponse.json({ error: e instanceof Error ? e.message : "They did not get a word out" }, { status: 500 });
  }
  const gist = lines.map((l) => `${l.name}: ${l.text}`).join(" ").slice(0, 200);
  await Promise.all([
    addEvent(a, { kind: "job", at: Date.now(), text: `You met ${vb.name} at ${where}. ${gist}` }),
    addEvent(b, { kind: "job", at: Date.now(), text: `${va.name} bumped into you at ${where}. ${gist}` }),
    putDoc(key, "talk", { at: Date.now(), lines }),
  ]);
  return NextResponse.json({ lines, a: va.name, b: vb.name });
}

type Line = { pet: string; name: string; text: string };
