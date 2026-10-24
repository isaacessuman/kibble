import { NextResponse } from "next/server";
import { status } from "@/lib/intents";

export const runtime = "nodejs";

/** GET ?depositAddress=… → where a cross-chain bet is (waiting, swapping, done, refunded). */
export async function GET(req: Request) {
  const a = new URL(req.url).searchParams.get("depositAddress") ?? "";
  if (!a || a.length > 120) return NextResponse.json({ error: "Bad deposit address" }, { status: 400 });
  try {
    return NextResponse.json(await status(a), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Status failed" }, { status: 502 });
  }
}
