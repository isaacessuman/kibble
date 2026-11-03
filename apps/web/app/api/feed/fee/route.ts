import { NextResponse } from "next/server";
import { feedFeeBps } from "@/lib/feed-tx";

export const runtime = "nodejs";

/** The pets contract's feed fee (feed_fee_bps from get_config), for the feed sheet's "about X arrived" line. */
export async function GET() {
  return NextResponse.json({ bps: await feedFeeBps() }, { headers: { "Cache-Control": "public, max-age=300, s-maxage=300" } });
}
