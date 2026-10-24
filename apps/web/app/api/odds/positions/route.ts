import { NextResponse } from "next/server";
import { positionsOf } from "@/lib/odds";

export const runtime = "nodejs";

/** GET ?account=x.near → every position that account holds, with what it's worth and what it can claim. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  try {
    return NextResponse.json({ positions: await positionsOf(account) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Odds did not answer" }, { status: 502 });
  }
}
