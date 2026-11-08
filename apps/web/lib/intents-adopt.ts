import "server-only";
import { getDoc, insertDoc, listPrefix, putDoc, bumpDoc, takeLease, releaseLease } from "./db";
import { claimMatches } from "./claim-code";
import { status, type Delivery, type Status } from "./intents";
import { NAME_TAKEN, PETS, accessKeyState, adoptionPrice, nameFree, near, type PetView } from "./near";
import { SPONSOR, adoptPaidGuest, mintOnly, unwrapWnear, type GuestResult } from "./guest";
import { validPetName } from "./name-rule";

/* Adopt from another chain, server-settled (Isaac, 2 Nov; no contract change). 1-Click swaps the buyer's
   coin into wNEAR and sends it, as a plain ft_transfer with no message, to the sponsor account. When the
   swap reports SUCCESS, the browser that holds the quote's claim secret asks the status route to finish:
   the sponsor unwraps what arrived and runs the same adoption a code runs (a guest account and the mint),
   or mints straight to the buyer's own NEAR account. Once per deposit, and a name taken in between keeps
   the payment as "paid, unminted" until the buyer picks another. */

/** Kibble's 2% on the swap, as on feeds and bets. */
export const ADOPT_FEE_BPS = 200;
const NEAR_ = 10n ** 24n;
/** A guest account's storage and gas (lib/guest.ts ACCOUNT_FUND), paid by the buyer here, not the shelter. */
export const GUEST_FUND = NEAR_ / 10n;
/** The sponsor's own gas for the unwrap, the account and the mint. */
export const GAS_RESERVE = NEAR_ / 50n;
/** How many times a failed near_withdraw is tried before it is left for the admin. */
export const UNWRAP_TRIES = 3;

/** What the sponsor must receive to be made whole: the contract's mint fee and least first bowl, plus the
    guest account's fund when one is made, plus the gas. 1-Click's and Kibble's fees are charged on the
    input side of an EXACT_OUTPUT swap (docs: fee-config), so this is exactly the amount out asked for. */
export function adoptionNeed(price: { mintFee: bigint; minFood: bigint }, guest: boolean): bigint {
  return price.mintFee + price.minFood + (guest ? GUEST_FUND : 0n) + GAS_RESERVE;
}

export function adoptionDelivery(): Delivery {
  return { recipient: SPONSOR, feeBps: ADOPT_FEE_BPS, exactOut: true };
}

