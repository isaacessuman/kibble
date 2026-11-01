import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/safe-equal";
import { lastDay, runDay } from "@/lib/day";
import { sendLetters } from "@/lib/telegram";

export const runtime = "nodejs";
export const maxDuration = 120;

/* The daily round. POST with the shared secret (the scheduled Netlify function sends it once a
   day; the admin can call it by hand) runs it; GET shows the last report to anyone. */

const ok = (given: string | null) => {
  const want = process.env.DAY_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return safeEqual(given, want);
};

export async function GET() {
  return NextResponse.json((await lastDay().catch(() => null)) ?? { at: 0, day: "", looked: 0, actions: [] });
}

/* In steps (a request is cut off at about a minute): ?step=round until done, then ?step=letters until done.
   With no step, one round step then one letters step (the admin's "run now"). */
export async function POST(req: Request) {
  if (!ok(req.headers.get("x-day-secret"))) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  const step = new URL(req.url).searchParams.get("step");
  try {
    if (step === "round") return NextResponse.json(await runDay());
    // the post: every subscribed owner gets their pets' letters for the day
    if (step === "letters") return NextResponse.json(await sendLetters());
    const report = await runDay(undefined, 25_000);
    const letters = await sendLetters(20_000).catch((e) => ({ sent: 0, skipped: 0, done: false, error: e instanceof Error ? e.message : "failed" }));
    return NextResponse.json({ ...report, letters });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The round did not finish" }, { status: 500 });
  }
}
