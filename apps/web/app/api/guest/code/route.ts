import { NextResponse } from "next/server";
import { freeGuestCode } from "@/lib/guest";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Play as guest: one free single-use adoption code. A few per connection a day, so people on one network aren't locked out;
   the real limit is what the shelter can pay for (lib/free-codes.ts). */
export async function POST(req: Request) {
  try {
    await rateLimit("freecode", callerIp(req), 5, 24 * 60 * 60 * 1000, "That's all the free codes for this connection today. Try again tomorrow, or adopt with a wallet.");
    return NextResponse.json({ code: await freeGuestCode() });
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const known = /free pets|free codes|busy for a moment|Free codes are busy/.test(message);
    if (!known) console.error("free code", message);
    // the code store (Supabase) down or paused: say so, and point at the path that doesn't need it (12 Nov)
    if (/store is unavailable|aborted due to timeout|TimeoutError/.test(message)) return NextResponse.json({ error: "Free pets are paused for a moment. Try again shortly, or adopt with a NEAR wallet meanwhile." }, { status: 503 });
    return NextResponse.json({ error: known ? message : "Something went wrong on our side. Try again in a minute." }, { status: known ? 429 : 500 });
  }
}
