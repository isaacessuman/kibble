import { NextResponse } from "next/server";
import { readToken, refundMessage, spendMessage } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Voice in: a short recording from the browser goes to Whisper (openai/whisper-large-v3) on NEAR AI Cloud
   and comes back as text. The text is then sent as an ordinary paid thought by the client.
   Only someone with a chat session for the pet (its owner or a paying visitor) may transcribe.
   Listening is model work too: a visitor spends one paid message on it (given back if it fails),
   and every transcription, owner or visitor, counts against a daily cap per pet. */

const BASE_URL = process.env.NEAR_AI_BASE_URL ?? "https://cloud-api.near.ai/v1";
const MAX_BYTES = 1_500_000; // about 20 seconds of opus
const PET_PER_DAY = 60;

export async function POST(req: Request) {
  // metered, and an oversized body refused from its header, before the multipart body is parsed
  if (Number(req.headers.get("content-length") ?? 0) > 2_000_000) return NextResponse.json({ error: "Keep it under twenty seconds" }, { status: 413 });
  try {
    await rateLimit("voice", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Send a form with audio, petId and token" }, { status: 400 });
  const petId = String(form.get("petId") ?? "");
  const token = String(form.get("token") ?? "");
  const audio = form.get("audio");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const session = readToken(token);
  if (!session || (session.petId !== petId && session.kind !== "account")) return NextResponse.json({ error: "Sign in or pay to talk before using the mic" }, { status: 403 });
  if (!(audio instanceof Blob) || !/^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a)|^video\/(webm|mp4)/.test(audio.type)) return NextResponse.json({ error: "Send a short audio recording" }, { status: 400 });
  if (!(audio instanceof Blob) || audio.size < 1_000) return NextResponse.json({ error: "That recording was too short" }, { status: 400 });
  if (audio.size > MAX_BYTES) return NextResponse.json({ error: "Keep it under twenty seconds" }, { status: 413 });
  try {
    // per session too: rotating IPs can't turn one paid message into unlimited transcriptions
    await rateLimit("voice-session", session.sid ?? session.accountId, 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  // owners must still own the pet; visitors spend a message. Then every session kind counts against the
  // pet's daily cap: a paid credit is off chain, so a self-fed owner could otherwise buy Whisper calls by
  // the fifty that Kibble pays for. Counted after the session checks, so nobody can use up a pet's cap
  // with a session that can't talk to it
  let cost = 1;
  let spent: Awaited<ReturnType<typeof spendMessage>> | undefined;
  try {
    spent = await spendMessage(petId, token);
    cost = spent.cost ?? 1;
    await rateLimit("voice-pet", petId, PET_PER_DAY, 24 * 60 * 60 * 1000, "That's a lot of listening for one day. Type to your pet, or try the mic again tomorrow.");
  } catch (e) {
    if (spent) await refundMessage(spent.session, cost);
    const message = e instanceof Error ? e.message : "Sign in again";
    return NextResponse.json({ error: message }, { status: /a lot of|busy/i.test(message) ? 429 : 403 });
  }
  const apiKey = process.env.NEAR_AI_API_KEY;
  if (!apiKey) {
    await refundMessage(session, cost);
    return NextResponse.json({ error: "The brain is not configured" }, { status: 500 });
  }
  const out = new FormData();
  out.append("model", "openai/whisper-large-v3");
  out.append("file", audio, audio.type.includes("wav") ? "say.wav" : audio.type.includes("mp4") ? "say.mp4" : "say.webm");
  out.append("response_format", "json");
  try {
    const r = await fetch(`${BASE_URL}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: out, signal: AbortSignal.timeout(30_000) });
    const j = (await r.json().catch(() => ({}))) as { text?: string; error?: unknown };
    if (!r.ok || typeof j.text !== "string") {
      await refundMessage(session, cost);
      return NextResponse.json({ error: "NEAR AI Cloud couldn't transcribe that. Try again." }, { status: 502 });
    }
    const text = j.text.trim().slice(0, 600);
    // nothing heard is nothing done: a visitor's message comes back (5 Nov scan)
    if (!text) {
      await refundMessage(session, cost);
      return NextResponse.json({ error: "No words came through. Hold the mic and try again." }, { status: 400 });
    }
    return NextResponse.json({ text, model: "openai/whisper-large-v3" });
  } catch {
    await refundMessage(session, cost);
    return NextResponse.json({ error: "Transcribing took too long. Try again." }, { status: 504 });
  }
}
