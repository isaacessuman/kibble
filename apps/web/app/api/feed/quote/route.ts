import { NextResponse } from "next/server";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { quote } from "@/lib/intents";
import { getPetView } from "@/lib/near";

export const runtime = "nodejs";

/** POST { petId, originAsset, amount (smallest unit), refundTo, dry? } → a 1-Click quote with a deposit address. */
export async function POST(req: Request) {
  let body: { petId?: string; originAsset?: string; amount?: string; refundTo?: string; dry?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const petId = String(body.petId ?? "");
  const originAsset = String(body.originAsset ?? "");
  const amount = String(body.amount ?? "");
  const refundTo = String(body.refundTo ?? "").trim();
  if (!petId || !originAsset || !/^\d+$/.test(amount) || !refundTo) {
    return NextResponse.json({ error: "petId, originAsset, amount and refundTo are required" }, { status: 400 });
  }
  if (!(await getPetView(petId))) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  try {
    await rateLimit("quote", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    return NextResponse.json(await quote({ petId, originAsset, amount, refundTo, dry: Boolean(body.dry) }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Quote failed" }, { status: 502 });
  }
}
