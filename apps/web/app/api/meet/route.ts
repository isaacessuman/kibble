import { NextResponse } from "next/server";
import { requireOwner, type Session } from "@/lib/auth";
import { meet, meetPlace } from "@/lib/meet";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;

/* Two pets meet on a path in the town and say one line each. The caller must own pet A, which
   pays for both thoughts (a thought's price each, lib/pets.ts THOUGHT_TIERS). One meeting per pair per hour, so a pet bumping into
   the same friend all afternoon does not drain a bowl; the second time they just nod. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { token?: string; petA?: string; petB?: string; where?: string };
  const a = String(body.petA ?? ""), b = String(body.petB ?? "");
  // one of the town's places, never free text: it is written into both pets' memories
  const where = body.where === undefined ? "the lawn" : meetPlace(body.where);
  if (!validPetId(a) || !validPetId(b)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  if (a === b) return NextResponse.json({ error: "Two different pets, please" }, { status: 400 });
  // the IP limit comes before the owner check, which is a chain view
  try {
    await rateLimit("meet-ip", callerIp(req), 40, 60 * 60 * 1000, "Slow down a little.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let s: Session;
  try { s = await requireOwner(body.token, a); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner of a pet can start a meeting" }, { status: 403 }); }
  try {
    await rateLimit("meet", s.accountId, 20, 60 * 60 * 1000, "Twenty meetings an hour is plenty.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const r = await meet(a, b, where);
    return NextResponse.json(r);
  } catch (e) {
    const message = e instanceof Error ? e.message : "They did not get a word out";
    return NextResponse.json({ error: message }, { status: /No such pet/.test(message) ? 404 : /asleep/.test(message) ? 409 : 500 });
  }
}
