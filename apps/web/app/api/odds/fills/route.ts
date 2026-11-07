import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { fillsOf } from "@/lib/odds";

export const runtime = "nodejs";

/** GET ?account=x.near → that account's trades on Kibble Odds, newest first (contract upgrade 5 on;
    { supported: false } before it, which also tells the order form whether exact-share buys exist). */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  try {
    const fills = await fillsOf(account);
    return NextResponse.json({ supported: fills !== null, fills: fills ?? [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Odds did not answer") }, { status: 502 });
  }
}
