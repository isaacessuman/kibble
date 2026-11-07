import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { putDoc } from "@/lib/db";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { quote } from "@/lib/intents";
import { getPetView } from "@/lib/near";

export const runtime = "nodejs";

/** POST { petId, originAsset, amount (smallest unit), refundTo, claim?, dry? } → a 1-Click quote with a deposit address.
    `claim` is the SHA-256 of a secret the browser keeps; only that secret later unlocks the feeder's paid messages. */
export async function POST(req: Request) {
  let body: { petId?: string; originAsset?: string; amount?: string; refundTo?: string; claim?: string; dry?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const petId = String(body.petId ?? "");
  const originAsset = String(body.originAsset ?? "");
  const amount = String(body.amount ?? "");
  const refundTo = String(body.refundTo ?? "").trim();
  if (!validPetId(petId) || !originAsset || !/^\d+$/.test(amount) || !refundTo) {
    return NextResponse.json({ error: "petId, originAsset, amount and refundTo are required" }, { status: 400 });
  }
  // counted before the pet lookup: a random id misses the view cache and costs an RPC
  try {
    await rateLimit("quote", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  const petNow = await getPetView(petId);
  if (!petNow) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  try {
    const q = await quote({ petId, originAsset, amount, refundTo, dry: Boolean(body.dry) });
    // a chain with one shared deposit address and a memo (XRP, TON): the records below and /status are keyed by
    // address, so two feeders would read each other's deposit and messages; refused as adoptions are
    if (q.depositMemo) return NextResponse.json({ error: "This chain uses a shared deposit address with a memo, which feeding doesn't support yet. Pick another coin." }, { status: 400 });
    const claim = typeof body.claim === "string" && /^[0-9a-f]{64}$/.test(body.claim) ? body.claim : undefined;
    if (q.depositAddress) await putDoc(`intents-quote-${q.depositAddress}`, "misc", { petId, claim, level: petNow.level, at: Date.now() }).catch(() => undefined);
    return NextResponse.json(q);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Quote failed") }, { status: 502 });
  }
}
