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
    // "save half my kibble" said to the pet is an errand: the reply carries a link to run it as one (Errands, 2 Nov)
    let errandHref: string | undefined;
    if (session.kind !== "paid") {
      try {
        const { parseErrand } = await import("@/lib/errand-plan");
        const parsed = parseErrand(text, { petName: "", bowlNear: 1, jarNear: 1, pocketUsdc: 1, owner: "", isGuest: false, rate: 0.05, thoughtNear: 0.001 });
        const clear = parsed && (/^\s*(save|put|stake|cash|withdraw|swap|move|convert|top|refill|fill|feed|give|send|sit|skip)\b/i.test(text) || /\d/.test(text));
        if (clear) errandHref = `/pet/${petId}/errands?ask=${encodeURIComponent(text)}`;
      } catch { /* talk is talk */ }
    }
    return NextResponse.json({ ...result, messagesLeft: left, streakBonus, errandHref });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    // the session's fault → 403 (the client forgets its token); too much talking → 429; the pet's state → 409
    const status = /permission|used up|owner can do that|no longer owns|Sign in again/.test(message) ? 403 : /lot of talking/.test(message) ? 429 : /asleep|No such pet|Daily cap|don't have enough/.test(message) ? 409 : 500;
    // an unexpected failure is logged, not shown: its text can carry store or node internals
    if (status === 500) console.error("chat", message.slice(0, 300));
    return NextResponse.json({ error: status === 500 ? "Your pet couldn't answer just now. Try again in a moment." : message }, { status });
  }
}
