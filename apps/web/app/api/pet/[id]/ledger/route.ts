import { after, NextResponse } from "next/server";
import { ledgerOf, refreshLedger } from "@/lib/ledger";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET /api/pet/ID/ledger → the pet's ledger from the chain (lib/ledger.ts): what it was fed, spent, won and
   lost, savings in and out, and who has owned it, each entry with its transaction hash. Public: all of it is
   on chain already. Refreshed hourly, and in the background when older than 15 minutes. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try {
    await rateLimit("ledger", callerIp(_req), 120, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const l = await ledgerOf(id);
  if (Date.now() - l.at > 15 * 60_000) after(() => refreshLedger().catch(() => undefined));
  return NextResponse.json(l, { headers: { "cache-control": "public, max-age=60" } });
}
