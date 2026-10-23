import { NextResponse } from "next/server";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { chatMessage, CHAT_RECIPIENT, ownerSession, paidSession } from "@/lib/auth";

export const runtime = "nodejs";

/** GET ?pet=ID → what to sign. POST {petId, signed, nonce} or {petId, txHash} → a chat session token. */
export async function GET(req: Request) {
  const petId = new URL(req.url).searchParams.get("pet") ?? "";
  return NextResponse.json({ message: chatMessage(petId), recipient: CHAT_RECIPIENT });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { petId?: string; signed?: { accountId: string; publicKey: string; signature: string }; nonce?: string; txHash?: string; claimSecret?: string };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "petId is required" }, { status: 400 });
  try {
    await rateLimit("session", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    if (body.txHash) {
      const { token, messages } = await paidSession(petId, String(body.txHash), typeof body.claimSecret === "string" ? body.claimSecret : undefined);
      return NextResponse.json({ token, kind: "paid", messages });
    }
    if (body.signed && body.nonce) {
      const token = await ownerSession(petId, body.signed, String(body.nonce));
      return NextResponse.json({ token, kind: "owner" });
    }
    return NextResponse.json({ error: "Send a signed message or a payment transaction" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not start a session" }, { status: 403 });
  }
}
