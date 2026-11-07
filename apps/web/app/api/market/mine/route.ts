import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { MARKET, offersBy } from "@/lib/market";
import { near } from "@/lib/near";

export const runtime = "nodejs";

/* GET /api/market/mine?account=X → that account's open offers and what the market owes it (a payment that
   bounced, kept safe). Public: both are on chain. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  try {
    const [offers, owed] = await Promise.all([offersBy(account), (near().view(MARKET, "owed_to", { account_id: account }) as Promise<string>).catch(() => "0")]);
    return NextResponse.json({ offers, owed }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The market did not answer") }, { status: 502 });
  }
}
