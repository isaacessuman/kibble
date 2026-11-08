import { NextResponse } from "next/server";
import { requireOwner, type Session } from "@/lib/auth";
import { think } from "@/lib/brain";
import { getPetView } from "@/lib/near";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;

/* Two pets talk for a few turns. The caller must own pet A; pet B is any awake pet.
   Every line is a real private thought, and the visiting pet pays for all of them. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; petA?: string; petB?: string; turns?: number };
  const a = String(body.petA ?? ""), b = String(body.petB ?? "");
  if (!validPetId(a) || !validPetId(b)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  if (a === b) return NextResponse.json({ error: "Pick another pet to visit" }, { status: 400 });
  // per IP as well as per account (below), and before the owner check, which is a chain view
  try {
    await rateLimit("talk-ip", callerIp(req), 30, 60 * 60 * 1000, "Slow down a little.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let s: Session;
  try { s = await requireOwner(body.token, a); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner of the visiting pet can start a visit" }, { status: 403 }); }
  try {
    await rateLimit("talk", s.accountId, 10, 60 * 60 * 1000, "Ten visits an hour is plenty. Let the pets rest.");
    // and one visit an hour to the same host, from any pet (8 Nov scan): repeated visits could flood the host's
    // diary, pushing its real history out of the published snapshot
    await rateLimit("talk-host", `${a}:${b}`, 1, 60 * 60 * 1000, "These two pets just met. Let them rest an hour.");
    await rateLimit("talk-host-any", b, 6, 60 * 60 * 1000, "That pet has had a lot of visitors this hour. Try later.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const turns = Math.min(2, Math.max(1, Number(body.turns) || 1)); // each turn is two enclave thoughts
  // the platform cuts a request off at about 60 s: every thought gets what is left of 50 s, and none starts
  // with less than 18 s, so a thought is never cut off between its diary lines and its charge (5 Nov scan)
  const until = Date.now() + 50_000;
  const [va, vb] = await Promise.all([getPetView(a), getPetView(b)]);
  if (!va || !vb) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (vb.mood === "asleep") return NextResponse.json({ error: `${vb.name} is asleep` }, { status: 409 });
  const lines: Array<{ pet: string; name: string; text: string }> = [];
  try {
    let last = `${va.name} the ${va.species} has come over to visit you. Say hello in one or two short sentences.`;
    let speaker: "a" | "b" = "b";
    for (let i = 0; i < turns * 2; i++) {
      if (until - Date.now() < 18_000) break;
      const me = speaker === "a" ? va : vb;
      const other = speaker === "a" ? vb : va;
      const r = await think(me.id, `[${other.name} says] ${last}`, a, "pet", { budgetMs: until - Date.now() }); // the visitor pays for both sides
      lines.push({ pet: me.id, name: me.name, text: r.reply });
      last = r.reply;
      speaker = speaker === "a" ? "b" : "a";
    }
  } catch (e) {
    if (lines.length === 0) {
      console.error("talk", e instanceof Error ? e.message.slice(0, 300) : e);
      return NextResponse.json({ error: "The visit didn't happen just now. Try again in a moment." }, { status: 500 });
    }
  }
  const gist = lines.map((l) => `${l.name}: ${l.text}`).join(" ").slice(0, 220);
  await Promise.all([
    addEvent(a, { kind: "job", at: Date.now(), text: `You visited ${vb.name}. ${gist}` }),
    addEvent(b, { kind: "job", at: Date.now(), text: `${va.name} came to visit. ${gist}` }),
  ]);
  return NextResponse.json({ lines, a: va.name, b: vb.name });
}
