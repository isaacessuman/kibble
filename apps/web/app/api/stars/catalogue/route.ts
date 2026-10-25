import { NextResponse } from "next/server";
import { catalogue } from "@/lib/stars";

export const runtime = "nodejs";

/** GET → everything Stars can buy, priced in Stars at today's NEAR price. */
export async function GET() {
  const items = await catalogue();
  return NextResponse.json({ items, gifts: process.env.STARS_GIFTS === "1" }, { headers: { "Cache-Control": "public, max-age=300" } });
}
