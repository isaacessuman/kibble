import { NextResponse } from "next/server";
import { allTokens, tokens } from "@/lib/intents";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const all = new URL(req.url).searchParams.get("all") === "1";
    return NextResponse.json({ tokens: await (all ? allTokens() : tokens()) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not load tokens" }, { status: 502 });
  }
}
