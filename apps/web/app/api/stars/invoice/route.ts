import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { checkInitData } from "@/lib/tg-auth";
import { requireOwner } from "@/lib/auth";
import { rateLimit, validPetId } from "@/lib/ratelimit";
import { invoiceLink, newOrder, productOf, refreshAdoptCost } from "@/lib/stars";

export const runtime = "nodejs";

/* A Stars invoice for the Mini App: POST { initData, product, pet?, token?, arg?, nick?, name?, petsKey?, arenaKey? }
   → { order, link, stars }. Telegram's signed initData says who pays; a look also needs the pet owner's
   session token (food can go to any pet). The app opens `link` with Telegram.WebApp.openInvoice. */
type Body = { initData?: string; product?: string; pet?: string; token?: string; arg?: string; nick?: string; name?: string; petsKey?: string; arenaKey?: string };

export async function POST(req: Request) {
  const body = (((await req.json().catch(() => null)) ?? {}) as Body) ?? {};
  const user = checkInitData(body.initData ?? "");
  if (!user) return NextResponse.json({ error: "Open Kibble inside Telegram to pay with Stars" }, { status: 401 });
  await refreshAdoptCost();
  const p = productOf(String(body.product ?? ""));
  if (!p) return NextResponse.json({ error: "That isn't for sale" }, { status: 400 });
  const pet = body.pet ? String(body.pet) : undefined;
  if (p.kind !== "adopt" && (!pet || !validPetId(pet))) return NextResponse.json({ error: "Which pet?" }, { status: 400 });
  try {
    await rateLimit("stars", `tg-${user.id}`, 30, 60 * 60 * 1000);
    if (p.kind === "look") await requireOwner(body.token, pet!);
    const order = await newOrder(user.id, p.id, {
      pet: p.kind === "adopt" ? undefined : pet,
      arg: body.arg,
      adopt: p.kind === "adopt" ? { nick: String(body.nick ?? ""), name: String(body.name ?? ""), petsKey: String(body.petsKey ?? ""), arenaKey: String(body.arenaKey ?? "") } : undefined,
    });
    return NextResponse.json({ order: order.id, link: await invoiceLink(order), stars: order.stars });
  } catch (e) {
    const message = publicError(e, "Could not make the invoice");
    return NextResponse.json({ error: message }, { status: /owner/i.test(message) ? 403 : /paused|soon/.test(message) ? 503 : 400 });
  }
}
