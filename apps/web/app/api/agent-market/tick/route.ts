import { NextResponse } from "next/server";
import { putDoc } from "@/lib/db";
import { safeEqual } from "@/lib/safe-equal";
import { agentMarketTick } from "@/lib/agent-market";

export const runtime = "nodejs";
// one hire's brief check, enclave work and submit
export const maxDuration = 120;

/** POST with the town clock's secret: pick up new NEAR Agent Market hires and deliver them (lib/agent-market.ts). */
export async function POST(req: Request) {
  const want = process.env.DAY_SECRET ?? "";
  const given = req.headers.get("x-day-secret") ?? "";
  if (!want || given.length !== want.length || !safeEqual(given, want)) return NextResponse.json({ error: "Not the town clock" }, { status: 403 });
  const t0 = Date.now();
  try {
    const out = await agentMarketTick(t0);
    await putDoc("misc-clock-agentmarket", "misc", { at: t0, step: "agent-market", ok: true, ms: Date.now() - t0, note: JSON.stringify(out).slice(0, 160) }).catch(() => undefined);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : "The pass did not finish" }, { status: 500 });
  }
}
