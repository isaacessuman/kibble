import "server-only";
import { randomBytes } from "node:crypto";
import { bumpDoc, getDoc, insertDoc, listPrefix, putDoc } from "./db";
import { NAME_TAKEN, PETS, accessKeyState, accountState, adoptionPrice, forget, freshNearPrice, nameFree, near, refreshNearPrice } from "./near";
import { LOOKS, notSold, type LookDef } from "./looks";
import { SPONSOR, signer, sponsorAdoption, validNick } from "./guest";
import { subscribe, tgApi } from "./telegram";
import { addEvent } from "./store";
import { STALE_PAID_MS, orderNeedsReview } from "./guard-rules";
import { validPetName } from "./name-rule";

/* Telegram Stars: players without crypto pay in Stars and the shelter (guests.kibble.near) delivers on
   chain with its own NEAR. What Stars buy: a guest pet, food for any pet's bowl, and looks for a pet you
   own. Never a bet, a market share or the liquidity pool, and never XP or levels: the shop stays
   cosmetics only. Food bought with Stars is locked in the bowl for 30 days (pets.gift_food): it is
   eaten first, and can't be saved or withdrawn while locked; staked in a duel it stays locked, and
   a winner gets it locked to the same day (pets, 10 Nov), so Stars can't be flipped straight into NEAR.

   An order (`stars-order-<id>`) is made when the invoice is: the product, the price in Stars fixed
   then, and the Telegram user who may pay it. Telegram asks before taking the Stars (pre_checkout_query,
   answered from the order) and tells us once they are taken (successful_payment); delivery happens
   then, once per payment, and a delivery that fails is refunded in full. */

/** What the bot receives per Star, in USD (Telegram's developer rate), and our margin over the NEAR it costs. */
const STAR_USD = Number(process.env.STAR_USD ?? 0.013);
const MARGIN = Number(process.env.STARS_MARGIN ?? 1.25);
/** a Telegram user's Stars spending per UTC day */
const DAY_STARS = Number(process.env.STARS_PER_DAY ?? 2500);
/** the shelter keeps this much back for gas and the free guest pets */
const RESERVE_NEAR = 0.5;
const ORDER_TTL = 60 * 60 * 1000;
/** the shelter's cost of a guest pet: the account's storage and gas (0.1) and the mint with its least starting
    food, read from the pets contract (refreshAdoptCost); 0.6 until the first read (mint 0.3 + food 0.2 + 0.1) */
let ADOPT_NEAR = 0.6;
export async function refreshAdoptCost(): Promise<number> {
  const a = await adoptionPrice().catch(() => null);
  if (a) ADOPT_NEAR = 0.1 + Number((a.mintFee + a.minFood) / 10n ** 18n) / 1e6;
  return ADOPT_NEAR;
}

export const FOOD_PACKS = [
  { id: "food-snack", near: 0.05, title: "Snack", emoji: "🥣" },
  { id: "food-meal", near: 0.1, title: "Meal", emoji: "🍲" },
  { id: "food-feast", near: 0.25, title: "Feast", emoji: "🍱" },
] as const;

export type StarsKind = "adopt" | "food" | "look";
export type StarsProduct = { id: string; kind: StarsKind; near: number; title: string; description: string; sku?: string };

const onSale = (l: LookDef) => !notSold(l) && Number(l.price) > 0 && (!l.until || Date.now() < l.until);

export function productOf(id: string): StarsProduct | null {
  if (id === "adopt") return { id, kind: "adopt", near: ADOPT_NEAR, title: "Adopt a Kibble pet", description: "A pet of your own on NEAR, with its first food in the bowl. It writes to you here every morning." };
  const pack = FOOD_PACKS.find((p) => p.id === id);
  if (pack) return { id, kind: "food", near: pack.near, title: `${pack.title}: ${pack.near} NEAR of food`, description: "Food for the pet's bowl. Food bought with Stars is eaten first and stays locked in the bowl for 30 days: it can't be saved or withdrawn, and if the pet stakes it in a duel and loses, it stays locked for the winner too." };
  const look = id.startsWith("look-") ? LOOKS.find((l) => `look-${l.sku}` === id) : null;
  if (look && onSale(look)) return { id, kind: "look", near: Number(look.price), title: look.name, description: look.blurb, sku: look.sku };
  return null;
}

