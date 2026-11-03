import { adminKeyProblem } from "@/lib/admin-key";
import { NextResponse } from "next/server";
import { nep413Ok } from "@/lib/nep413";
import { insertDoc } from "@/lib/db";
import { ADMIN_RECIPIENT, prizeMessage } from "@/lib/admin-message";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { setSundayPrize, sundayPrize, validPrize } from "@/lib/prize-config";

export const runtime = "nodejs";

/* The Sunday prize, set from the control room (Isaac, 1 Nov): XP only ("0") or a NEAR prize up to the
   contract's cap. The admin signs a fresh NEP-413 message naming the amount and the time with
   kibble.near's full-access key; the server checks it on chain, under five minutes old and used once,
   like the "run now" buttons (app/api/admin/run). */

const ADMIN = process.env.ADMIN_ACCOUNT ?? "kibble.near";

export async function GET() {
  return NextResponse.json({ yocto: await sundayPrize() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { yocto?: string; at?: number; nonce?: string; signed?: { accountId: string; publicKey: string; signature: string } };
  const yocto = String(body.yocto ?? ""), at = Number(body.at), signed = body.signed;
  if (!validPrize(yocto)) return NextResponse.json({ error: "The prize is 0 to 0.05 NEAR, in steps of 0.001" }, { status: 400 });
  if (!signed || signed.accountId !== ADMIN) return NextResponse.json({ error: `Sign with ${ADMIN}` }, { status: 403 });
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 5 * 60_000) return NextResponse.json({ error: "That signature is too old; sign again" }, { status: 403 });
  const nonce = Buffer.from(String(body.nonce ?? ""), "base64");
  if (nonce.length !== 32) return NextResponse.json({ error: "Bad nonce" }, { status: 400 });
  // the key check is an RPC: anyone can name kibble.near, so meter it before the chain is asked
  try { await rateLimit("admin", callerIp(req), 20, 60 * 60 * 1000); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const problem = await adminKeyProblem(signed.accountId, signed.publicKey);
  if (problem) return NextResponse.json({ error: problem }, { status: 403 });
  if (!(await nep413Ok(signed, { message: prizeMessage(yocto, at), recipient: ADMIN_RECIPIENT, nonce }))) return NextResponse.json({ error: "The signature does not match" }, { status: 403 });
  if (!(await insertDoc(`misc-admin-prize-${nonce.toString("hex")}`, "misc", { yocto, at }).catch(() => false))) return NextResponse.json({ error: "That signature was already used" }, { status: 409 });
  await setSundayPrize(yocto, signed.accountId);
  return NextResponse.json({ ok: true, yocto });
}
