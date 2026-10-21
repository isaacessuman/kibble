import { NextResponse } from "next/server";
import { status } from "@/lib/intents";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const depositAddress = new URL(req.url).searchParams.get("depositAddress") ?? "";
  if (!depositAddress) return NextResponse.json({ error: "depositAddress is required" }, { status: 400 });
  try {
    return NextResponse.json(await status(depositAddress));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Status failed" }, { status: 502 });
  }
}
