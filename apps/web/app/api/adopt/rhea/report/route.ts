import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { getDoc, putDoc } from "@/lib/db";
import { claimMatches } from "@/lib/claim-code";
import { SPONSOR } from "@/lib/guest";
import { adoptKey, type AdoptQuote } from "@/lib/intents-adopt";
import { rheaReport } from "@/lib/rhea-swap";

export const runtime = "nodejs";

/** POST { id, hash } with header x-claim → the buyer's EVM transaction hash, kept on the adoption and passed to
    RHEA, which tracks the order from it. Only the quote's browser may report, and a hash once kept stays. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { id?: unknown; hash?: unknown };
  const id = String(body.id ?? ""), hash = String(body.hash ?? "");
  if (!/^rhea-[0-9a-f]{32}$/.test(id) || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return NextResponse.json({ error: "id and hash are required" }, { status: 400 });
  try {
    await rateLimit("adopt-rhea-report", callerIp(req), 60, 60 * 60_000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  const rec = await getDoc<AdoptQuote>(adoptKey(id)).catch(() => null);
  if (!rec?.rhea) return NextResponse.json({ error: "No such adoption" }, { status: 404 });
  if (!(await claimMatches({ claim: rec.claim }, req.headers.get("x-claim")))) return NextResponse.json({ error: "This payment belongs to another browser's adoption." }, { status: 403 });
  if (rec.rhea.hash && rec.rhea.hash !== hash.toLowerCase()) return NextResponse.json({ error: "This adoption already has its payment" }, { status: 409 });
  // a hash that comes after the sweep gave up on an unpaid quote opens it again: the buyer did pay
  const reopened = rec.state === "closed" && rec.error === "never paid" ? { state: undefined, error: undefined } : {};
  await putDoc(adoptKey(id), "misc", { ...rec, ...reopened, rhea: { ...rec.rhea, hash: hash.toLowerCase() } });
  try {
    await rheaReport({ sender: rec.rhea.sender, recipient: SPONSOR, hash, chainId: rec.rhea.chainId, amountIn: rec.rhea.amountIn, minOut: rec.rhea.minOut, router: rec.rhea.router, orderId: rec.rhea.orderId, depositAddress: rec.rhea.depositAddress });
  } catch (e) {
    // kept either way: the page reports again, and the status asks RHEA by its order id
    return NextResponse.json({ kept: true, reported: false, error: publicError(e, "RHEA didn't take the report; it is tried again") });
  }
  return NextResponse.json({ kept: true, reported: true });
}
