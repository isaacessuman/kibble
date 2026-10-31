import { NextResponse } from "next/server";
import { putDoc } from "@/lib/db";
import { safeEqual } from "@/lib/safe-equal";
import { sweepDuels } from "@/lib/duel-sweep";

export const runtime = "nodejs";
// one duel's enclave answers, judge and settle can take most of this
export const maxDuration = 120;

/** POST with the town clock's secret: run accepted duels nobody finished, announce open challenges (lib/duel-sweep.ts). */
export async function POST(req: Request) {
  const want = process.env.DAY_SECRET ?? "";
  const given = req.headers.get("x-day-secret") ?? "";
  if (!want || given.length !== want.length || !safeEqual(given, want)) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  const t0 = Date.now();
  try {
    const out = await sweepDuels(t0);
    await putDoc("misc-clock-duels", "misc", { at: t0, step: "duels", ok: true, ms: Date.now() - t0, note: JSON.stringify(out).slice(0, 160) }).catch(() => undefined);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The sweep did not finish" }, { status: 500 });
  }
}
