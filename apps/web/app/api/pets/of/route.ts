import { NextResponse } from "next/server";
import { getPetsOf } from "@/lib/near";
import { fromView } from "@/lib/live";

export const runtime = "nodejs";

/** GET ?account=ID → the pets that account owns. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z0-9._-]{2,64}$/.test(account)) return NextResponse.json({ error: "account is required" }, { status: 400 });
  const views = await getPetsOf(account).catch(() => null);
  if (!views) return NextResponse.json({ error: "Could not read that account's pets right now" }, { status: 503 });
  return NextResponse.json({ pets: views.map((v) => fromView(v, account)) });
}
