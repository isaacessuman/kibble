import "server-only";
import { NextResponse } from "next/server";
import { publicError } from "./public-error";
import { callerIp, rateLimit } from "./ratelimit";
import { ARENA, NAME_TAKEN, PETS, accountState, nameFree } from "./near";
import { PLAYERS, SPONSOR, validNick } from "./guest";
import { NEAR_ACCOUNT } from "./intents-adopt";
import { validPetName } from "./name-rule";

/* The checks every paid cross-chain adoption makes before any quote (1-Click's, app/api/adopt/intents/quote, and
   RHEA's, app/api/adopt/rhea): one place, so the two ways can never drift apart. */

const KEY = /^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/;

export type AdoptBody = { name?: string; nick?: string; petsKey?: string; arenaKey?: string; ownerAccount?: string; claim?: string };
export type AdoptOk = { name: string; nick: string; claim: string; ownerAccount?: string; accountId?: string; petsKey?: string; arenaKey?: string };

/** The adoption's own fields checked, counted against the caller's quote limit, and the name, nickname and owner
    looked up on chain: the request's parts, or the response refusing it. */
export async function adoptPreflight(req: Request, body: AdoptBody): Promise<AdoptOk | NextResponse> {
  const name = String(body.name ?? "").trim();
  const claim = String(body.claim ?? "");
  const ownerAccount = body.ownerAccount ? String(body.ownerAccount).trim().toLowerCase() : undefined;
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
  return { name, nick, claim, ownerAccount, accountId, petsKey: ownerAccount ? undefined : body.petsKey, arenaKey: ownerAccount ? undefined : body.arenaKey };
}
