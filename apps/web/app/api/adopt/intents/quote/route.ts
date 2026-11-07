import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { insertDoc } from "@/lib/db";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { quote } from "@/lib/intents";
import { ARENA, NAME_TAKEN, PETS, accountState, nameFree } from "@/lib/near";
import { PLAYERS, SPONSOR, sponsorTakesWnear, validNick } from "@/lib/guest";
import { ADOPT_FEE_BPS, NEAR_ACCOUNT, adoptKey, adoptionDelivery, priceForAdoption, type AdoptQuote } from "@/lib/intents-adopt";
import { validPetName } from "@/lib/name-rule";

export const runtime = "nodejs";
// a 1-Click quote can take its 15 s, after a few RPC views
export const maxDuration = 30;

const KEY = /^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/;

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
  const name = String(body.name ?? "").trim();
  const originAsset = String(body.originAsset ?? "");
  const refundTo = String(body.refundTo ?? "").trim();
  const claim = String(body.claim ?? "");
  const ownerAccount = body.ownerAccount ? String(body.ownerAccount).trim().toLowerCase() : undefined;
  const dry = Boolean(body.dry);
  if (!originAsset || originAsset.length > 200 || !refundTo) return NextResponse.json({ error: "originAsset and refundTo are required" }, { status: 400 });
  // an address on any chain 1-Click serves (hex, base58, bech32, a NEAR or TON name, an XRP/Stellar key); 1-Click
  // checks it against the chain too and refuses a wrong one before any address is given
  if (!/^[A-Za-z0-9._:-]{2,128}$/.test(refundTo)) return NextResponse.json({ error: "That refund address doesn't look like an address" }, { status: 400 });
  if (!/^[0-9a-f]{64}$/.test(claim)) return NextResponse.json({ error: "A claim code is required" }, { status: 400 });
  if (!validPetName(name)) return NextResponse.json({ error: "Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes" }, { status: 400 });
  if (ownerAccount && !NEAR_ACCOUNT.test(ownerAccount)) return NextResponse.json({ error: "That isn't a NEAR account name" }, { status: 400 });
  const nick = String(body.nick ?? "").toLowerCase();
  if (!ownerAccount) {
    if (!validNick(nick)) return NextResponse.json({ error: "Nickname must be 2 to 24 lowercase letters, digits or dashes" }, { status: 400 });
    if (!KEY.test(String(body.petsKey)) || !KEY.test(String(body.arenaKey)) || body.petsKey === body.arenaKey) return NextResponse.json({ error: "Bad key format" }, { status: 400 });
  }
  // counted before any RPC, like /api/feed/quote
  try {
    await rateLimit("adopt-quote", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "Slow down") }, { status: 429 });
  }
  if ((await nameFree(name)) === false) return NextResponse.json({ error: NAME_TAKEN }, { status: 409 });
  const accountId = ownerAccount ? undefined : `${nick}.${SPONSOR}`;
  if (accountId) {
    const st = await accountState(accountId);
    if (st === "unknown") return NextResponse.json({ error: "NEAR didn't answer just now. Try again in a moment." }, { status: 502 });
    if (st === "yes") return NextResponse.json({ error: "That nickname is taken" }, { status: 409 });
  }
  if (ownerAccount) {
    // the contract refuses these owners, and Kibble's own accounts must not be bought pets: refused here, before
    // any money moves, rather than retried for ever after it has
    if ([PETS, ARENA, SPONSOR, PLAYERS].includes(ownerAccount) || /\.(guests|players)\.kibble\.near$/.test(ownerAccount)) return NextResponse.json({ error: "That account cannot own a pet" }, { status: 400 });
    // the pet must go to an account that is there: a mint to a missing one would leave the payment unminted
    const st = await accountState(ownerAccount);
    if (st === "unknown") return NextResponse.json({ error: "NEAR didn't answer just now. Try again in a moment." }, { status: 502 });
    if (st === "no") return NextResponse.json({ error: "No such NEAR account" }, { status: 400 });
  }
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
