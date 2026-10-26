import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { createHash } from "node:crypto";
import { bumpDoc, deleteDoc, getDoc, insertDoc, putDoc } from "./db";
import { NETWORK, PETS, ARENA, adoptionPrice, near, yoctoToNearString, type PetView } from "./near";

/* Guest adoption. A visitor's browser makes two keypairs; we create
   <nick>.players.kibble.near with those keys restricted to the pets and arena contracts,
   pay the account's storage, and mint the pet to it with a sponsored starting balance.
   The visitor never sees a wallet. They can move the pet to a real wallet later. */

export const PLAYERS = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
/** The sponsor: a small account whose only job is to create guest accounts and mint their pets.
    It holds a few NEAR at a time, so a stolen server key can lose only that. */
export const SPONSOR = process.env.SPONSOR_ACCOUNT ?? "guests.kibble.near";
/** Storage and gas for a fresh guest account. */
const ACCOUNT_FUND = "0.1 NEAR";
/** Sponsored adoption: mint fee + starting food, matching the contract's minimums. */
/* the mint deposit is the contract's mint fee plus its least starting food (lib/near.ts adoptionPrice) */
/** Hard stop on sponsored adoptions so the players account cannot be drained. */
const MAX_SPONSORED = Number(process.env.MAX_SPONSORED_ADOPTIONS ?? 40);
/** a daily ceiling across everyone, on top of one per person per month (checked in /api/guest) */
const MAX_SPONSORED_PER_DAY = Number(process.env.MAX_SPONSORED_PER_DAY ?? 5);

let players: Near | undefined;
/** The shelter's signer (a full key on guests.kibble.near, which holds only a few NEAR). */
export function signer(): Near {
  const key = process.env.SPONSOR_PRIVATE_KEY;
  if (!key) throw new Error("SPONSOR_PRIVATE_KEY is not set in .env");
  if (!players) players = new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [SPONSOR]: key }), defaultSignerId: SPONSOR });
  return players;
}

export function validNick(nick: string) {
  return /^[a-z0-9]([a-z0-9-]{1,22}[a-z0-9])?$/.test(nick);
}

export type GuestResult = { accountId: string; pet: PetView; createTx: string; mintTx: string };

/* A free sponsored pet needs an adoption code (Isaac, 26 Oct): each single-use code in ADOPT_CODES
   (Netlify env, comma-separated) adopts one pet with no wallet. Anyone with a code can use it, judges
   included. Everyone else pays: a wallet mint or Telegram Stars. */
export const adoptCodes = () => (process.env.ADOPT_CODES ?? "").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
const codeKey = (code: string) => `misc-adoptcode-${createHash("sha256").update(code.toUpperCase()).digest("hex").slice(0, 24)}`;
/** A pet adopted with a code: the only kind the shelter's one refill is for. */
export const codePetKey = (petId: string) => `misc-codepet-${petId}`;

/** The shelter's one refill: 0.1 NEAR into a guest pet's bowl from the sponsor, once per pet. The route checks
    ownership, the guest suffix and the counts; this only pays. Given as locked food (gift_food), so it
    is eaten, never cashed out. */
export async function sponsorRefill(petId: string, near_: string = "0.1 NEAR") {
  return signer().transaction(SPONSOR).functionCall(PETS, "gift_food", { pet_id: petId }, { attachedDeposit: near_ as `${number} NEAR`, gas: "30 Tgas" }).send();
}

