import { NextResponse } from "next/server";
import { tokens } from "@/lib/intents";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ tokens: await tokens() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not load tokens" }, { status: 502 });
  }
}
