import { adminKeyProblem } from "@/lib/admin-key";
import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { nep413Ok } from "@/lib/nep413";
import { insertDoc } from "@/lib/db";
import { near } from "@/lib/near";
import { ADMIN_RECIPIENT, codesMessage } from "@/lib/admin-message";
import { issueCodes, listCodes, revokeCode } from "@/lib/codes";
import { reviewOrders, settleReview } from "@/lib/stars";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* Adoption codes for the control room. Codes are secrets, so they are never in the page: the admin
   signs one fresh NEP-413 message with a full-access key of kibble.near ("open"), the server checks
   it on chain (full access, under five minutes old, used once) and answers with the codes and a
   30-minute token; list, issue and revoke then carry that token. */

const ADMIN = process.env.ADMIN_ACCOUNT ?? "kibble.near";
const TTL = 30 * 60_000;
const secret = () => process.env.SESSION_SECRET ?? "";
const sign = (exp: number) => createHmac("sha256", secret()).update(`admin-codes:${exp}`).digest("hex");
const tokenFor = (exp: number) => `${exp}.${sign(exp)}`;
function tokenOk(token: unknown): boolean {
  // the local development server alone takes "dev", so the section can be looked at without a wallet
  if (process.env.NODE_ENV === "development" && !process.env.NETLIFY && token === "dev") return true;
  if (typeof token !== "string" || !secret()) return false;
  const [exp, mac] = token.split(".");
  const n = Number(exp);
  if (!Number.isFinite(n) || n < Date.now() || !mac) return false;
  const want = Buffer.from(sign(n)), got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

type Body = { op?: string; at?: number; nonce?: string; signed?: { accountId: string; publicKey: string; signature: string }; token?: string; count?: number; note?: string; code?: string; order?: string; tx?: string };

export async function POST(req: Request) {
  const body = (((await req.json().catch(() => null)) ?? {}) as Body) ?? {};
  const op = String(body.op ?? "");
  try {
    if (op === "open") {
      const at = Number(body.at), signed = body.signed;
      if (!signed || signed.accountId !== ADMIN) return NextResponse.json({ error: `Sign with ${ADMIN}` }, { status: 403 });
      if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 5 * 60_000) return NextResponse.json({ error: "That signature is too old; sign again" }, { status: 403 });
      const nonce = Buffer.from(String(body.nonce ?? ""), "base64");
      if (nonce.length !== 32) return NextResponse.json({ error: "Bad nonce" }, { status: 400 });
      // the key check is an RPC: anyone can name kibble.near, so meter it before the chain is asked
      try { await rateLimit("admin", callerIp(req), 20, 60 * 60 * 1000); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
      const problem = await adminKeyProblem(signed.accountId, signed.publicKey);
      if (problem) return NextResponse.json({ error: problem }, { status: 403 });
      const ok = await nep413Ok(signed, { message: codesMessage(at), recipient: ADMIN_RECIPIENT, nonce });
      if (!ok) return NextResponse.json({ error: "The signature does not match" }, { status: 403 });
      if (!(await insertDoc(`misc-admin-codes-${nonce.toString("hex")}`, "misc", { at }).catch(() => false))) return NextResponse.json({ error: "That signature was already used" }, { status: 409 });
      if (!secret()) return NextResponse.json({ error: "SESSION_SECRET is not set" }, { status: 500 });
      return NextResponse.json({ token: tokenFor(Date.now() + TTL), codes: await listCodes() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!tokenOk(body.token)) return NextResponse.json({ error: "Sign in again to see the codes", expired: true }, { status: 403 });
    if (op === "list") return NextResponse.json({ codes: await listCodes() }, { headers: { "Cache-Control": "no-store" } });
    if (op === "issue") {
      const count = Number(body.count ?? 1);
      if (!Number.isFinite(count) || count < 1 || count > 200) return NextResponse.json({ error: "Issue 1 to 200 codes at a time" }, { status: 400 });
      const made = await issueCodes(count, typeof body.note === "string" ? body.note.trim() : undefined);
      return NextResponse.json({ made, codes: await listCodes() }, { headers: { "Cache-Control": "no-store" } });
    }
    // Stars orders a person must settle, with the same admin token (7 Nov scan)
    if (op === "stars-review") return NextResponse.json({ orders: await reviewOrders() }, { headers: { "Cache-Control": "no-store" } });
    if (op === "stars-refund" || op === "stars-delivered") {
      await settleReview(String(body.order ?? ""), op === "stars-refund" ? "refund" : "delivered", typeof body.tx === "string" ? body.tx.slice(0, 64) : undefined);
      return NextResponse.json({ orders: await reviewOrders() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (op === "revoke") {
      await revokeCode(String(body.code ?? ""));
      return NextResponse.json({ codes: await listCodes() }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Unknown op" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 160) : "Something went wrong" }, { status: 500 });
  }
}
