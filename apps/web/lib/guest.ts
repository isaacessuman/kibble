import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { InMemoryKeyStore, Near } from "near-kit";
import { bumpDoc, getDoc, putDoc, deleteDoc, insertDoc } from "./db";
import { normCode, claimCode, issueCodes, listCodes, releaseUnusedClaim } from "./codes";
import { FREE_NOTE, freePetsLeft, waitingFreeCodes } from "./free-codes";
import { NETWORK, PETS, ARENA, NAME_TAKEN, accountState, accessKeyState, adoptionPrice, nameFree, near, yoctoToNearString, type PetView } from "./near";
import { validPetName } from "./name-rule";
import { provenOwnerKey } from "./near-auth-verify";

/* Guest adoption. A visitor's browser makes two keypairs; we create
   <nick>.players.kibble.near with those keys restricted to the pets and arena contracts,
   pay the account's storage, and mint the pet to it with a sponsored starting balance.
   The visitor never sees a wallet. They can move the pet to a real wallet later. */

/** What a guest's pets key may call. buy_look and equip_look (28 Oct): bowl shopping is the owner's own
    signature now, never the server's; the relayer pays the gas (app/api/relay ALLOWED). */
// (no "retire": the contract refuses it for guest owners and it needs 1 yocto, which a relayed call can't carry)
export const PETS_GUEST_METHODS = ["link_owner", "set_outfit", "set_stud_fee", "buy_look", "equip_look", "save", "unsave", "gift_from_bowl", "set_orders", "clear_orders"];

export const PLAYERS = process.env.PLAYERS_ACCOUNT ?? "players.kibble.near";
/** The sponsor: a small account whose only job is to create guest accounts and mint their pets.
    It holds a few NEAR at a time, so a stolen server key can lose only that. */
export const SPONSOR = process.env.SPONSOR_ACCOUNT ?? "guests.kibble.near";
/** Storage and gas for a fresh guest account. */
const ACCOUNT_FUND = "0.1 NEAR";
/** Sponsored adoption: mint fee + starting food, matching the contract's minimums. */
/* the mint deposit is the contract's mint fee plus its least starting food (lib/near.ts adoptionPrice) */

let players: Near | undefined;
/** The shelter's signer (a full key on guests.kibble.near, which holds only a few NEAR). */
export function signer(): Near {
  const key = process.env.SPONSOR_PRIVATE_KEY;
  if (!key) throw new Error("SPONSOR_PRIVATE_KEY is not set in .env");
  if (!players) players = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [SPONSOR]: key }), defaultSignerId: SPONSOR });
  return players;
}

export function validNick(nick: string) {
  // 2 to 24 characters; a dash only between letters or digits (NEAR refuses "a--b")
  return /^(?=.{2,24}$)[a-z0-9]+(-[a-z0-9]+)*$/.test(nick);
}

export type GuestResult = { accountId: string; pet: PetView; createTx: string; mintTx: string };

/* A free sponsored pet needs a single-use adoption code (lib/codes.ts). Everyone else pays: a wallet
   mint or Telegram Stars. */
/** A pet adopted with a code: the only kind the shelter's one refill is for. */
export const codePetKey = (petId: string) => `misc-codepet-${petId}`;

/** The shelter's one refill: 0.1 NEAR into a guest pet's bowl from the sponsor, once per pet. The route checks
    ownership, the guest suffix and the counts; this only pays. Given as locked food (gift_food), so it
    is eaten, never cashed out. */
export async function sponsorRefill(petId: string, near_: string = "0.1 NEAR") {
  return signer().transaction(SPONSOR).functionCall(PETS, "gift_food", { pet_id: petId }, { attachedDeposit: near_ as `${number} NEAR`, gas: "30 Tgas" }).send();
}

