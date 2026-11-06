import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/safe-equal";
import { filmStep } from "@/lib/fight-film";

export const runtime = "nodejs";
// a step only submits renders and copies finished files; none waits on a render
export const maxDuration = 60;

/** POST with the town clock's secret: move each fight film in progress on by one step (lib/fight-film.ts). */
export async function POST(req: Request) {
  const want = process.env.DAY_SECRET ?? "";
  const given = req.headers.get("x-day-secret") ?? "";
  if (!want || given.length !== want.length || !safeEqual(given, want)) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  try {
    return NextResponse.json({ notes: await filmStep() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The film step did not finish" }, { status: 500 });
  }
}
