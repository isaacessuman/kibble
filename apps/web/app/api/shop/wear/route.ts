import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { wear } from "@/lib/shop";

export const runtime = "nodejs";

const SLOTS = ["head", "neck", "face", "room", "frame", "voice", "dye"];

/* Wear an owned look, or clear a slot: POST { pet, slot, sku | null, token }. Free. */
export async function POST(req: Request) {
  let body: { pet?: string; slot?: string; sku?: string | null; token?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  const pet = String(body.pet ?? ""), slot = String(body.slot ?? "");
  const sku = body.sku == null ? null : String(body.sku);
  if (!validPetId(pet) || !SLOTS.includes(slot) || (sku !== null && !/^[a-z0-9-]{2,32}$/.test(sku))) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    await rateLimit("shop-wear", callerIp(req), 120, 60 * 60 * 1000);
    const session = await requireOwner(body.token, pet);
    return NextResponse.json({ pet: await wear(pet, slot, sku, session.accountId) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not change that";
    const friendly = /MethodNotFound/.test(message) ? "The shop opens when the looks contract is live." : message.replace(/^.*Smart contract panicked: /, "");
    return NextResponse.json({ error: friendly }, { status: /owner/i.test(friendly) ? 403 : 409 });
  }
}