/** The NEAR explorer page of a delivery's transaction: every Stars purchase lands on chain. */
export const txLink = (hash: string) => `https://nearblocks.io/txns/${hash}`;

export function starsFor(nearAmount: number, usd: number): number {
  return Math.max(1, Math.ceil(((nearAmount * usd) / STAR_USD) * MARGIN));
}

/** Every product with its price in Stars right now. */
export async function catalogue(): Promise<Array<StarsProduct & { stars: number }>> {
  await refreshAdoptCost();
  const usd = await refreshNearPrice();
  const ids = ["adopt", ...FOOD_PACKS.map((p) => p.id), ...LOOKS.filter(onSale).map((l) => `look-${l.sku}`)];
  return ids.map((id) => productOf(id)!).map((p) => ({ ...p, stars: starsFor(p.near, usd) }));
}

export type Order = {
  id: string;
  user: number;
  product: string;
  stars: number;
  near: number;
  pet?: string;
  arg?: string;
  adopt?: { nick: string; name: string; petsKey: string; arenaKey: string };
  /** "review": paid, and we couldn't tell whether delivery landed; neither refunded nor retried until a person checks */
  status: "open" | "paid" | "delivered" | "refunded" | "failed" | "review";
  at: number;
  /** when the Stars were taken: an order still "paid" well after this never finished delivering */
  paidAt?: number;
  charge?: string;
  result?: { pet?: string; accountId?: string; tx?: string };
  error?: string;
};
const orderKey = (id: string) => `stars-order-${id}`;
export const orderOf = (id: string) => (/^[a-f0-9]{24}$/.test(id) ? getDoc<Order>(orderKey(id)) : Promise.resolve(null));
const day = () => new Date().toISOString().slice(0, 10);
const spentKey = (user: number) => `misc-stars-day-${day()}-${user}`;

async function shelterCanPay(nearAmount: number): Promise<boolean> {
  const bal = Number(await near().getBalance(SPONSOR).catch(() => "0"));
  return bal >= nearAmount + RESERVE_NEAR;
}

const giftsLive = () => process.env.STARS_GIFTS === "1";

