import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { BRAIN, cached, forget, getPetView, near, type PetView } from "./near";
import { wornMap } from "./looks";
import { signerNetwork, signerRetry } from "./rpc-net";
import { getDoc, putDoc } from "./db";
import { salesCloseMs, weekOf } from "./lottery-math";

/* The weekly pet lottery (Isaac, 4 Nov): reads of lottery.kibble.near for the page, and the hourly step
   that keeps it moving (lotteryTick): open the week on Monday, draw after Saturday 18:00 UTC, send each
   winner its share and the fees to the treasury. Every one of those calls is open to anyone on the
   contract; the brain only pays the gas. Nothing here can pick the pet or move the pot elsewhere. */

export const LOTTERY = process.env.LOTTERY_CONTRACT ?? "lottery.kibble.near";

export type Drawn = {
  seed: string; block: string; at: string; index: number; pet: string; winning_tickets: string;
  fee: string; carry_in: string; prize: string; share: string; carry_out: string;
};
export type LotteryWeek = {
  week: string; opens_at: string; closes_at: string; draw_at: string; /** from the 14 Dec contract on: tickets can be refunded until this time */ refund_until?: string; price: string; opening: boolean; sales: string; tickets: string;
  entrants: Array<[string, string]>; pot: string; drawn: Drawn | null;
};
export type LotteryConfig = {
  admin: string; pets: string; treasury: string; next_price: string; next_draw_delay_min: number; fee_bps: number; carry: string; fees_owed: string;
  held: string; spare: string; next_draw: string; current_week: string;
};

const missing = (e: unknown) => /does not exist|UNKNOWN_ACCOUNT|CodeDoesNotExist|MethodNotFound|wasm code/i.test(e instanceof Error ? e.message : String(e));
async function view<T>(method: string, args: Record<string, unknown> = {}): Promise<T | null> {
  try {
    return (await near().view(LOTTERY, method, args)) as T;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** The contract's config, or null while lottery.kibble.near isn't deployed. */
export const lotteryConfig = () => cached("lottery:config", 5_000, () => view<LotteryConfig>("config"));
export const lotteryWeek = (w: number) => cached(`lottery:week:${w}`, 5_000, () => view<LotteryWeek>("week", { week: String(w) }));
export const ticketsOf = (w: number, account: string) => view<Array<[string, string]>>("tickets_of", { week: String(w), account });
export const payoutOf = (w: number, account: string) => view<{ tickets: string; amount: string; paid: boolean }>("payout", { week: String(w), account });
const buyersPage = (w: number, pet: string, from: number) => view<Array<[string, string]>>("buyers", { week: String(w), pet_id: pet, from_index: from, limit: 200 });

export type LotteryPet = { id: string; name: string; species: PetView["species"]; palette: string; level: number; outfit: string[]; looks: ReturnType<typeof wornMap> };
/** Every entered pet's name and look (the contract holds only ids): a retired pet shows by its number. */
export async function entrantPets(ids: string[]): Promise<Record<string, LotteryPet | null>> {
  const out: Record<string, LotteryPet | null> = {};
  await Promise.all(ids.map(async (id) => {
    const v = await cached(`lottery:pet:${id}`, 600_000, () => getPetView(id).catch(() => null));
    out[id] = v ? { id, name: v.name, species: v.species, palette: v.palette, level: v.level, outfit: v.outfit ?? [], looks: wornMap(v.looks) } : null;
  }));
  return out;
}

/** The page's state: this week (null before it opens), the latest drawn week, and the config. */
export async function lotteryState(now = Date.now()) {
  const cfg = await lotteryConfig();
  if (!cfg) return null;
  const w = weekOf(now);
  const [current, ...back] = await Promise.all([w, w - 1, w - 2, w - 3, w - 4].map((x) => lotteryWeek(x).catch(() => null)));
  const past = back.filter((x): x is LotteryWeek => !!x?.drawn);
  return { cfg, week: w, current, past };
}

// ------------------------------------------------------------------ the hourly step

let signer: Near | undefined;
/** brain.kibble.near's function-call key for the lottery (open_week, draw, pay, withdraw_fees: all open to
    anyone), or null while it isn't set. */
function brainForLottery(): Near | null {
  const key = process.env.BRAIN_LOTTERY_KEY;
  if (!key) return null;
  if (!signer) signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [BRAIN]: key }), defaultSignerId: BRAIN });
  return signer;
}

/** Open this week, draw any week whose sales closed, pay its winners, send the fees. Each step is safe
    to run again: the contract refuses a second open, draw or payment. */
/** The contract's refusals that mean another pass got there first (contracts/lottery/src/lib.rs). */
const DONE_ALREADY = /already open|being read right now|being drawn right now|Already paid|week has been drawn/i;

