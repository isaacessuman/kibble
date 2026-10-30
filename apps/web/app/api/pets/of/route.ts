import { NextResponse } from "next/server";
import { getPetsOf } from "@/lib/near";
import { fromView } from "@/lib/live";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET ?account=ID → the pets that account owns. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "account is required" }, { status: 400 });
  // a coarse cap: each call is a chain view plus the pets' views
  try {
    await rateLimit("pets-of", callerIp(req), 300, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const views = await getPetsOf(account).catch(() => null);
  if (!views) return NextResponse.json({ error: "Could not read that account's pets right now" }, { status: 503 });
  return NextResponse.json({ pets: views.map((v) => fromView(v, account)) });
}