/** Where the Kibble accounts made for a NEAR Auth key are listed (app/api/auth/near/account reads it). */
export const nearAuthKeyDoc = (publicKey: string) => `misc-nearauth-key-${publicKey}`;
export type NearAuthAccounts = { accounts: string[] };
export const ONE_PER_SIGNIN = "This Google or email sign-in already has its free pet. To adopt another, sign out and play as a guest, or adopt with a NEAR wallet.";
async function recordNearAuthAccount(publicKey: string, accountId: string) {
  const doc = await getDoc<NearAuthAccounts>(nearAuthKeyDoc(publicKey)).catch(() => null);
  const accounts = [...(doc?.accounts ?? []).filter((a) => a !== accountId), accountId].slice(-20);
  await putDoc(nearAuthKeyDoc(publicKey), "misc", { accounts }).catch(() => undefined);
}

/** `ownerToken`: the player's NEAR Auth ID token (a Google or email sign-in, lib/near-auth.ts). Its signature is
    checked here and the key v1.signer derives for that sign-in becomes the account's full-access key, so the
    account is theirs from any device; a key the browser merely names is never added or recorded. The two play
    keys stay restricted, as for every guest. */
export async function adoptAsGuest(opts: { nick: string; name: string; petsKey: string; arenaKey: string; code: string; ownerToken?: string }): Promise<GuestResult> {
  if (!opts.code.trim()) throw new Error("A free pet needs an adoption code. Adopt with your own wallet, or with Telegram Stars in the Kibble Mini App.");
  const nick = opts.nick.toLowerCase();
  if (!validNick(nick)) throw new Error("Nickname must be 2 to 24 lowercase letters, digits or dashes");
  if (!/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(opts.petsKey) || !/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(opts.arenaKey)) {
    throw new Error("Bad key format");
  }
  if (opts.petsKey === opts.arenaKey) throw new Error("The two keys must be different");
  if (opts.ownerToken !== undefined && (typeof opts.ownerToken !== "string" || !opts.ownerToken || opts.ownerToken.length > 20_000)) throw new Error("Sign in with Google or email again");
  // the contract's own rule for names, checked before anything is spent or counted
  const name = opts.name.trim();
  if (!validPetName(name)) throw new Error("Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes");
  if ((await nameFree(name)) === false) throw new Error(NAME_TAKEN);
  // the sign-in is proven before anything is spent or counted
  const ownerKey = opts.ownerToken ? await provenOwnerKey(opts.ownerToken) : undefined;
  if (ownerKey && (ownerKey === opts.petsKey || ownerKey === opts.arenaKey)) throw new Error("Bad key format");
  const accountId = `${nick}.${SPONSOR}`;
  const free = await accountState(accountId);
  if (free === "unknown") throw new Error("NEAR didn't answer just now. Try again in a moment.");
  // an adoption that made its account but not its pet (a timeout, a name race) is finished here on the next
  // try with the same keys: the mint alone, and no second code (the first stays spent on this pet)
  const half = free === "yes" ? await getDoc<{ petsKey?: string; arenaKey?: string; code?: string }>(`misc-codereview-${accountId}`).catch(() => null) : null;
  if (free === "yes" && half?.petsKey === opts.petsKey && half.code && normCode(half.code) === normCode(opts.code)) {
    // one resume at a time (parallel presses would each mint a free pet), and none once the pet is there
    const lock = `misc-coderesume-${accountId}`;
    if (!(await insertDoc(lock, "misc", { at: Date.now() }))) throw new Error("Your pet is on its way: give it a minute, then refresh.");
    let result: GuestResult;
    try {
      const have = (await near().view(PETS, "pets_of", { account_id: accountId })) as PetView[];
      result = have.length ? { accountId, pet: have[0], createTx: "", mintTx: "" } : await mintOnly(accountId, name);
    } catch (e) {
      await deleteDoc(lock).catch(() => undefined);
      throw e;
    }
    await putDoc(codePetKey(result.pet.id), "misc", { at: Date.now() }).catch(() => undefined);
    if (ownerKey && (await accessKeyState(accountId, ownerKey)) === "yes") await recordNearAuthAccount(ownerKey, accountId);
    await deleteDoc(`misc-codereview-${accountId}`).catch(() => undefined);
    await bumpDoc("misc-sponsored-adoptions", "misc", "n", 1).catch(() => null);
    return result;
  }
  if (free === "yes") throw new Error("That nickname is taken");
  // an earlier press whose account the chain couldn't confirm kept its code claimed for review: the account was
  // never made after all, so the same keys and code carry on instead of reading "already used" (5 Nov scan)
  const stale = await getDoc<{ petsKey?: string; code?: string }>(`misc-codereview-${accountId}`).catch(() => null);
  if (stale?.petsKey === opts.petsKey && stale.code && normCode(stale.code) === normCode(opts.code)) {
    await releaseUnusedClaim(opts.code);
    await deleteDoc(`misc-codereview-${accountId}`).catch(() => undefined);
  }

  // one code adoption per Google or email sign-in (11 Nov scan): its key becomes the account's full-access key, so
  // without this one sign-in could turn free code after free code into the 0.1 NEAR each account is funded with.
  // The gate is an atomic insert, so parallel presses can't each pass; it is given back if the adoption fails.
  let gate: string | undefined;
  if (ownerKey) {
    const owned = await getDoc<NearAuthAccounts>(nearAuthKeyDoc(ownerKey)).catch(() => null);
    gate = `misc-nearauth-adopt-${ownerKey}`;
    if (owned?.accounts?.length || !(await insertDoc(gate, "misc", { at: Date.now(), accountId }))) throw new Error(ONE_PER_SIGNIN);
  }
  const ungate = async () => { if (gate) await deleteDoc(gate).catch(() => undefined); };

  // the code is the limit (the admin issues them, lib/codes.ts): spent in one atomic insert before
  // anything is created, given back if the adoption fails. The count is kept for the stats.
  const claim = await claimCode(opts.code).catch(async (e) => { await ungate(); throw e; });
  const finish = async (result: GuestResult) => {
    await putDoc(codePetKey(result.pet.id), "misc", { at: Date.now() }).catch(() => undefined);
    if (ownerKey) await recordNearAuthAccount(ownerKey, result.accountId);
    await claim.done(result.pet.id, result.accountId);
    await bumpDoc("misc-sponsored-adoptions", "misc", "n", 1).catch(() => null);
    return result;
  };
  try {
    return await finish(await sponsorAdoption(accountId, name, opts.petsKey, opts.arenaKey, false, ownerKey));
  } catch (e) {
    // a step may have landed even though its call errored (a timeout after broadcast): the code goes
    // back only when the chain says the account was never made. A made account with a pet is a
    // finished adoption (the player holds its keys); one without a pet is kept for review.
    const state = await accountState(accountId);
    if (state === "no") {
      await claim.release();
      await ungate();
      throw e;
    }
    // the account is this adoption's only if it holds this adoption's key (8 Nov scan): two adoptions racing for one
    // nickname otherwise handed the loser the winner's pet, with keys that don't work, and spent their code
    if (state === "yes" && (await accessKeyState(accountId, opts.petsKey)) === "no") {
      await claim.release();
      await ungate();
      throw new Error("That nickname was just taken. Your code wasn't used: pick another nickname.");
    }
    const pets = state === "yes" ? ((await near().view(PETS, "pets_of", { account_id: accountId }).catch(() => [])) as PetView[]) : [];
    if (pets.length) return finish({ accountId, pet: pets[0], createTx: "", mintTx: "" });
    // the keys (public halves) and the code are kept, so pressing Adopt again finishes this adoption
    await putDoc(`misc-codereview-${accountId}`, "misc", { at: Date.now(), accountId, state, petsKey: opts.petsKey, arenaKey: opts.arenaKey, code: opts.code, error: e instanceof Error ? e.message.slice(0, 200) : String(e) }).catch(() => undefined);
    throw new Error("Press Adopt again: your pet's account was made, but the pet itself didn't arrive. The same code finishes it, with a new name if you like.");
  }
}