export async function lotteryTick(now = Date.now()): Promise<Record<string, unknown>> {
  const cfg = await lotteryConfig();
  if (!cfg) return { skipped: "lottery.kibble.near isn't deployed yet" };
  const brain = brainForLottery();
  if (!brain) return { skipped: "BRAIN_LOTTERY_KEY is not set" };
  const done: Record<string, unknown> = {};
  let failures = 0;
  const w = weekOf(now);
  const call = async (method: string, args: Record<string, unknown>, gas: `${number} Tgas`) => {
    try {
      // pay's transfer can fail and its callback then answers false: the share stays owed, so say so
      const out = (await brain.call(LOTTERY, method, args, { gas })) as { status?: { SuccessValue?: string } } | undefined;
      const v = out?.status?.SuccessValue;
      if (!v || Buffer.from(v, "base64").toString() !== "false") return "ok";
      failures++;
      return method === "pay" ? "the transfer failed; the share stays owed" : "the call answered false";
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 160);
      // the 2-minute knock and the hourly pass can overlap: a refusal because the other one just did it is
      // not a failure (and doesn't count against a winner's payout tries)
      if (DONE_ALREADY.test(msg)) return "ok (already done)";
      failures++;
      return msg;
    }
  };
  // a failed read (an RPC blip) skips that part of the step rather than ending the whole tick
  const miss = (what: string) => (e: unknown) => { failures++; done[`read ${what}`] = (e instanceof Error ? e.message : String(e)).slice(0, 160); return undefined; };
  const cur = await lotteryWeek(w).catch(miss(`week ${w}`));
  // open the week (Monday, or as soon as the step runs), never once its sales have closed: each call reads
  // one page of 20 pets, so it is called until the week is open
  if (cur !== undefined && (!cur || cur.opening) && now < salesCloseMs(w)) {
    for (let i = 0; i < 60; i++) {
      const r = await call("open_week", {}, "200 Tgas");
      forget(`lottery:week:${w}`);
      const wk = await lotteryWeek(w).catch(() => null);
      if (wk && !wk.opening) { done.open = `open with ${wk.entrants.length} pets`; break; }
      if (r !== "ok") { done.open = r; break; }
    }
  }
  // the earliest week to draw: from next_draw up to last week, the first that sold
  for (let x = Number(cfg.next_draw); x < w; x++) {
    const wk = await lotteryWeek(x).catch(miss(`week ${x}`));
    if (wk === undefined) break;
    if (!wk || BigInt(wk.tickets) === 0n || wk.drawn) continue;
    done[`draw ${x}`] = await call("draw", { week: String(x) }, "150 Tgas");
    break;
  }
  // this week's own draw once its draw time (fixed on chain when it opened: the close plus the delay) has come, and
  // 30 s more: the block clock can trail ours, and a "Not yet" refusal marked the step failed (7 Nov scan)
  if (cur && !cur.drawn && BigInt(cur.tickets) > 0n && now >= Number(BigInt(cur.draw_at) / 1_000_000n) + 30_000) done[`draw ${w}`] = await call("draw", { week: String(w) }, "150 Tgas");
  forget(`lottery:week:${w}`);
  // pay the winners of the last few drawn weeks
  let paid = 0;
  for (const x of [w, w - 1, w - 2, w - 3]) {
    forget(`lottery:week:${x}`);
    const wk = await lotteryWeek(x).catch(miss(`week ${x}`));
    const d = wk?.drawn;
    if (!d || BigInt(d.share) === 0n) continue;
    for (let from = 0; ; from += 200) {
      const page = (await buyersPage(x, d.pet, from).catch(miss(`buyers ${x}`))) ?? [];
      for (const [account] of page) {
        const p = await payoutOf(x, account).catch(miss(`payout ${x} ${account}`));
        if (!p || p.paid || BigInt(p.amount) === 0n) continue;
        // a winner whose transfer keeps failing (a deleted account) is tried three times, then once a day,
        // so it doesn't cost the brain gas every tick; anyone can still call pay for it
        const tk = `lottery-pay-tries:${x}:${account}`;
        const tries = await getDoc<{ n: number; at: number }>(tk).catch(() => null);
        if (tries && tries.n >= 3 && now - tries.at < 86_400_000) continue;
        const r = await call("pay", { week: String(x), account }, "30 Tgas");
        if (r === "ok") paid++;
        else if (r.startsWith("ok")) continue;
        else {
          done[`pay ${x} ${account}`] = r;
          await putDoc(tk, "misc", { n: (tries?.n ?? 0) + 1, at: now }).catch(() => undefined);
        }
      }
      if (page.length < 200) break;
    }
  }
  if (paid) done.paid = paid;
  forget("lottery:config");
  const after = await lotteryConfig().catch(miss("config"));
  // the contract keeps 1 NEAR beyond storage and what it owes (RESERVE): only more than that can go
  if (after && BigInt(after.fees_owed) > 0n && BigInt(after.spare) > 10n ** 24n) done.fees = await call("withdraw_fees", {}, "30 Tgas");
  forget("lottery:config");
  // the control room (app/api/town/hunger) marks a step red on a "… failed: …" line
  if (failures) done.problem = `lottery failed: ${failures} call${failures === 1 ? "" : "s"} or read${failures === 1 ? "" : "s"} went wrong`;
  return Object.keys(done).length ? done : { idle: true };
}
