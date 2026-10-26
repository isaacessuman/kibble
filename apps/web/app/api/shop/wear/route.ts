import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { chainCatalogue, looksOf, wear } from "@/lib/shop";
import { NO_CHANGE, wearProblem } from "@/lib/guard-rules";
import { getPetView } from "@/lib/near";

export const runtime = "nodejs";

const SLOTS = ["head", "neck", "face", "room", "frame", "voice", "dye"];
const DAY = 24 * 60 * 60 * 1000;

/* Wear an owned look, or clear a slot: POST { pet, slot, sku | null, token }. Free for the owner, but
   the brain's key pays the gas from its allowance: so a day's changes are capped per pet and per
   account, and a change the contract would refuse (or that changes nothing) is never sent. */
export async function POST(req: Request) {
  let body: { pet?: string; slot?: string; sku?: string | null; token?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  const pet = String(body.pet ?? ""), slot = String(body.slot ?? "");
  const sku = body.sku == null ? null : String(body.sku);
  if (!validPetId(pet) || !SLOTS.includes(slot) || (sku !== null && !/^[a-z0-9-]{2,32}$/.test(sku))) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    await rateLimit("shop-wear", callerIp(req), 120, 60 * 60 * 1000);
    const session = await requireOwner(body.token, pet);
    const check = async () => {
      const [looks, catalogue] = await Promise.all([looksOf(pet), chainCatalogue()]);
      return !looks || !catalogue ? "The shop opens when the looks contract is live." : wearProblem(looks, slot, sku, sku ? catalogue[sku] : null);
    };
    // read once more before refusing: a buy a moment ago may not show in the view yet
    let problem = await check();
    if (problem && problem !== NO_CHANGE) problem = await new Promise((r) => setTimeout(r, 1500)).then(check);
    if (problem === NO_CHANGE) return NextResponse.json({ pet: await getPetView(pet) });
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });
    try {
      await rateLimit("shop-wear-pet", pet, 20, DAY, "That's a lot of changing for one day. Try again tomorrow.");
      await rateLimit("shop-wear-account", session.accountId, 40, DAY, "That's a lot of changing for one day. Try again tomorrow.");
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
    }
    return NextResponse.json({ pet: await wear(pet, slot, sku, session.accountId) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not change that";
    const friendly = /MethodNotFound/.test(message) ? "The shop opens when the looks contract is live." : message.replace(/^.*Smart contract panicked: /, "");
    return NextResponse.json({ error: friendly }, { status: /owner/i.test(friendly) ? 403 : 409 });
  }
}
