import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { lastDay, runDay } from "@/lib/day";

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
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The round did not finish" }, { status: 500 });
  }
}