export const NEAR_ACCOUNT = /^(?=.{2,64}$)(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

export type AdoptQuote = {
  name: string;
  nick?: string;
  /** <nick>.guests.kibble.near, fixed when the quote was made */
  accountId?: string;
  petsKey?: string;
  arenaKey?: string;
  ownerAccount?: string;
  claim: string;
  at: number;
  /** yocto the sponsor must receive */
  need: string;
  /** closed: 1-Click refunded or expired it, so nothing is owed and the sweep stops asking */
  state?: "paid-unminted" | "short" | "done" | "closed";
  /** yocto that arrived for a short deposit, kept as the buyer's credit */
  credit?: string;
  error?: string;
  result?: GuestResult;
  /** mints tried for this deposit that failed; a few, and the sweep leaves it for the admin */
  tries?: number;
  /** paid through RHEA instead of 1-Click (lib/rhea-swap.ts, 7 Nov): the order to ask about, and the least wNEAR
      it guarantees (counted as what arrived); `hash` once the buyer's wallet has sent it */
  rhea?: { chainId: number; sender: string; orderId: string; router: string; minOut: string; amountIn: string; depositAddress: string; hash?: string };
};
/** A mint the chain will refuse every time: tried once, never again, the payment kept as credit. */
const REFUSED = /cannot own a pet|Smart contract panicked|GuestPanic|FunctionCallError/i;
/** Failed mints before the sweep stops trying (the buyer's own page still can, by hand). */
const MINT_TRIES = 3;
export const adoptKey = (depositAddress: string) => `intents-adopt-${depositAddress}`;

/** `credit`: the deposit is kept on record (paid, nothing minted) and polling can stop; Kibble finishes or refunds it. */
export type Settled = Status & { adopt?: { result?: GuestResult; needName?: boolean; pending?: boolean; credit?: boolean; error?: string } };

/** The status of an adoption deposit, finishing the adoption when the swap has landed and the caller holds the
    claim secret. Safe to call again and again: the adoption runs under a lease, its outcome is kept, and a
    repeat returns the kept pet. */
export async function settleAdoption(depositAddress: string, secret: string | null, newName?: string): Promise<Settled> {
  const rec = await getDoc<AdoptQuote>(adoptKey(depositAddress)).catch(() => null);
  const s = await statusOf(depositAddress, rec);
  if (!rec || s.status !== "SUCCESS") return s;
  // anyone can read a deposit address off the chain; only the quote's browser may finish (or rename) it
  if (!(await claimMatches({ claim: rec.claim }, secret))) return { ...s, adopt: { error: "This payment belongs to another browser's adoption." } };
  return finish(depositAddress, rec, s, newName);
}

/** The adoption itself, once the swap has landed: for the claim holder's poll (settleAdoption) and for the town
    clock's sweep (sweepAdoptions), under the same lease, so the two can never both mint. */
async function finish(depositAddress: string, rec: AdoptQuote, s: Status, newName?: string): Promise<Settled> {
  if (rec.state === "done" && rec.result) return { ...s, adopt: { result: rec.result } };

  const lock = `intents-adopt-lock-${depositAddress}`;
  // longer than any NEAR transaction can hang (the RPC gives up within a minute or two): while a mint may still be
  // in flight, no second poll may start one
  const owner = await takeLease(lock, 5 * 60_000);
  if (!owner) return { ...s, adopt: { pending: true } };
  try {
    // read again under the lease: a parallel call may have finished it a moment ago
    const cur = (await getDoc<AdoptQuote>(adoptKey(depositAddress)).catch(() => null)) ?? rec;
    if (cur.state === "done" && cur.result) return { ...s, adopt: { result: cur.result } };
    // a credit (short, or a mint the chain refused) is settled by hand: no further mint from here
    if (cur.state === "short") return { ...s, adopt: { credit: true, error: `${cur.error ?? "No pet was minted"}. Your payment is kept as credit for this deposit (${depositAddress.slice(0, 10)}…): send /paysupport to the Kibble bot on Telegram with this deposit address, and it is finished or refunded.` } };

    const d = (s.swapDetails ?? {}) as Record<string, unknown>;
    // a SUCCESS that doesn't yet say how much arrived (1-Click fills swapDetails a moment after) is asked again,
    // never read as nothing
    if (!/^\d+$/.test(String(d.amountOut ?? ""))) return { ...s, adopt: { pending: true } };
    const arrived = BigInt(String(d.amountOut));
    // the wNEAR back into NEAR, under the lease, retried on a later poll until it has gone through once (a repeat
    // after a withdraw that landed but errored only turns more of the sponsor's own wNEAR into its own NEAR), and
    // given up after a few failures: the mint runs from the sponsor's NEAR either way, and the admin sees the mark
    const unwrapKey = `intents-adopt-unwrap-${depositAddress}`;
    const unwrapped = await getDoc<{ ok?: boolean; tries?: number }>(unwrapKey).catch(() => null);
    if (arrived > 0n && !unwrapped?.ok && (unwrapped?.tries ?? 0) < UNWRAP_TRIES) {
      const tries = (unwrapped?.tries ?? 0) + 1;
      await unwrapWnear(arrived).then(
        () => putDoc(unwrapKey, "misc", { amount: arrived.toString(), at: Date.now(), ok: true, tries }),
        (e) => putDoc(unwrapKey, "misc", { amount: arrived.toString(), at: Date.now(), ok: false, tries, error: e instanceof Error ? e.message.slice(0, 200) : String(e) }),
      ).catch(() => undefined);
    }

    if (arrived < BigInt(cur.need)) {
      // never minted short, never dropped: the deposit stays on record as the buyer's credit
      await putDoc(adoptKey(depositAddress), "misc", { ...cur, state: "short", credit: arrived.toString(), error: `arrived ${arrived}, needed ${cur.need}` });
      const fmt = (y: bigint) => (Number(y / 10n ** 18n) / 1e6).toString();
      return { ...s, adopt: { credit: true, error: `Only ${fmt(arrived)} of the ${fmt(BigInt(cur.need))} NEAR the adoption costs arrived, so no pet was minted. It is kept as your credit for this deposit (${depositAddress.slice(0, 10)}…): send /paysupport to the Kibble bot on Telegram with this deposit address, and it is finished or refunded.` } };
    }

    const name = (newName ?? cur.name).trim();
    if (!validPetName(name)) return { ...s, adopt: { needName: true, error: "Name must be 2 to 24 letters, digits, spaces, apostrophes or dashes" } };
    // a pet already made for this deposit (a mint that timed out after landing) is the answer, not a second mint
    const already = await mintedFor(depositAddress, { ...cur, name });
    if (already) return { ...s, adopt: { result: await done(depositAddress, { ...cur, name }, already) } };
    if ((await nameFree(name)) === false) {
      await putDoc(adoptKey(depositAddress), "misc", { ...cur, name, state: "paid-unminted", error: NAME_TAKEN });
      return { ...s, adopt: { needName: true, error: `${NAME_TAKEN}. Your payment is safe: choose another name to finish.` } };
    }
    let rec2: AdoptQuote = { ...cur, name };
    try {
      let result: GuestResult;
      if (rec2.ownerAccount) result = await mintOnly(rec2.ownerAccount, name);
      else {
        try {
          result = await adoptPaidGuest(rec2.accountId!, name, rec2.petsKey!, rec2.arenaKey!);
        } catch (e) {
          // another adoption took the nickname after this quote: the keys are the buyer's, so a fresh
          // account name for them is as good, and the record moves to it before anything is made
          if (!(e instanceof Error && /nickname is taken/.test(e.message))) throw e;
          rec2 = { ...rec2, accountId: `${(rec2.nick ?? "pet").slice(0, 18).replace(/-+$/, "")}-${Math.random().toString(36).slice(2, 6)}.${SPONSOR}` };
          await putDoc(adoptKey(depositAddress), "misc", rec2);
          result = await adoptPaidGuest(rec2.accountId!, name, rec2.petsKey!, rec2.arenaKey!);
        }
      }
      return { ...s, adopt: { result: await done(depositAddress, rec2, result) } };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const taken = /name/i.test(msg) && /taken|exists|already/i.test(msg) && !/nickname/i.test(msg);
      // a refusal the chain will repeat (an owner it will not accept) is not tried again: a paid transaction each time
      if (!taken && REFUSED.test(msg)) {
        await putDoc(adoptKey(depositAddress), "misc", { ...rec2, state: "short", credit: arrived.toString(), error: msg.slice(0, 200), tries: (cur.tries ?? 0) + 1 });
        return { ...s, adopt: { credit: true, error: `The mint was refused (${msg.slice(0, 80)}), so no pet was made. Your payment is kept as credit for this deposit (${depositAddress.slice(0, 10)}…): send /paysupport to the Kibble bot on Telegram with this deposit address, and it is finished or refunded.` } };
      }
      // a name taken at the last moment, or any other failure: the payment stays here, paid and unminted. A shelter
      // being topped up or an RPC that didn't answer isn't a failed try (5 Nov scan: three of those gave up on a paid pet)
      // (with the fresh account name, when the nickname race moved it, so a landed mint is found there)
      await putDoc(adoptKey(depositAddress), "misc", { ...rec2, state: "paid-unminted", error: msg.slice(0, 200), tries: taken || /paused|didn't answer|try again in a moment/i.test(msg) ? cur.tries : (cur.tries ?? 0) + 1 });
      // the shelter's own wording for a low balance tells a code holder to use a wallet; this buyer has already paid
      const said = /paused/.test(msg) ? "The shelter is being topped up for a moment." : msg;
      return { ...s, adopt: taken ? { needName: true, error: `${NAME_TAKEN}. Your payment is safe: choose another name to finish.` } : { error: `${said} Your payment is safe; this page tries again.` } };
    }
  } finally {
    await releaseLease(lock, owner);
  }
}

/** A pet an earlier try already minted for this deposit (one that landed after its call errored). A guest account
    counts only when it holds this deposit's own key (another deposit may have made one by the same nickname); the
    buyer's own account only a pet of this name born after the quote; and never a pet another deposit has claimed. */
async function mintedFor(depositAddress: string, rec: AdoptQuote): Promise<GuestResult | null> {
  const account = rec.ownerAccount ?? rec.accountId;
  if (!account) return null;
  if (!rec.ownerAccount) {
    const ks = await accessKeyState(account, rec.petsKey ?? "");
    // not knowing is not "no pet there": a second mint on a flaky RPC would be the costly answer
    if (ks === "unknown") throw new Error("NEAR didn't answer just now. Try again in a moment.");
    if (ks !== "yes") return null;
  }
  const pets = (await near().view(PETS, "pets_of", { account_id: account }).catch(() => [])) as PetView[];
  const fits = rec.ownerAccount ? pets.filter((p) => p.name === rec.name && Number(p.born_at ?? 0) / 1e6 >= rec.at - 60_000) : pets;
  for (const pet of fits) {
    const owner = await getDoc<{ depositAddress?: string }>(petClaimKey(pet.id)).catch(() => null);
    if (!owner || owner.depositAddress === depositAddress) return { accountId: account, pet, createTx: "", mintTx: "" };
  }
  return null;
}
const petClaimKey = (petId: string) => `intents-adopt-pet-${petId}`;

async function done(depositAddress: string, rec: AdoptQuote, result: GuestResult): Promise<GuestResult> {
  // one deposit per pet: a second deposit can never be closed with a pet the first one paid for
  if (!(await insertDoc(petClaimKey(result.pet.id), "misc", { depositAddress, at: Date.now() }))) {
    const owner = await getDoc<{ depositAddress?: string }>(petClaimKey(result.pet.id));
    if (owner?.depositAddress !== depositAddress) throw new Error("That pet belongs to another payment.");
  }
  await putDoc(adoptKey(depositAddress), "misc", { ...rec, state: "done", result, error: undefined });
  await bumpDoc("misc-intents-adoptions", "misc", "n", 1).catch(() => null);
  return result;
}

/** The swap's status. A RHEA order rides NEAR Intents (its order is a 1-Click deposit address), so it is read
    from 1-Click itself, hash or no hash (8 Nov scan: a payment whose hash never reached the server was closed
    as unpaid, and its pet never made), and it counts only if 1-Click shows the sponsor receiving wNEAR, with
    1-Click's own figure for what arrived. 1-Click otherwise. */
export async function statusOf(id: string, rec: AdoptQuote | null): Promise<Status> {
  if (!rec?.rhea) return status(id);
  const dep = rec.rhea.depositAddress;
  if (!dep) return { status: "FAILED" };
  const s = await status(dep);
  const q = s.quoteResponse?.quoteRequest;
  // no quote in the answer is not knowing, so it is asked again; a quote paying anyone else, or in anything but
  // wNEAR, never makes a pet
  if (!q) throw new Error("1-Click's status for this RHEA order came without its quote; asked again later");
  if (q.recipient !== SPONSOR || q.destinationAsset !== "nep141:wrap.near") return { status: "FAILED" };
  return s;
}

export async function priceForAdoption(guest: boolean) {
  const price = await adoptionPrice();
  return { price, need: adoptionNeed(price, guest) };
}

/** How long the sweep keeps asking about a quote: its hour to deposit, a slow chain's settling, and room to spare. */
export const SWEEP_WINDOW_MS = 48 * 60 * 60_000;
/** The quote's deposit hour (lib/intents.ts quoteBody deadline) and an hour more for a deposit already sent. */
const UNPAID_AFTER_MS = 2 * 60 * 60_000;
const ENDED = ["REFUNDED", "FAILED", "EXPIRED", "INCOMPLETE_DEPOSIT"];

/** The town clock's sweep (every two minutes, /api/adopt/intents/sweep): finishes paid adoptions whose browser
    never came back. No claim is needed to mint what was paid for; nothing is returned but counts, so no key,
    claim or pet leaves here. A name taken since the quote is left for the buyer's own page to rename. */
/** The sweep's own budget: the platform cuts a request at about a minute, and an adoption is two transactions. */
const SWEEP_BUDGET_MS = 45_000;
const FINISH_NEEDS_MS = 25_000;
export async function sweepAdoptions(now = Date.now(), max = 25, lookups = 80, budgetMs = SWEEP_BUDGET_MS): Promise<{ checked: number; minted: number; closed: number; waiting: number }> {
  const out = { checked: 0, minted: 0, closed: 0, waiting: 0 };
  // the prefix also holds the locks, unwrap marks and pet claims: a quote record is the one with a claim and a price
  const docs = await listPrefix<AdoptQuote>("intents-adopt-", 500);
  // the paid ones first (a page that died mid-mint), then the oldest quotes, so fresh unpaid quotes never starve them
  const quotes = docs.filter(({ data: rec }) => rec?.claim && rec.need && typeof rec.at === "number").sort((a, b) => Number(b.data.state === "paid-unminted") - Number(a.data.state === "paid-unminted") || a.data.at - b.data.at);
  let settled = 0;
  for (const { key, data: rec } of quotes) {
    if (settled >= max || out.checked >= lookups || Date.now() - now > budgetMs) break;
    if (rec.state === "done" || rec.state === "short" || rec.state === "closed") continue;
    if (now - rec.at > SWEEP_WINDOW_MS) continue;
    if (rec.state === "paid-unminted" && (rec.error === NAME_TAKEN || (rec.tries ?? 0) >= MINT_TRIES)) continue;
    const depositAddress = key.slice("intents-adopt-".length);
    out.checked++;
    try {
      const s = await statusOf(depositAddress, rec);
      if (ENDED.includes(s.status)) {
        await putDoc(adoptKey(depositAddress), "misc", { ...rec, state: "closed", error: s.status });
        out.closed++;
        continue;
      }
      // never paid inside its hour: 1-Click refunds a late deposit itself, so nothing will ever be owed
      if (s.status === "PENDING_DEPOSIT" && now - rec.at > UNPAID_AFTER_MS) {
        await putDoc(adoptKey(depositAddress), "misc", { ...rec, state: "closed", error: "never paid" });
        out.closed++;
        continue;
      }
      if (s.status !== "SUCCESS") { out.waiting++; continue; }
      // an adoption cut off half-way costs a try without a real failure: not started without the time for it
      if (Date.now() - now > budgetMs - FINISH_NEEDS_MS) { out.waiting++; break; }
      settled++;
      const r = await finish(depositAddress, rec, s);
      if (r.adopt?.result) out.minted++;
      else out.waiting++;
    } catch {
      out.waiting++; // 1-Click or NEAR didn't answer: the next run asks again
    }
  }
  return out;
}
