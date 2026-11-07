import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { publicError } from "@/lib/public-error";
import { insertDoc } from "@/lib/db";
import { SPONSOR, sponsorTakesWnear } from "@/lib/guest";
import { adoptKey, priceForAdoption, type AdoptQuote } from "@/lib/intents-adopt";
import { adoptPreflight, type AdoptBody } from "@/lib/adopt-preflight";
import { RHEA_CHAINS, rheaEnabled, rheaSwapFor } from "@/lib/rhea-swap";

export const runtime = "nodejs";
// two RHEA quotes and a build, each up to 15 s
export const maxDuration = 60;

/** GET → the chains offered through RHEA (none while it is off). */
export function GET() {
  return NextResponse.json({ chains: rheaEnabled() ? RHEA_CHAINS : [] });
}

/** POST { name, nick?, petsKey?, arenaKey?, ownerAccount?, claim, chainId, sender } → the EVM transaction the buyer's
    wallet sends (native coin, to RHEA's router), and the id its status is asked by. The same adoption checks and
    the same record as a 1-Click adoption (app/api/adopt/intents/quote), paid to the sponsor; `sender` is the
    buyer's EVM address, where RHEA refunds a swap that fails. */
export async function POST(req: Request) {
  if (!rheaEnabled()) return NextResponse.json({ error: "Paying through RHEA isn't switched on yet" }, { status: 404 });
  const body = ((await req.json().catch(() => null)) ?? {}) as AdoptBody & { chainId?: unknown; sender?: unknown };
  const chainId = Number(body.chainId);
  const sender = String(body.sender ?? "");
  if (!RHEA_CHAINS.some((c) => c.chainId === chainId)) return NextResponse.json({ error: "Pick one of the chains offered" }, { status: 400 });
  if (!/^0x[0-9a-fA-F]{40}$/.test(sender)) return NextResponse.json({ error: "Connect an EVM wallet first" }, { status: 400 });
  const ok = await adoptPreflight(req, body);
  if (ok instanceof NextResponse) return ok;
  if ((await sponsorTakesWnear()) !== true) return NextResponse.json({ error: "Adopting from another chain is paused for a moment. Choose another way, or try again soon." }, { status: 503 });
  try {
    const { price, need } = await priceForAdoption(!ok.ownerAccount);
    const b = await rheaSwapFor(chainId, need, sender, SPONSOR);
    const id = `rhea-${createHash("sha256").update(`${b.router}:${b.orderId}`).digest("hex").slice(0, 32)}`;
    const rec: AdoptQuote = { name: ok.name, nick: ok.ownerAccount ? undefined : ok.nick, accountId: ok.accountId, petsKey: ok.petsKey, arenaKey: ok.arenaKey, ownerAccount: ok.ownerAccount, claim: ok.claim, at: Date.now(), need: need.toString(), rhea: { chainId, sender: sender.toLowerCase(), orderId: b.orderId, router: b.router, minOut: b.minOut, amountIn: b.amountIn, depositAddress: b.depositAddress } };
    if (!(await insertDoc(adoptKey(id), "misc", rec))) return NextResponse.json({ error: "RHEA gave out an order that is already in use. Try again." }, { status: 502 });
    return NextResponse.json({ id, tx: { chainId: b.chainId, to: b.to, data: b.data, value: b.value, gasLimit: b.gasLimit }, amountIn: b.amountIn, minOut: b.minOut, need: need.toString(), mintFee: price.mintFee.toString(), minFood: price.minFood.toString(), accountId: ok.ownerAccount ?? ok.accountId });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "RHEA's quote failed. Try again in a moment.") }, { status: 502 });
  }
}