/** Check a purchase and write its order. The caller has already proved who `user` is and, for looks, that they own the pet. */
export async function newOrder(user: number, productId: string, opts: { pet?: string; arg?: string; adopt?: Order["adopt"] }): Promise<Order> {
  const p = productOf(productId);
  if (!p) throw new Error("That isn't for sale");
  if (p.kind !== "adopt" && !giftsLive()) throw new Error("Paying with Stars for food and looks opens soon. Adopting with Stars works now.");
  if (p.kind !== "adopt" && !opts.pet) throw new Error("Which pet?");
  if (p.kind === "adopt") {
    const a = opts.adopt;
    if (!a || !validNick(a.nick) || !validPetName(a.name.trim())) throw new Error("Pick a name for your pet (2 to 24 letters)");
    if (!/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(a.petsKey) || !/^ed25519:[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(a.arenaKey) || a.petsKey === a.arenaKey) throw new Error("Bad key format");
    if (await near().accountExists(`${a.nick}.${SPONSOR}`)) throw new Error("That nickname is taken");
    // checked before the invoice: a name taken after payment would leave a paid adoption the chain refuses
    if ((await nameFree(a.name)) === false) throw new Error(NAME_TAKEN);
  }
  if (p.kind === "look" && p.sku === "rename" && !validPetName(opts.arg?.trim() ?? "")) throw new Error("Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes");
  if (p.kind === "look" && p.sku === "rename" && (await nameFree(opts.arg ?? "")) === false) throw new Error(NAME_TAKEN);
  const usd = await freshNearPrice();
  if (!usd) throw new Error("Stars prices are paused for a moment while the NEAR price is checked. Try again in a few minutes.");
  const stars = starsFor(p.near, usd);
  const spent = (await getDoc<{ n: number }>(spentKey(user)).catch(() => null))?.n ?? 0;
  if (spent + stars > DAY_STARS) throw new Error(`That's over today's ${DAY_STARS} Stars. Come back tomorrow.`);
  if (!(await shelterCanPay(p.near))) throw new Error("Stars purchases are paused for a moment while the shelter is topped up. Try again later.");
  const order: Order = {
    id: randomBytes(12).toString("hex"),
    user,
    product: p.id,
    stars,
    near: p.near,
    pet: opts.pet,
    arg: p.sku === "rename" ? opts.arg?.trim() : undefined,
    adopt: opts.adopt ? { ...opts.adopt, nick: opts.adopt.nick.toLowerCase(), name: opts.adopt.name.trim() } : undefined,
    status: "open",
    at: Date.now(),
  };
  await putDoc(orderKey(order.id), "misc", order);
  return order;
}

function invoiceOf(o: Order) {
  const p = productOf(o.product)!;
  const forPet = o.pet ? ` for pet #${o.pet}` : "";
  return {
    title: p.title.slice(0, 32),
    description: `${p.description}${forPet}`.slice(0, 255),
    payload: o.id,
    currency: "XTR",
    prices: [{ label: p.title.slice(0, 32), amount: o.stars }],
  };
}

/** A link the Mini App opens with Telegram.WebApp.openInvoice. */
export const invoiceLink = (o: Order) => tgApi<string>("createInvoiceLink", invoiceOf(o));
/** An invoice message in the chat, for the bot's own commands. */
export const sendInvoice = (chatId: number | string, o: Order) => tgApi("sendInvoice", { chat_id: chatId, ...invoiceOf(o) });

type PreCheckout = { id: string; from: { id: number }; currency: string; total_amount: number; invoice_payload: string };

/** Telegram asks before taking the Stars: yes only for an open, fresh order of this user at this price, that we can still deliver. */
export async function answerPreCheckout(q: PreCheckout): Promise<void> {
  let error: string | null = null;
  const o = await orderOf(q.invoice_payload).catch(() => null);
  if (!o || o.status !== "open" || o.user !== q.from.id || q.currency !== "XTR" || o.stars !== q.total_amount) error = "This order isn't open any more. Start again from Kibble.";
  else if (Date.now() - o.at > ORDER_TTL) error = "This price has expired. Start again from Kibble for today's price.";
  else if (((await getDoc<{ n: number }>(spentKey(o.user)).catch(() => null))?.n ?? 0) + o.stars > DAY_STARS) error = `That's over today's ${DAY_STARS} Stars. Nothing was charged; come back tomorrow.`;
  else if (!(await shelterCanPay(o.near))) error = "Stars purchases are paused for a moment. Nothing was charged; try again later.";
  else if (o.adopt && (await near().accountExists(`${o.adopt.nick}.${SPONSOR}`).catch(() => true))) error = "That nickname was just taken. Nothing was charged; pick another.";
  await tgApi("answerPreCheckoutQuery", error ? { pre_checkout_query_id: q.id, ok: false, error_message: error } : { pre_checkout_query_id: q.id, ok: true });
}

type Paid = { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string };

async function deliver(o: Order): Promise<Order["result"]> {
  const p = productOf(o.product);
  if (!p) throw new Error("The product left the shop");
  if (p.kind === "adopt") {
    const a = o.adopt!;
    // the name again, before anything is created: one taken since the invoice fails here cleanly (nothing made,
    // so the Stars go back) instead of making the account and leaving the order for review (5 Nov scan)
    if ((await nameFree(a.name)) === false) throw new Error(NAME_TAKEN);
    const r = await sponsorAdoption(`${a.nick}.${SPONSOR}`, a.name, a.petsKey, a.arenaKey);
    // the buyer adopted it, so this chat is its owner's: letters may go here (lib/telegram.ts chatOwns)
    await subscribe(String(o.user), r.pet.id, undefined, true, r.accountId).catch(() => undefined);
    return { pet: r.pet.id, accountId: r.accountId, tx: r.mintTx };
  }
  const deposit = `${p.near} NEAR` as `${number} NEAR`;
  // signed first, so the transaction's hash is known before it is sent: if sending then errors, the
  // chain (not the error) says whether it landed, and a delivered item is never refunded too
  const tx = p.kind === "food"
    ? signer().transaction(SPONSOR).functionCall(PETS, "gift_food", { pet_id: o.pet }, { attachedDeposit: deposit, gas: "30 Tgas" })
    : signer().transaction(SPONSOR).functionCall(PETS, "gift_look", { pet_id: o.pet, sku: p.sku, arg: o.arg ?? null }, { attachedDeposit: deposit, gas: "40 Tgas" });
  await tx.sign();
  const hash = tx.getHash();
  if (!hash) throw new Error("Could not sign the delivery");
  await putDoc(orderKey(o.id), "misc", { ...o, status: "paid", result: { pet: o.pet, tx: hash } } satisfies Order);
  let sent = hash;
  try {
    // near-kit signs again with a fresh nonce if the first one clashes, so the hash that landed can differ
    // from the one signed first: the order keeps the one the chain returned (1 Nov scan)
    const out = (await tx.send()) as { transaction?: { hash?: string } } | undefined;
    const landedHash = out?.transaction?.hash;
    if (landedHash && landedHash !== hash) {
      sent = landedHash;
      await putDoc(orderKey(o.id), "misc", { ...o, status: "paid", result: { pet: o.pet, tx: sent } } satisfies Order);
    }
  } catch (e) {
    // a transaction the RPC refused outright never reached the chain: a failure (the buyer is refunded), not a
    // "maybe" for a person to sort out (7 Nov scan: a short shelter sent such orders to review)
    const m = e instanceof Error ? e.message : String(e);
    if (/NotEnoughBalance|LackBalanceForState|InvalidTxError|InvalidAccessKeyError|NotEnoughAllowance/i.test(m)) throw e;
    const landed = await txOutcome(hash);
    if (landed === "failed") throw e;
    if (landed === "unknown") throw new Unclear(e instanceof Error ? e.message : String(e), hash);
  }
  forget(`pet:${o.pet}`);
  await addEvent(o.pet!, { kind: "level", at: Date.now(), text: p.kind === "food" ? `Someone filled your bowl with ${p.near} NEAR of food, paid in Telegram Stars.` : p.sku === "rename" ? `Your owner gave you a new name: ${o.arg}.` : `Your owner bought you ${p.title.toLowerCase()} with Telegram Stars.` }).catch(() => undefined);
  return { pet: o.pet, tx: sent };
}

/** Delivery may or may not have landed: a person looks before anything is refunded or sent again. */
class Unclear extends Error {
  constructor(message: string, readonly tx?: string) {
    super(message);
  }
}

/** Whether a shelter transaction landed: polled for up to ~25 s. */
async function txOutcome(hash: string): Promise<"ok" | "failed" | "unknown"> {
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: hash, sender_account_id: SPONSOR, wait_until: "FINAL" } }), signal: AbortSignal.timeout(6_000) });
      const j = (await r.json()) as { result?: { status?: Record<string, unknown> } };
      const st = j.result?.status;
      if (st) return "SuccessValue" in st ? "ok" : "failed";
    } catch {
      /* try again */
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  return "unknown";
}