/** One free code for "Play as guest", while the shelter can pay for it and for every free code still waiting. */
export async function freeGuestCode(): Promise<string> {
  // one at a time (11 Nov scan): parallel requests each read the same balance and waiting count, so a burst could
  // issue more codes than the shelter can pay for and eat into the reserve kept for judges' codes
  const lease = "misc-freecode-lease";
  if (!(await insertDoc(lease, "misc", { at: Date.now() }))) {
    const held = await getDoc<{ at?: number }>(lease).catch(() => null);
    if (held?.at && Date.now() - held.at < 30_000) throw new Error("Free codes are busy for a moment. Try again in a few seconds.");
    await deleteDoc(lease).catch(() => undefined);
    if (!(await insertDoc(lease, "misc", { at: Date.now() }))) throw new Error("Free codes are busy for a moment. Try again in a few seconds.");
  }
  try {
    const [price, balance, codes] = await Promise.all([adoptionPrice(), near().getBalance(SPONSOR), listCodes()]);
    const cost = 0.1 + Number((price.mintFee + price.minFood) / 10n ** 18n) / 1e6 + 0.05;
    if (freePetsLeft(Number(balance), cost, waitingFreeCodes(codes, Date.now())) < 1) throw new Error("All the free pets are spoken for right now. Check back soon, or adopt with a wallet.");
    // and at most FREE_CODES_PER_DAY across the whole site, whatever the shelter holds
    const day = new Date().toISOString().slice(0, 10);
    if ((await bumpDoc(`misc-freecodes-${day}`, "misc", "n", 1, { max: FREE_CODES_PER_DAY })) === null) throw new Error("That's all the free pets for today. Check back tomorrow, or adopt with a wallet.");
    const [made] = await issueCodes(1, FREE_NOTE);
    return made.code;
  } finally {
    await deleteDoc(lease).catch(() => undefined);
  }
}
/** The most free "Play as guest" codes handed out in one UTC day, across the whole site. */
const FREE_CODES_PER_DAY = 40;

