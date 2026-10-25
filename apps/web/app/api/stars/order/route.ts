import { NextResponse } from "next/server";
import { orderOf } from "@/lib/stars";

export const runtime = "nodejs";

/** GET ?id= → an order's status and what it delivered (the id is the secret; no keys are returned). */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const o = await orderOf(id).catch(() => null);
  if (!o) return NextResponse.json({ error: "No such order" }, { status: 404 });
  return NextResponse.json({ status: o.status, product: o.product, stars: o.stars, pet: o.pet ?? null, result: o.result ?? null, error: o.error ?? null }, { headers: { "Cache-Control": "no-store" } });
}
