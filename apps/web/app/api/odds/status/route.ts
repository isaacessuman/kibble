import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { status } from "@/lib/intents";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET ?depositAddress=… → where a cross-chain bet is (waiting, swapping, done, refunded). */
export async function GET(req: Request) {
  const a = new URL(req.url).searchParams.get("depositAddress") ?? "";
  if (!a || a.length > 120) return NextResponse.json({ error: "Bad deposit address" }, { status: 400 });
  // each look asks 1-Click: the page polls every few seconds while a swap runs, so the limit is generous
  try {
    await rateLimit("odds-status", callerIp(req), 600, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  try {
    return NextResponse.json(await status(a), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Status failed") }, { status: e instanceof Error && /status: 404\b/.test(e.message) ? 404 : 502 });
  }
}
