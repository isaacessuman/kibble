import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { insertDoc } from "@/lib/db";
import { quote } from "@/lib/intents";
import { sponsorTakesWnear } from "@/lib/guest";
import { ADOPT_FEE_BPS, adoptKey, adoptionDelivery, priceForAdoption, type AdoptQuote } from "@/lib/intents-adopt";
import { adoptPreflight } from "@/lib/adopt-preflight";

export const runtime = "nodejs";
// a 1-Click quote can take its 15 s, after a few RPC views
export const maxDuration = 30;


/** POST { name, nick?, petsKey?, arenaKey?, ownerAccount?, originAsset, refundTo, claim, dry? } → a 1-Click quote
    that pays the adoption to the sponsor. With ownerAccount the pet is minted to that NEAR account; without it a
    guest account <nick>.guests.kibble.near is made with the browser's two public keys, as a code adoption does.
    `claim` is the SHA-256 of a secret the browser keeps; only that secret later finishes the adoption. */
export async function POST(req: Request) {
  let body: { name?: string; nick?: string; petsKey?: string; arenaKey?: string; ownerAccount?: string; originAsset?: string; refundTo?: string; claim?: string; dry?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  const originAsset = String(body.originAsset ?? "");
  const refundTo = String(body.refundTo ?? "").trim();
  const dry = Boolean(body.dry);
  if (!originAsset || originAsset.length > 200 || !refundTo) return NextResponse.json({ error: "originAsset and refundTo are required" }, { status: 400 });
  // an address on any chain 1-Click serves (hex, base58, bech32, a NEAR or TON name, an XRP/Stellar key); 1-Click
  // checks it against the chain too and refuses a wrong one before any address is given
  if (!/^[A-Za-z0-9._:-]{2,128}$/.test(refundTo)) return NextResponse.json({ error: "That refund address doesn't look like an address" }, { status: 400 });
  const ok = await adoptPreflight(req, body);
  if (ok instanceof NextResponse) return ok;
  const { name, nick, claim, ownerAccount, accountId } = ok;
  // the sponsor must be able to receive wNEAR, or 1-Click's delivery would fail: no address is given out until it can
  if (!dry && (await sponsorTakesWnear()) !== true) return NextResponse.json({ error: "Adopting from another chain is paused for a moment. Choose another way, or try again soon." }, { status: 503 });
  try {
    const { price, need } = await priceForAdoption(!ownerAccount);
    const q = await quote({ originAsset, amount: need.toString(), refundTo, dry, to: adoptionDelivery() });
    // the swap must bring the whole adoption after every fee, or no address is given out
    if (!/^\d+$/.test(q.amountOut) || BigInt(q.amountOut) < need) return NextResponse.json({ error: "1-Click's quote wouldn't cover the whole adoption after fees. Try another coin." }, { status: 502 });
    if (q.depositAddress) {
      // a chain that shares one deposit address between buyers and tells them apart by a memo (Stellar, TON, XRP)
      // would let two adoptions share a record: not offered until the record is keyed by the memo too
      if (q.depositMemo) return NextResponse.json({ error: "This chain uses a shared deposit address with a memo, which adoptions don't support yet. Pick USDC on Base or Solana, or another coin without a memo." }, { status: 400 });
      const rec: AdoptQuote = { name, nick: ownerAccount ? undefined : nick, accountId, petsKey: ownerAccount ? undefined : body.petsKey, arenaKey: ownerAccount ? undefined : body.arenaKey, ownerAccount, claim, at: Date.now(), need: need.toString() };
      // a record is never replaced: a deposit address 1-Click handed out before keeps its first buyer
      if (!(await insertDoc(adoptKey(q.depositAddress), "misc", rec))) return NextResponse.json({ error: "1-Click gave out an address that is already in use. Try again." }, { status: 502 });
    }
    return NextResponse.json({ ...q, dry, feeBps: ADOPT_FEE_BPS, mintFee: price.mintFee.toString(), minFood: price.minFood.toString(), need: need.toString(), accountId: ownerAccount ?? accountId });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Quote failed") }, { status: 502 });
  }
}
