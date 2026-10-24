import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { buyFromBowl, grantPassRewards } from "@/lib/shop";
import { PASS, lookBySku } from "@/lib/looks";

export const runtime = "nodejs";

/* Buy a look from the pet's bowl: POST { pet, sku, arg?, token }. The owner's session is checked
   here and the contract checks the owner again, the daily cap and the bowl. Wallet purchases skip
   this route: the wallet calls buy_look itself with the price attached. */
export async function POST(req: Request) {
  let body: { pet?: string; sku?: string; arg?: string; token?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  const pet = String(body.pet ?? ""), sku = String(body.sku ?? "");
  const look = lookBySku(sku);
  if (!validPetId(pet) || !look || look.kind === "reward") return NextResponse.json({ error: "No such look" }, { status: 400 });
  const arg = look.kind === "rename" ? String(body.arg ?? "").trim() : undefined;
  if (look.kind === "rename" && !/^[A-Za-z0-9 '-]{2,24}$/.test(arg ?? "")) return NextResponse.json({ error: "Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes" }, { status: 400 });
  try {
    await rateLimit("shop", callerIp(req), 40, 60 * 60 * 1000);
    const session = await requireOwner(body.token, pet);
    const view = await buyFromBowl(pet, sku, session.accountId, arg);
    await addEvent(pet, { kind: "level", at: Date.now(), text: look.kind === "rename" ? `Your owner gave you a new name: ${arg}.` : `Your owner bought you ${look.name.toLowerCase()}.` }).catch(() => undefined);
    if (sku === PASS) await grantPassRewards([pet]).catch(() => undefined);
    return NextResponse.json({ pet: view });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not buy that";
    const friendly = /MethodNotFound/.test(message) ? "The shop opens when the looks contract is live." : message.replace(/^.*Smart contract panicked: /, "");
    const status = /owner|permission/i.test(friendly) ? 403 : /kibble|asleep|cap|owned|left the shop|champions|slot/i.test(friendly) ? 409 : 500;
    return NextResponse.json({ error: friendly }, { status });
  }
}
