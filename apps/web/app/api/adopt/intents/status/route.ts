import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { settleAdoption } from "@/lib/intents-adopt";

export const runtime = "nodejs";
// a guest adoption (account, mint) runs inside this request, as in app/api/guest
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

/** GET ?depositAddress[&name] with header x-claim (the quote's secret) → 1-Click's status, and once the swap has
    landed, the adoption finished for that browser: `adopt.result` is the same shape a code adoption returns.
    A name taken since the quote answers `adopt.needName`; the payment waits, and ?name= finishes it. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const depositAddress = url.searchParams.get("depositAddress") ?? "";
  // an address as 1-Click prints it: letters, digits and a little punctuation, never a path
  if (!/^[A-Za-z0-9._:-]{2,120}$/.test(depositAddress)) return NextResponse.json({ error: "depositAddress is required" }, { status: 400 });
  const name = url.searchParams.get("name") ?? undefined;
  try {
    await rateLimit("adopt-status", callerIp(req), 600, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  try {
    return NextResponse.json(await settleAdoption(depositAddress, req.headers.get("x-claim"), name), { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Status failed") }, { status: e instanceof Error && /status: 404\b/.test(e.message) ? 404 : 502 });
  }
}
