import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { HOURLY_STEPS, checkHunger, hourlyStep, type HourlyStep } from "@/lib/hunger";

export const runtime = "nodejs";
export const maxDuration = 120;

/* The hourly check (care log, growing up, hunger pings, odds). POST with the town clock's secret.
   The background town clock (netlify/functions/town-background.mts) calls it one step at a time
   (`?step=savings|pets|pings|odds|expire`), so no request runs near the time limit; with no step
   it runs them all, for the admin button. */

const ok = (given: string | null) => {
  const want = process.env.DAY_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
};

export async function POST(req: Request) {
  if (!ok(req.headers.get("x-day-secret"))) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  try {
    const step = new URL(req.url).searchParams.get("step");
    if (step) {
      if (!(HOURLY_STEPS as readonly string[]).includes(step)) return NextResponse.json({ error: "Unknown step" }, { status: 400 });
      return NextResponse.json(await hourlyStep(step as HourlyStep));
    }
    return NextResponse.json(await checkHunger());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The check did not finish" }, { status: 500 });
  }
}
