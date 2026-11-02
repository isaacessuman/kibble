import { NextResponse } from "next/server";
import { putDoc } from "@/lib/db";
import { safeEqual } from "@/lib/safe-equal";
import { sweepAdoptions } from "@/lib/intents-adopt";

export const runtime = "nodejs";
// a guest adoption is two transactions; a few in one run fit in this
export const maxDuration = 120;

/** POST with the town clock's secret: finish cross-chain adoptions that were paid but whose page never came back
    (lib/intents-adopt.ts sweepAdoptions). Answers counts only. */
export async function POST(req: Request) {
  const want = process.env.DAY_SECRET ?? "";
  const given = req.headers.get("x-day-secret") ?? "";
  if (!want || given.length !== want.length || !safeEqual(given, want)) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  const t0 = Date.now();
  try {
    const out = await sweepAdoptions(t0);
    await putDoc("misc-clock-adoptions", "misc", { at: t0, step: "adoptions", ok: true, ms: Date.now() - t0, note: JSON.stringify(out) }).catch(() => undefined);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The sweep did not finish" }, { status: 500 });
  }
}