export async function adoptAsGuest(opts: { nick: string; name: string; petsKey: string; arenaKey: string; code: string }): Promise<GuestResult> {
  const code = opts.code.trim().toUpperCase();
  if (!code || !adoptCodes().includes(code)) throw new Error("A free pet needs an adoption code. Adopt with your own wallet, or with Telegram Stars in the Kibble Mini App.");
  const nick = opts.nick.toLowerCase();
  if (!validNick(nick)) throw new Error("Nickname must be 2 to 24 lowercase letters, digits or dashes");
  if (!/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(opts.petsKey) || !/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(opts.arenaKey)) {
    throw new Error("Bad key format");
  }
  if (opts.petsKey === opts.arenaKey) throw new Error("The two keys must be different");
  // the contract's own rule for names, checked before anything is spent or counted
  const name = opts.name.trim();
  if (!/^[A-Za-z0-9 '-]{2,24}$/.test(name)) throw new Error("Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes");
  const accountId = `${nick}.${SPONSOR}`;
  if (await near().accountExists(accountId)) throw new Error("That nickname is taken");

  // counted in the store (sponsored adoptions only): the pets' total supply counts wallet mints too,
  // and drops when a pet retires, so it is no measure of how many sponsored pets were given away
  const soldOut = "All forty sponsored pets have been adopted. Choose 'My wallet' on the adopt page to mint one with your own NEAR.";
  // one atomic count: a burst of parallel adoptions cannot all pass the cap
  // today's ceiling (UTC day), one atomic count like the total so a burst cannot slip past it
  const day = new Date().toISOString().slice(0, 10);
  if ((await bumpDoc(`misc-sponsored-day-${day}`, "misc", "n", 1, { max: MAX_SPONSORED_PER_DAY })) === null) {
    throw new Error(`Today's ${MAX_SPONSORED_PER_DAY} sponsored pets have all found homes. Come back tomorrow, or adopt one right now with your own wallet: choose 'My wallet'.`);
  }
  if ((await bumpDoc("misc-sponsored-adoptions", "misc", "n", 1, { max: MAX_SPONSORED })) === null) {
    await bumpDoc(`misc-sponsored-day-${day}`, "misc", "n", -1, { min: 0 }).catch(() => null);
    throw new Error(soldOut);
  }
  // the code is spent in one atomic insert before anything is created; given back if the adoption fails
  if (!(await insertDoc(codeKey(code), "misc", { at: Date.now() }).catch(() => false))) {
    await bumpDoc(`misc-sponsored-day-${day}`, "misc", "n", -1, { min: 0 }).catch(() => null);
    await bumpDoc("misc-sponsored-adoptions", "misc", "n", -1, { min: 0 }).catch(() => null);
    throw new Error("That adoption code has already been used.");
  }
  // the counts are given back if the adoption doesn't happen, so failed attempts can't use up the caps
  const giveBack = async () => {
    await deleteDoc(codeKey(code)).catch(() => undefined);
    await bumpDoc(`misc-sponsored-day-${day}`, "misc", "n", -1, { min: 0 }).catch(() => null);
    await bumpDoc("misc-sponsored-adoptions", "misc", "n", -1, { min: 0 }).catch(() => null);
  };
  try {
    const result = await sponsorAdoption(accountId, name, opts.petsKey, opts.arenaKey);
    await putDoc(codePetKey(result.pet.id), "misc", { at: Date.now() }).catch(() => undefined);
    return result;
  } catch (e) {
    await giveBack();
    throw e;
  }
}

export async function sponsorAdoption(accountId: string, name: string, petsKey: string, arenaKey: string): Promise<GuestResult> {
  // the sponsor must be able to pay for this one before anything is created
  const sponsorBalance = Number(await near().getBalance(SPONSOR).catch(() => "0"));
  if (!(sponsorBalance >= 0.5)) throw new Error("Sponsored adoptions are paused for a moment while the shelter is topped up. Choose 'My wallet' to mint one with your own NEAR.");

  // 1. The account, paid by the sponsor, with two restricted keys and no full key.
  const create = await signer()
    .transaction(SPONSOR)
    .createAccount(accountId)
    .transfer(accountId, ACCOUNT_FUND)
    .addKey(petsKey, { type: "functionCall", receiverId: PETS, methodNames: ["link_owner", "retire", "set_outfit", "set_stud_fee"], allowance: "0.25 NEAR" })
    .addKey(arenaKey, { type: "functionCall", receiverId: ARENA, methodNames: ["create_duel", "accept_duel", "cancel_duel", "apply", "decline_duel", "cancel_accepted"], allowance: "0.25 NEAR" })
    .send();

  // 2. The pet, minted to the new account with sponsored kibble.
  const mint = await signer().call<{ status?: { SuccessValue?: string }; transaction?: { hash?: string } }>(
    PETS,
    "mint",
    { name, owner_id: accountId },
    { gas: "60 Tgas", attachedDeposit: await (async () => { const a = await adoptionPrice(); return yoctoToNearString(a.mintFee + a.minFood); })() },
  );
  const encoded = mint?.status?.SuccessValue;
  if (!encoded) throw new Error("Mint did not return a pet");
  const pet = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView;
  return {
    accountId,
    pet,
    createTx: (create as { transaction?: { hash?: string } })?.transaction?.hash ?? "",
    mintTx: mint?.transaction?.hash ?? "",
  };
}
