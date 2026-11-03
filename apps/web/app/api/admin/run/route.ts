import { adminKeyProblem } from "@/lib/admin-key";
import { NextResponse } from "next/server";
import { nep413Ok } from "@/lib/nep413";
import { insertDoc } from "@/lib/db";
import { near } from "@/lib/near";
import { ADMIN_RECIPIENT, adminMessage } from "@/lib/admin-message";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* The control room's "run now" buttons. The browser never holds the town clock's secret: the admin
   signs a fresh NEP-413 message with kibble.near's full-access key, naming the job and the time; the
   server checks the signature on chain, that the key is full access, that the message is under five
   minutes old and used once, then hands the job to the background town clock. */

const ADMIN = process.env.ADMIN_ACCOUNT ?? "kibble.near";
const JOBS = new Set(["hourly", "day", "tournament"]);

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { job?: string; at?: number; nonce?: string; signed?: { accountId: string; publicKey: string; signature: string } };
  const job = String(body.job ?? ""), at = Number(body.at), signed = body.signed;
  if (!JOBS.has(job)) return NextResponse.json({ error: "Unknown job" }, { status: 400 });
  if (!signed || signed.accountId !== ADMIN) return NextResponse.json({ error: `Sign with ${ADMIN}` }, { status: 403 });
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 5 * 60_000) return NextResponse.json({ error: "That signature is too old; sign again" }, { status: 403 });
  const nonce = Buffer.from(String(body.nonce ?? ""), "base64");
  if (nonce.length !== 32) return NextResponse.json({ error: "Bad nonce" }, { status: 400 });
  // the key check is an RPC: anyone can name kibble.near, so meter it before the chain is asked
  try { await rateLimit("admin", callerIp(req), 20, 60 * 60 * 1000); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const problem = await adminKeyProblem(signed.accountId, signed.publicKey);
  if (problem) return NextResponse.json({ error: problem }, { status: 403 });
  const ok = await nep413Ok(signed, { message: adminMessage(job, at), recipient: ADMIN_RECIPIENT, nonce });
  if (!ok) return NextResponse.json({ error: "The signature does not match" }, { status: 403 });
  if (!(await insertDoc(`misc-admin-run-${nonce.toString("hex")}`, "misc", { job, at }).catch(() => false))) return NextResponse.json({ error: "That signature was already used" }, { status: 409 });
  const site = process.env.URL ?? "https://playkibble.com";
  const r = await fetch(`${site}/.netlify/functions/town-background`, { method: "POST", headers: { "x-day-secret": process.env.DAY_SECRET ?? "", "Content-Type": "application/json" }, body: JSON.stringify({ job }) }).catch(() => null);
  if (!r || r.status !== 202) return NextResponse.json({ error: "The town clock did not take the job" }, { status: 502 });
  return NextResponse.json({ ok: true, job });
}
