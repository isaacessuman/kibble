import { after, NextResponse } from "next/server";
import { payStreakBonus } from "@/lib/week";
import { think } from "@/lib/brain";
import { refundMessage, spendMessage } from "@/lib/auth";
import { validPetId } from "@/lib/ratelimit";
import { SEALED_TEXT, isSealed } from "@/lib/sealed-crypto";

export const runtime = "nodejs";
// several enclave thoughts can run in one call; the platform default would cut them off mid-way
export const maxDuration = 120;
/** The platform cuts a web request off at about 60 s whatever maxDuration says: the thought (the wait for
    the pet, the enclave, its signature, the charge) is kept inside this (5 Nov scan). */
const THOUGHT_BUDGET_MS = 45_000;

/** POST { petId, text, token } → the pet's reply, the on-chain charge, and the TEE receipt.
    The token is a chat session: the owner's, or a visitor's paid one (see /api/chat/session). */
export async function POST(req: Request) {
  let body: { petId?: string; text?: string; token?: string; sealed?: { message?: unknown; clientKey?: unknown; modelKey?: unknown } };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with petId and text" }, { status: 400 });
  }
  const petId = String(body.petId ?? "").trim();
  if (petId && !validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // a sealed turn (10 Nov) carries the owner's words encrypted to the enclave, never in plain text
  const sb = body.sealed;
  const sealed = sb ? { message: sb.message, clientKey: sb.clientKey, modelKey: sb.modelKey } : null;
  if (sealed && !(isSealed(sealed.message, 4_000) && typeof sealed.clientKey === "string" && /^04[0-9a-f]{128}$/i.test(sealed.clientKey) && typeof sealed.modelKey === "string" && /^(04)?[0-9a-f]{128}$/i.test(sealed.modelKey))) return NextResponse.json({ error: "That sealed message isn't in the right form." }, { status: 400 });
  const text = sealed ? SEALED_TEXT : String(body.text ?? "").trim().slice(0, 600);
  if (!petId || !text) return NextResponse.json({ error: "petId and text are required" }, { status: 400 });
  try {
    const spent = await spendMessage(petId, body.token);
    const { session } = spent;
    const left = spent.left;
    const cost = spent.cost ?? 1;
    if (sealed && session.kind === "paid") {
      await refundMessage(session, spent.cost ?? 1).catch(() => undefined);
      return NextResponse.json({ error: "Only the owner can use a sealed chat." }, { status: 403 });
    }
    const said = session.kind === "paid" ? `[A visitor who paid to talk, not your owner, says] ${text}` : text;
    // A visitor's credit is taken up front (spendMessage, atomic) and given back on every path that wasn't
    // charged. (5 Nov scan: giving it back first and taking it after the charge let a second request in the gap
    // keep a credit the pet had paid for; the thought now ends well inside the request, so a kill is rare.)
    const reserved = session.kind === "paid";
    // a thought that fails was not charged on chain: a held message is given back
    const result = await think(petId, said, petId, session.kind === "paid" ? "visitor" : "owner", { budgetMs: THOUGHT_BUDGET_MS, ...(sealed ? { sealed: sealed as { message: string; clientKey: string; modelKey: string } } : {}) }).catch(async (e: unknown) => {
      if (reserved) await refundMessage(session, cost);
      throw e;
    });
    // an unproven reply was free for the pet, so it is free for the visitor too
    if (!result.proven && reserved) await refundMessage(session, cost).catch(() => undefined);
    // three days running: the pet earns a little XP, once per milestone
    // the streak bonus (an XP transaction) gets at most 4 s here, then finishes after the reply is sent (8 Nov
    // scan): awaited in full it could push the reply past the platform's cut-off after the pet had paid
    const bonus = session.kind === "owner" || session.kind === "account" ? payStreakBonus(petId).catch(() => 0) : Promise.resolve(0);
    const streakBonus = await Promise.race([bonus, new Promise<number>((ok) => setTimeout(() => ok(0), 4_000))]);
    after(() => bonus.then(() => undefined));
    // "save half my kibble" said to the pet is an errand: the reply carries a link to run it as one (Errands, 2 Nov)
    let errandHref: string | undefined;
    if (session.kind !== "paid" && !sealed) {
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
