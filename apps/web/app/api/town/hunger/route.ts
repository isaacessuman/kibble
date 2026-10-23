import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { checkHunger } from "@/lib/hunger";

export const runtime = "nodejs";
export const maxDuration = 120;

/* The hourly check (care log, growing up, hunger pings). POST with the town clock's secret; the
   scheduled Netlify function knocks once an hour. */

const ok = (given: string | null) => {
  const want = process.env.DAY_SECRET ?? "";
  if (!want || !given || given.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
};

export async function POST(req: Request) {
  if (!ok(req.headers.get("x-day-secret"))) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  try {
    return NextResponse.json(await checkHunger());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The check did not finish" }, { status: 500 });
  }
}
