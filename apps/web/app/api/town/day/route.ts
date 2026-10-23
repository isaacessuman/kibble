import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { lastDay, runDay } from "@/lib/day";
import { sendLetters } from "@/lib/telegram";

export const runtime = "nodejs";
export const maxDuration = 120;

/* The daily round. POST with the shared secret (the scheduled Netlify function sends it once a
   day; the admin can call it by hand) runs it; GET shows the last report to anyone. */

const ok = (given: string | null) => {
  const want = process.env.DAY_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
};

export async function GET() {
  return NextResponse.json((await lastDay().catch(() => null)) ?? { at: 0, day: "", looked: 0, actions: [] });
}

export async function POST(req: Request) {
  if (!ok(req.headers.get("x-day-secret"))) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  try {
    const report = await runDay();
    // then the post: every subscribed owner gets their pets' letters for the day
    const letters = await sendLetters().catch((e) => ({ sent: 0, skipped: 0, error: e instanceof Error ? e.message : "failed" }));
    return NextResponse.json({ ...report, letters });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The round did not finish" }, { status: 500 });
  }
}
