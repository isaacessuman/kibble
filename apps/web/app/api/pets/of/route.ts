import { NextResponse } from "next/server";
import { getPetsOf } from "@/lib/near";
import { fromView } from "@/lib/live";

export const runtime = "nodejs";

/** GET ?account=ID → the pets that account owns. */
export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!account) return NextResponse.json({ error: "account is required" }, { status: 400 });
  const views = await getPetsOf(account);
  return NextResponse.json({ pets: views.map((v) => fromView(v, account)) });
}
