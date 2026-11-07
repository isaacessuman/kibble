import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { requireOwner } from "@/lib/auth";
import { addEvent } from "@/lib/store";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { grantPassRewards, looksOf } from "@/lib/shop";
import { forget, getPetView } from "@/lib/near";
import { PASS, lookBySku } from "@/lib/looks";

export const runtime = "nodejs";

/* A look bought from the bowl, noted in the diary: POST { pet, sku, arg?, token } after the owner's own
   buy_look landed (signed by their wallet, or by the guest's own key through the relayer). The server
   spends nothing (28 Oct: the brain's key has no way into a bowl but a proven thought): it reads the
   chain, and only a look the pet really owns now gets a diary line (once) and, for the season pass,
   its rewards. */
export async function POST(req: Request) {
  let body: { pet?: string; sku?: string; arg?: string; token?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  const pet = String(body.pet ?? ""), sku = String(body.sku ?? "");
  const look = lookBySku(sku);
  if (!validPetId(pet) || !look) return NextResponse.json({ error: "No such look" }, { status: 400 });
  try {
    await rateLimit("shop", callerIp(req), 40, 60 * 60 * 1000);
    await requireOwner(body.token, pet);
    forget(`pet:${pet}`);
    const [looks, view] = await Promise.all([looksOf(pet), getPetView(pet)]);
    if (!view) return NextResponse.json({ error: "No such pet" }, { status: 404 });
    const arg = String(body.arg ?? "").trim();
    // a rename is not owned: it shows as the pet's name on chain
    const landed = look.kind === "rename" ? !!arg && view.name === arg : !!looks?.owned.includes(sku);
    if (!landed) return NextResponse.json({ pet: view, noted: false });
    await addEvent(pet, { kind: "level", at: Date.now(), ref: look.kind === "rename" ? `rename-${arg}` : `look-${sku}`, text: look.kind === "rename" ? `Your owner gave you a new name: ${arg}.` : `Your owner bought you ${look.name.toLowerCase()}.` }).catch(() => undefined);
    if (sku === PASS) await grantPassRewards([pet]).catch(() => undefined);
    return NextResponse.json({ pet: view, noted: true });
  } catch (e) {
    const message = publicError(e, "Could not note that");
    return NextResponse.json({ error: message }, { status: /owner|permission/i.test(message) ? 403 : 500 });
  }
}
