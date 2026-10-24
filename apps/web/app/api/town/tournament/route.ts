import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { lastTournament, runTournament, tournamentStep } from "@/lib/tournament";

export const runtime = "nodejs";
export const maxDuration = 180;

/* The Sunday tournament. POST with the shared secret runs this week's (the scheduled Netlify
   function does it on Sundays; `?force=1` reruns); GET shows the latest to anyone. */
const ok = (given: string | null) => {
  const want = process.env.DAY_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
};

export async function GET() {
  return NextResponse.json((await lastTournament().catch(() => null)) ?? null);
}

export async function POST(req: Request) {
  if (!ok(req.headers.get("x-day-secret"))) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  const url = new URL(req.url);
  const force = url.searchParams.get("force") === "1";
  try {
    // the background town clock plays it a few matches per request until `done`
    if (url.searchParams.get("step") === "1") {
      const s = await tournamentStep(force);
      return NextResponse.json({ done: s.done, busy: s.busy ?? false, played: s.played, matches: s.t.matches.length, champion: s.t.champion });
    }
    return NextResponse.json(await runTournament(force));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The tournament did not finish" }, { status: 500 });
  }
}
