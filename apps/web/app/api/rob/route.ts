import { NextResponse } from "next/server";
import { rob, robWall } from "@/lib/rob";
import { ROB_MAX_CHARS, validAccount } from "@/lib/rob-rules";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 60;

/* Rob the pet (lib/rob.ts): GET is the wall of tries, POST is one try. */
export async function GET() {
  return NextResponse.json(await robWall(), { headers: { "Cache-Control": "public, max-age=10" } });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { text?: unknown; wallet?: unknown };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length < 3) return NextResponse.json({ error: "Tell Pudding something first." }, { status: 400 });
    if (text.length > ROB_MAX_CHARS) return NextResponse.json({ error: `Keep it under ${ROB_MAX_CHARS} characters.` }, { status: 400 });
    const wallet = typeof body.wallet === "string" && body.wallet.trim() ? body.wallet.trim().toLowerCase() : null;
    if (wallet !== null && !validAccount(wallet)) return NextResponse.json({ error: "That isn't a NEAR account name." }, { status: 400 });
    await rateLimit("rob", callerIp(req), 6, 60 * 60 * 1000, "Pudding needs a rest: six tries an hour. Come back a little later.");
    return NextResponse.json(await rob(text, wallet));
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const known = /Pudding|six tries|busy for a moment|closed for a moment|enclave did not answer/.test(message);
    if (!known) console.error("rob", message);
    return NextResponse.json({ error: known ? message : "Something went wrong on our side. Try again in a minute." }, { status: known ? 429 : 500 });
  }
}