/** An adoption landed for this buyer only if their account exists with the key their phone made. */
async function adoptionOf(o: Order): Promise<{ pet: string; accountId: string } | "none" | "unknown"> {
  const acct = `${o.adopt!.nick}.${SPONSOR}`;
  try {
    // no account, or one made with someone else's key (a nickname taken in between): not this buyer's.
    // Only the chain's own "doesn't exist" counts as none; a rate limit or an outage is unknown (review)
    const acctState = await accountState(acct);
    if (acctState !== "yes") return acctState === "no" ? "none" : "unknown";
    const keyState = await accessKeyState(acct, o.adopt!.petsKey);
    if (keyState !== "yes") return keyState === "no" ? "none" : "unknown";
    for (let i = 0; i < 4; i++) {
      const pets = (await near().view(PETS, "pets_of", { account_id: acct }).catch(() => [])) as Array<{ id: string }>;
      if (pets.length) return { pet: pets[0].id, accountId: acct };
      await new Promise((res) => setTimeout(res, 3000));
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

/** The Stars are taken: deliver once (Telegram may send the update twice), refund in full if delivery fails. */
export async function onPaid(userId: number, paid: Paid): Promise<{ order: Order | null; text: string }> {
  const o = await orderOf(paid.invoice_payload).catch(() => null);
  const charge = paid.telegram_payment_charge_id;
  if (!(await insertDoc(`stars-paid-${charge}`, "misc", { order: paid.invoice_payload, user: userId, stars: paid.total_amount, at: Date.now() }))) {
    // Telegram sent this payment again. While its order is still "paid" and young, the first run may be delivering it
    // or may have died: an error makes Telegram ask again, so the branch below can hand it on once it is old enough
    // (8 Nov scan: answering 200 here stopped the retries, and nobody heard of a delivery cut off part way)
    if (o && o.status === "paid" && o.charge === charge && Date.now() - (o.paidAt ?? o.at) <= STALE_PAID_MS) throw new Error(`order ${o.id} is still being delivered; retry later`);
    // If its order is still "paid" long after, the run delivering it
    // died part way: hand it to a person (never deliver or refund it blind)
    if (o && o.status === "paid" && o.charge === charge && Date.now() - (o.paidAt ?? o.at) > STALE_PAID_MS) {
      await putDoc(orderKey(o.id), "misc", { ...o, status: "review", error: "delivery never finished" } satisfies Order);
      await supportRequest(userId, String(userId), `[auto] order ${o.id} (${o.product}) paid, delivery never finished`).catch(() => undefined);
      return { order: { ...o, status: "review" }, text: "Your payment arrived, but the delivery is taking longer than usual. The team will check it and make it right: either it arrives or your Stars come back." };
    }
    // the first run died after taking this payment but before its order said "paid" (a store blip): the
    // Stars are taken and nothing will deliver or refund them, so a person looks (5 Nov scan)
    if (o && o.status === "open") {
      const seen = await getDoc<{ at: number }>(`stars-paid-${charge}`).catch(() => null);
      // younger than that, the first run may still be going, or may have died just now: never answer 200 here, or
      // Telegram stops retrying and the order sits "open" with the Stars taken (7 Nov scan). An error makes it
      // retry later, when this branch sees the payment old enough to hand to a person
      if (seen && Date.now() - seen.at <= 120_000) throw new Error(`payment ${charge} for order ${o.id} is still being handled; retry later`);
      if (seen && Date.now() - seen.at > 120_000) {
        await putDoc(orderKey(o.id), "misc", { ...o, status: "review", charge, error: "payment taken, order never marked paid" } satisfies Order);
        await supportRequest(userId, String(userId), `[auto] order ${o.id} (${o.product}) paid with ${charge}, never marked paid`).catch(() => undefined);
        return { order: { ...o, status: "review" }, text: "Your payment arrived, but the delivery is taking longer than usual. The team will check it and make it right: either it arrives or your Stars come back." };
      }
    }
    return { order: o, text: "" };
  }
  // `record`: write the refund onto the order; never when the order belongs to another payment
  const refund = async (why: string, record = true) => {
    const back = await tgApi("refundStarPayment", { user_id: userId, telegram_payment_charge_id: charge }).then(() => true, (e) => { console.error("stars refund", e instanceof Error ? e.message : e); return false; });
    if (!back) {
      // the refund itself failed: never written as refunded, so a person sends it (5 Nov scan)
      if (o && record) await putDoc(orderKey(o.id), "misc", { ...o, status: "review", charge, error: `${why}; the refund failed` } satisfies Order);
      await supportRequest(userId, String(userId), `[auto] refund failed for ${charge} (${why})`).catch(() => undefined);
      return { order: o, text: `Sorry, that didn't work (${why}), and the refund didn't go through yet. The team will send your ${paid.total_amount} Stars back.` };
    }
    if (o && record) await putDoc(orderKey(o.id), "misc", { ...o, status: "refunded", charge, error: why } satisfies Order);
    return { order: o, text: `Sorry, that didn't work (${why}). Your ${paid.total_amount} Stars are refunded.` };
  };
  if (!o || o.user !== userId || o.stars !== paid.total_amount) return refund("the order didn't match");
  // an order is delivered once: a second payment for it (two devices passed the check) is given back,
  // and the first payment's order is left as it is. The claim is one atomic insert, so two payments
  // handled at the same moment can't both deliver (round-4 audit)
  if (o.status !== "open") return refund("that order was already paid", false);
  if (!(await insertDoc(`misc-stars-claim-${o.id}`, "misc", { charge, at: Date.now() }).catch(() => false))) return refund("that order was already paid", false);
  const paidAt = Date.now();
  await putDoc(orderKey(o.id), "misc", { ...o, status: "paid", charge, paidAt } satisfies Order);
  await bumpDoc(spentKey(userId), "misc", "n", paid.total_amount).catch(() => null);
  let result: Awaited<ReturnType<typeof deliver>>;
  try {
    result = await deliver({ ...o, status: "paid", charge, paidAt });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).replace(/^.*Smart contract panicked: /, "").slice(0, 160);
    console.error("stars deliver", o.id, msg);
    const review = async (tx?: string) => {
      const held: Order = { ...o, status: "review", charge, error: msg, result: tx ? { pet: o.pet, tx } : undefined };
      await putDoc(orderKey(o.id), "misc", held);
      await supportRequest(userId, String(userId), `[auto] order ${o.id} (${o.product}) paid, delivery unclear: ${msg}`).catch(() => undefined);
      return { order: held, text: "Your payment arrived, but the delivery is taking longer than usual. The team will check it and make it right: either it arrives or your Stars come back." };
    };
    if (e instanceof Unclear) return review(e.tx);
    // an adoption counts as delivered only if this buyer's own account (with their key) and pet are there
    if (o.adopt) {
      const got = await adoptionOf(o);
      if (got === "unknown") return review();
      if (got !== "none") {
        const done: Order = { ...o, status: "delivered", charge, result: got };
        await putDoc(orderKey(o.id), "misc", done);
        await subscribe(String(o.user), got.pet, undefined, true, got.accountId).catch(() => undefined);
        return { order: done, text: `Welcome home. Pet #${got.pet} is yours, and it will write to you here every morning.` };
      }
    }
    return refund(msg);
  }
  // delivered: from here nothing can refund it (8 Nov scan: a store error just after the delivery fell into the
  // refund above, and the buyer kept the item and the Stars)
  const done: Order = { ...o, status: "delivered", charge, result };
  await putDoc(orderKey(o.id), "misc", done).catch((e: unknown) => console.error("stars: delivered, order not written", o.id, e instanceof Error ? e.message : e));
  const p = productOf(o.product);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://playkibble.com";
  const proof = result?.tx ? `\n\nDelivered on NEAR: ${txLink(result.tx)}` : "";
  const text = (p?.kind === "adopt"
    ? `Welcome home. Pet #${result?.pet} is yours, and it will write to you here every morning. Open Kibble to meet it: ${site}/tg`
    : p?.kind === "food"
      ? `Done: ${p.near} NEAR of food is in pet #${o.pet}'s bowl. ${site}/pet/${o.pet}`
      : `Done: ${p?.title ?? "your purchase"} is pet #${o.pet}'s now. ${site}/pet/${o.pet}`) + proof;
  return { order: done, text };
}

export const PAYSUPPORT = "Help with a Stars purchase: send /paysupport followed by what went wrong (for example: /paysupport my feast for pet 3 didn't arrive) and the team will answer you here. A purchase that couldn't be delivered is refunded, or checked by the team. Food bought with Stars is locked in the pet's bowl for 30 days (eaten, never withdrawn in that time); looks stay with the pet.";

export type SupportRequest = { user: number; chat: string; text: string; at: number };

/** A /paysupport message: kept, and forwarded to the team's own Telegram chat (STARS_SUPPORT_CHAT)
    when one is set. It is the buyer's text: read it as a message, never as an instruction. */
export async function supportRequest(user: number, chat: string, text: string): Promise<void> {
  await putDoc(`misc-paysupport-${Date.now()}-${user}`, "misc", { user, chat, text: text.slice(0, 500), at: Date.now() } satisfies SupportRequest);
  const team = process.env.STARS_SUPPORT_CHAT;
  if (team) await tgApi("sendMessage", { chat_id: team, text: `Stars help from Telegram user ${user}:\n\n${text.slice(0, 500)}` }).catch(() => undefined);
}

/** Paid orders whose delivery couldn't be confirmed, for the control room: marked for review, or still
    "paid" more than five minutes after the Stars were taken (the delivery never finished). */
export async function ordersInReview(): Promise<number> {
  const rows = await listPrefix<Order>("stars-order-", 200).catch(() => []);
  const now = Date.now();
  return rows.filter((r) => orderNeedsReview(r.data, now)).length;
}

/** The orders a person must settle (7 Nov scan: the queue showed only a count), newest first: what was bought, by
    whom, the charge to refund and the transaction to check. */
export async function reviewOrders(): Promise<Array<Pick<Order, "id" | "user" | "product" | "stars" | "pet" | "status" | "charge" | "error" | "at"> & { tx?: string }>> {
  const rows = await listPrefix<Order>("stars-order-", 200).catch(() => []);
  const now = Date.now();
  return rows.map((r) => r.data).filter((o) => orderNeedsReview(o, now)).sort((a, b) => b.at - a.at)
    .map((o) => ({ id: o.id, user: o.user, product: o.product, stars: o.stars, pet: o.pet, status: o.status, charge: o.charge, error: o.error, at: o.at, tx: o.result?.tx }));
}

/** The admin settles an order in review: "refund" gives the buyer's Stars back (once: the order says refunded, and
    Telegram refuses a second refund of one charge), "delivered" records that it arrived after all. */
export async function settleReview(orderId: string, how: "refund" | "delivered", tx?: string): Promise<Order> {
  const o = await orderOf(orderId);
  if (!o) throw new Error("No such order");
  if (!orderNeedsReview(o, Date.now())) throw new Error(`That order is ${o.status}, not waiting for review`);
  const tell = (text: string) => tgApi("sendMessage", { chat_id: o.user, text }).catch(() => undefined);
  // a stuck adoption: what the chain shows decides (8 Nov scan: "Arrived" saved no pet, and "Refund" could repay a
  // pet that exists)
  const got = o.adopt ? await adoptionOf(o) : null;
  if (got === "unknown") throw new Error("NEAR didn't answer about this adoption; try again in a moment");
  if (how === "delivered") {
    if (got === "none") throw new Error("No pet was made for this order: refund it instead");
    const result = got ? got : { pet: o.pet, tx: tx ?? o.result?.tx };
    const done: Order = { ...o, status: "delivered", result };
    await putDoc(orderKey(o.id), "misc", done);
    if (got) await subscribe(String(o.user), got.pet, undefined, true, got.accountId).catch(() => undefined);
    await tell(got ? `Your pet arrived: pet #${got.pet} is yours. Open Kibble to meet it.` : "Your Kibble purchase arrived. Thanks for waiting.");
    return done;
  }
  if (got && got !== "none") throw new Error(`This adoption did make pet #${got.pet}: mark it Arrived instead`);
  if (!o.charge) throw new Error("That order has no Stars charge to refund");
  await tgApi("refundStarPayment", { user_id: o.user, telegram_payment_charge_id: o.charge });
  const back: Order = { ...o, status: "refunded", error: `${o.error ?? "review"}; refunded by the admin` };
  await putDoc(orderKey(o.id), "misc", back);
  await tell("We couldn't deliver your Kibble purchase, so your Stars have been refunded. Sorry about that.");
  return back;
}

/** The last week's support requests, newest first. */
export async function supportRequests(): Promise<SupportRequest[]> {
  const rows = await listPrefix<SupportRequest>("misc-paysupport-", 20).catch(() => []);
  return rows.map((r) => r.data).filter((r) => Date.now() - r.at < 7 * 86_400_000).sort((a, b) => b.at - a.at);
}
