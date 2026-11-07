import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { chatMessage, CHAT_RECIPIENT, ownerSession, paidSession } from "@/lib/auth";
import { repriceAtFeed } from "@/lib/feed-tx";

export const runtime = "nodejs";

/** GET ?pet=ID → what to sign. POST {petId, signed, nonce} or {petId, txHash} → a chat session token. */
export async function GET(req: Request) {
  const petId = new URL(req.url).searchParams.get("pet") ?? "";
  const at = Date.now();
  return NextResponse.json({ message: chatMessage(petId, at), recipient: CHAT_RECIPIENT, at }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { petId?: string; signed?: { accountId: string; publicKey: string; signature: string }; nonce?: string; at?: number; txHash?: string; claimSecret?: string };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "petId is required" }, { status: 400 });
  try {
    await rateLimit("session", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  try {
    if (body.txHash) {
      const { token, messages, replay } = await paidSession(petId, String(body.txHash), typeof body.claimSecret === "string" ? body.claimSecret : undefined);
      // paidSession prices at the level after the feed, whose XP can cross a price tier: re-priced at the level before when that's fair to the pet,
      // once, when the session is first made (never on a replay of it)
      const repriced = replay ? null : await repriceAtFeed(petId, String(body.txHash)).catch(() => null);
      return NextResponse.json({ token, kind: "paid", messages: repriced ?? messages });
    }
    if (body.signed && body.nonce) {
      const token = await ownerSession(petId, body.signed, String(body.nonce), Number(body.at));
      return NextResponse.json({ token, kind: "owner" });
    }
    return NextResponse.json({ error: "Send a signed message or a payment transaction" }, { status: 400 });
  } catch (e) {
    const message = publicError(e, "Could not start a session");
    // a payment that isn't final yet is worth asking about again in a moment; anything else is refused
    return NextResponse.json({ error: message }, { status: /not final yet/i.test(message) ? 409 : 403 });
  }
}