/** The mint alone, for an account already made (a resumed adoption, or a paid adoption to the buyer's own
    NEAR account: owner_id is that account, the sponsor pays the deposit it was paid for). */
export async function mintOnly(accountId: string, name: string, paid = false): Promise<GuestResult> {
  const price = await adoptionPrice();
  // a paid adoption brought its own NEAR: only a gas margin is asked of the shelter beyond it (5 Nov scan)
  const need = Number((price.mintFee + price.minFood) / 10n ** 18n) / 1e6 + (paid ? 0.01 : 0.05);
  if (!(Number(await near().getBalance(SPONSOR).catch(() => "0")) >= need)) throw new Error("Sponsored adoptions are paused for a moment while the shelter is topped up. Try again soon.");
  const mint = await signer().call<{ status?: { SuccessValue?: string }; transaction?: { hash?: string } }>(PETS, "mint", { name, owner_id: accountId, ...(paid ? { paid: true } : {}) }, { gas: "60 Tgas", attachedDeposit: yoctoToNearString(price.mintFee + price.minFood) });
  const encoded = mint?.status?.SuccessValue;
  if (!encoded) throw new Error("Mint did not return a pet");
  return { accountId, pet: JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView, createTx: "", mintTx: mint?.transaction?.hash ?? "" };
}

/** `paid`: the player paid for this adoption with their own money (NEAR Intents), so the starting food is
    theirs, not locked as sponsored (pets contract `mint`'s `paid`, 5 Nov; older code ignores it). A code or
    Telegram Stars adoption stays sponsored. */
