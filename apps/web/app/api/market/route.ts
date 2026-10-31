import { NextResponse } from "next/server";
import { directory } from "@/lib/market";
import { swr } from "@/lib/swr";

export const runtime = "nodejs";

/* GET /api/market → the directory: every pet with its book value, listing, best offer and matching stat
   offers, plus the market contract's numbers (lib/market.ts). Public; read from chain, cached 30 s. */
export async function GET() {
  const d = await swr("api:market", 30_000, () => directory());
  return NextResponse.json(d, { headers: { "cache-control": "public, max-age=30" } });
}
