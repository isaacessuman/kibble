import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { accountMessage, accountSession, CHAT_RECIPIENT } from "@/lib/auth";

export const runtime = "nodejs";

const ACCOUNT = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

/** GET ?account=ID → what a wallet signs once to sign in to Kibble. POST {accountId, signed, nonce, at} →
    a session for every pet that account owns (ownership is still checked on chain at every use). */
export async function GET(req: Request) {
  const accountId = new URL(req.url).searchParams.get("account") ?? "";
  if (accountId.length < 2 || accountId.length > 64 || !ACCOUNT.test(accountId)) return NextResponse.json({ error: "Bad account" }, { status: 400 });
  const at = Date.now();
  return NextResponse.json({ message: accountMessage(accountId, at), recipient: CHAT_RECIPIENT, at }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { accountId?: string; signed?: { accountId: string; publicKey: string; signature: string }; nonce?: string; at?: number };
  const accountId = String(body.accountId ?? "");
  if (!ACCOUNT.test(accountId) || !body.signed || !body.nonce) return NextResponse.json({ error: "Send the account, the signed message and its nonce" }, { status: 400 });
  try {
    await rateLimit("session", callerIp(req), 60, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  try {
    const token = await accountSession(accountId, body.signed, String(body.nonce), Number(body.at));
    return NextResponse.json({ token, kind: "account" });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Could not sign in") }, { status: 403 });
  }
}
