import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { putDoc } from "@/lib/db";
import { HOURLY_STEPS, checkHunger, hourlyStep, type HourlyStep } from "@/lib/hunger";

export const runtime = "nodejs";
export const maxDuration = 120;

/* The hourly check (care log, growing up, hunger pings, odds). POST with the town clock's secret.
   The background town clock (netlify/functions/town-background.mts) calls it one step at a time
   (`?step=savings|pets|pings|odds|expire|rivals|stats`), so no request runs near the time limit; with no step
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
      const t0 = Date.now();
      try {
        const out = await hourlyStep(step as HourlyStep);
        // the control room shows when each step last ran and how it went
        await putDoc(`misc-clock-${step}`, "misc", { at: t0, step, ok: true, ms: Date.now() - t0, note: JSON.stringify(out).slice(0, 160) }).catch(() => undefined);
        return NextResponse.json(out);
      } catch (e) {
        await putDoc(`misc-clock-${step}`, "misc", { at: t0, step, ok: false, ms: Date.now() - t0, note: e instanceof Error ? e.message.slice(0, 160) : "failed" }).catch(() => undefined);
        throw e;
      }
    }
    return NextResponse.json(await checkHunger());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The check did not finish" }, { status: 500 });
  }
}
