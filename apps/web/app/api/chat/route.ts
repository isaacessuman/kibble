import { NextResponse } from "next/server";
import { payStreakBonus } from "@/lib/week";
import { think } from "@/lib/brain";
import { refundMessage, spendMessage } from "@/lib/auth";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;

/** POST { petId, text, token } → the pet's reply, the on-chain charge, and the TEE receipt.
    The token is a chat session: the owner's, or a visitor's paid one (see /api/chat/session). */
export async function POST(req: Request) {
  let body: { petId?: string; text?: string; token?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with petId and text" }, { status: 400 });
  }
  const petId = String(body.petId ?? "").trim();
  if (petId && !validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const text = String(body.text ?? "").trim().slice(0, 600);
  if (!petId || !text) return NextResponse.json({ error: "petId and text are required" }, { status: 400 });
  try {
    const spent = await spendMessage(petId, body.token);
    const { left, session } = spent;
    const cost = spent.cost ?? 1;
    const said = session.kind === "paid" ? `[A visitor who paid to talk, not your owner, says] ${text}` : text;
    // a thought that fails was not charged on chain: the visitor's message is given back
    const result = await think(petId, said, petId, session.kind === "paid" ? "visitor" : "owner").catch(async (e: unknown) => {
      await refundMessage(session, cost);
      throw e;
    });
    // an unproven reply was free for the pet, so it is free for the visitor too
    if (!result.proven) await refundMessage(session, cost).catch(() => undefined);
    // three days running: the pet earns a little XP, once per milestone
    const streakBonus = session.kind === "owner" || session.kind === "account" ? await payStreakBonus(petId).catch(() => 0) : 0;
    return NextResponse.json({ ...result, messagesLeft: left, streakBonus });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /permission|used up/.test(message) ? 403 : /asleep|No such pet|Daily cap/.test(message) ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