export async function sponsorAdoption(accountId: string, name: string, petsKey: string, arenaKey: string, paid = false, ownerKey?: string): Promise<GuestResult> {
  // the sponsor must be able to pay for this one before anything is created
  // the mint's price is read first, so a failed read can't leave an account without its pet
  const price = await adoptionPrice();
  // enough for the whole adoption (the account's fund, the mint and its food, gas), never just the first step
  const need = 0.1 + Number((price.mintFee + price.minFood) / 10n ** 18n) / 1e6 + (paid ? 0.01 : 0.05);
  const sponsorBalance = Number(await near().getBalance(SPONSOR).catch(() => "0"));
  if (!(sponsorBalance >= need)) throw new Error("Sponsored adoptions are paused for a moment while the shelter is topped up. Choose 'My wallet' to mint one with your own NEAR.");
  const mintDeposit = yoctoToNearString(price.mintFee + price.minFood);

  // 1. The account, paid by the sponsor, with two restricted keys, and a full key only when the player signed
  //    in with NEAR Auth (that key lives in v1.signer, never here or in the browser)
  let build = signer()
    .transaction(SPONSOR)
    .createAccount(accountId)
    .transfer(accountId, ACCOUNT_FUND)
    .addKey(petsKey, { type: "functionCall", receiverId: PETS, methodNames: PETS_GUEST_METHODS, allowance: "0.25 NEAR" })
    .addKey(arenaKey, { type: "functionCall", receiverId: ARENA, methodNames: ["create_duel", "accept_duel", "cancel_duel", "apply", "decline_duel", "cancel_accepted", "run_feed", "set_auto_accept"], allowance: "0.25 NEAR" });
  if (ownerKey) build = build.addKey(ownerKey, { type: "fullAccess" });
  const create = await build.send();

  // 2. The pet, minted to the new account with sponsored kibble.
  const mint = await signer().call<{ status?: { SuccessValue?: string }; transaction?: { hash?: string } }>(
    PETS,
    "mint",
    { name, owner_id: accountId, ...(paid ? { paid: true } : {}) },
    { gas: "60 Tgas", attachedDeposit: mintDeposit },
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

/** A paid guest adoption (NEAR Intents, app/api/adopt/intents/status): the same account and mint as a code
    adoption, without a code, and resumable the same way. An account that already holds the buyer's pets key
    is ours from an earlier try: its pet is returned if it has one, else only the mint runs. */
export async function adoptPaidGuest(accountId: string, name: string, petsKey: string, arenaKey: string): Promise<GuestResult> {
  const free = await accountState(accountId);
  if (free === "unknown") throw new Error("NEAR didn't answer just now. Try again in a moment.");
  if (free === "yes") {
    // a flaky RPC is not a taken nickname: that would move the buyer to a second account at the sponsor's cost
    const ks = await accessKeyState(accountId, petsKey);
    if (ks === "unknown") throw new Error("NEAR didn't answer just now. Try again in a moment.");
    if (ks !== "yes") throw new Error("That nickname is taken");
    const pets = (await near().view(PETS, "pets_of", { account_id: accountId }).catch(() => [])) as PetView[];
    if (pets.length) return { accountId, pet: pets[0], createTx: "", mintTx: "" };
    return mintOnly(accountId, name, true);
  }
  return sponsorAdoption(accountId, name, petsKey, arenaKey, true);
}

export const WRAP = "wrap.near";
/** The sponsor's wNEAR back into NEAR (wrap.near near_withdraw, 1 yocto attached), so a paid adoption
    restores the native balance it spends. */
export async function unwrapWnear(yocto: bigint) {
  if (yocto <= 0n) return null;
  return signer().transaction(SPONSOR).functionCall(WRAP, "near_withdraw", { amount: yocto.toString() }, { attachedDeposit: "1 yocto", gas: "30 Tgas" }).send();
}

/** Whether the sponsor can receive wNEAR at all (a storage deposit on wrap.near): without one, 1-Click's
    delivery would fail, so no adoption quote is given. null when NEAR didn't answer. */
let wrapOk = 0;
export async function sponsorTakesWnear(): Promise<boolean | null> {
  // a registration never goes away: a yes is kept ten minutes; a no or a missed answer is asked again
  if (Date.now() - wrapOk < 10 * 60_000) return true;
  try {
    const ok = (await near().view(WRAP, "storage_balance_of", { account_id: SPONSOR })) !== null;
    if (ok) wrapOk = Date.now();
    return ok;
  } catch { return null; }
}
