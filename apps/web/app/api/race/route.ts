import { NextResponse } from "next/server";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { requireOwner, type Session } from "@/lib/auth";
import { RACE_SECONDS, raceResult, runRace, startRace, todaysRiddle } from "@/lib/race";

export const runtime = "nodejs";

/** GET ?pet=ID → today's riddle and whether this pet raced already. POST {petId, token, start: true} starts
    the clock on the server; POST {petId, token, answer} → the result, timed from that start. */
export async function GET(req: Request) {
  const petId = new URL(req.url).searchParams.get("pet") ?? "";
  if (petId && !validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // a coarse cap: each call is a store read
  try {
    await rateLimit("race-get", callerIp(req), 300, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const r = todaysRiddle();
  // the riddle itself only comes with a started clock (POST start), so nobody can solve it before timing
  return NextResponse.json({ riddle: { id: r.id }, seconds: RACE_SECONDS, done: petId ? await raceResult(petId) : null });
}

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { petId?: string; token?: string; answer?: string; start?: boolean };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // counted before the owner check, which is a chain view
  try {
    await rateLimit("race", callerIp(req), 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let s: Session;
  try { s = await requireOwner(body.token, petId); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Race your own pet: sign in as its owner" }, { status: 403 }); }
  try {
    if (body.start === true) {
      // a clock started earlier (a reload) keeps running: the countdown picks up where it is
      const startedAt = await startRace(petId);
      const r = todaysRiddle();
      return NextResponse.json({ startedAt, elapsed: Math.max(0, Date.now() - startedAt), riddle: { id: r.id, text: r.text, hint: r.hint } });
    }
    return NextResponse.json(await runRace(petId, String(body.answer ?? "")));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The race failed" }, { status: 409 });
  }
}
