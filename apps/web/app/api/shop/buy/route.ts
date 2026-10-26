import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { buyFromBowl, chainCatalogue, grantPassRewards, looksOf } from "@/lib/shop";
import { buyProblem } from "@/lib/guard-rules";
import { NAME_TAKEN, forget, getPetView, nameFree } from "@/lib/near";
import { PASS, lookBySku, notSold } from "@/lib/looks";

export const runtime = "nodejs";

/* Buy a look from the pet's bowl: POST { pet, sku, arg?, token }. The owner's session is checked
   here and the contract checks the owner again, the daily cap and the bowl. Wallet purchases skip
   this route: the wallet calls buy_look itself with the price attached. The brain's key pays the gas
   from its allowance, so buys are capped per pet and per account each day, and a buy the contract
   would refuse (owned already, champions only, an empty bowl) is never sent. */
const DAY = 24 * 60 * 60 * 1000;
export async function POST(req: Request) {
  let body: { pet?: string; sku?: string; arg?: string; token?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  const pet = String(body.pet ?? ""), sku = String(body.sku ?? "");
  const look = lookBySku(sku);
  if (!validPetId(pet) || !look || notSold(look)) return NextResponse.json({ error: "No such look" }, { status: 400 });
  const arg = look.kind === "rename" ? String(body.arg ?? "").trim() : undefined;
  if (look.kind === "rename" && !/^[A-Za-z0-9 '-]{2,24}$/.test(arg ?? "")) return NextResponse.json({ error: "Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes" }, { status: 400 });
  if (look.kind === "rename" && (await nameFree(arg ?? "")) === false) return NextResponse.json({ error: NAME_TAKEN }, { status: 409 });
  try {
    await rateLimit("shop", callerIp(req), 40, 60 * 60 * 1000);
    const session = await requireOwner(body.token, pet);
    const check = async () => {
      const [catalogue, looks, petView] = await Promise.all([chainCatalogue(), looksOf(pet), getPetView(pet)]);
      if (!catalogue || !looks) return "The shop opens when the looks contract is live.";
      if (!petView) return "No such pet";
      return buyProblem(sku, catalogue[sku], looks, petView, Date.now());
    };
    // read once more before refusing: a feed a moment ago may not show in the view yet
    let problem = await check();
    if (problem) problem = await new Promise((r) => setTimeout(r, 1500)).then(() => forget(`pet:${pet}`)).then(check);
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });
    try {
      await rateLimit("shop-buy-pet", pet, 10, DAY, "That's a lot of shopping for one day. Try again tomorrow.");
      await rateLimit("shop-buy-account", session.accountId, 20, DAY, "That's a lot of shopping for one day. Try again tomorrow.");
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
    }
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
