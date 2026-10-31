import { NextResponse } from "next/server";
import { duelExists } from "@/lib/arena";
import { duelProof } from "@/lib/duel-proof";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/duel/ID/proof → everything that decided a duel, for anyone to check again: the duel as the
   arena holds it, the enclave keys it pinned before the duel (duel_signers), every signed answer and
   judge ruling kept (each the exact request, reply, signature and signed text), the settlement
   transaction, and Kibble's own check of each signing enclave's hardware attestation (NEAR AI Cloud's
   attestation needs an API key, so the result is published here). Nothing here is private: the duel
   page already shows the answers. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 0 || id > 1e9) return NextResponse.json({ error: "Bad duel id" }, { status: 400 });
  try {
    await rateLimit("duel-proof", callerIp(req), 60, 10 * 60 * 1000);
  } catch {
    return NextResponse.json({ error: "Too many requests for now. Give it a few minutes." }, { status: 429 });
  }
  // only a real duel is cached: a made-up number never writes to the store
  if (!(await duelExists(id).catch(() => false))) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  let out: Awaited<ReturnType<typeof duelProof>>;
  try { out = await duelProof(id); } catch { return NextResponse.json({ error: "NEAR or the store didn't answer just now. Try again in a moment." }, { status: 503 }); }
  if (!out) return NextResponse.json({ error: "No such duel" }, { status: 404 });
  return NextResponse.json(out, { headers: { "Cache-Control": "public, max-age=60" } });
}

