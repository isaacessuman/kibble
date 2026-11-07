import "server-only";
import { deleteOlder, getDoc, putDoc } from "./db";
import { getPetsPage, getTotalPets, type PetView } from "./near";
import { fromView } from "./live";
import { formsIndex, settleForm, snapshot } from "./care";
import { chatOwns, sendPing, subscriptions, telegramConfigured } from "./telegram";
import { tickSavings, jarOf, toNear } from "./savings";
import { oddsTick, riddleSettleTick } from "./odds-ops";
import { expireStaleChallenges, openDuels } from "./arena";
import { notifyChallenge } from "./duel-notify";
import { pruneArena, retryOwedLegs } from "./arena-prune";
import { refreshStats } from "./stats";
import { grantStreakLooks } from "./streak";
import { rivalryTick } from "./rivalry";
import { grantCirclePins } from "./circle";
import { recordKlpPrice } from "./klp-history";
import { retryPrizes } from "./tournament";
import { republishPending } from "./nearfs";

/* The hourly check. It moves the savings cycle along (lib/savings.ts), then for every pet it notes a hungry or asleep day in the care log and lets a pet
   that reached level 5 grow up. For pets someone follows on Telegram it sends the hunger ping:
   the pet's hungry clip and a line in its own voice, with Feed and Say hi buttons. One ping per
   hungry spell: it waits until the pet has been fed again before it can ask again, and never more
   than once in PING_GAP. */

const PING_GAP = 12 * 60 * 60 * 1000;
type Mark = { at: number };

export const HOURLY_STEPS = ["savings", "pets", "pings", "odds", "expire", "prune", "rivals", "stats", "riddles", "riddlestats", "ledger", "elo", "oddsriddle", "orders", "feeds", "lottery"] as const;
export type HourlyStep = (typeof HOURLY_STEPS)[number];

/** One step of the hourly check. The background town clock calls them one request at a time, so
    no single request runs long; `checkHunger` runs them all in one go for the admin button. */
export async function hourlyStep(step: HourlyStep, now = Date.now()): Promise<Record<string, unknown>> {
  switch (step) {
    // the savings cycle first: a jar that pays out can wake a pet before its hunger is counted
    case "savings":
      return { savings: await tickSavings().catch((e) => `tick failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    case "pets": {
      // prizes and NEARFS uploads first: the loop over every pet below may run into the request's cut-off
      // as the town grows, and these two must not wait behind it (7 Nov scan)
      const prize = await retryPrizes(now).catch((e: unknown) => `prize retry failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`);
      const nearfs = await republishPending().catch(() => null);
      const views = await allPets();
      const grown = await formsIndex().catch(() => ({} as Record<string, string>));
      let hungry = 0, grew = 0, earned = 0;
      for (const v of views) {
        if (v.mood === "hungry" || v.mood === "asleep") {
          if (v.mood === "hungry") hungry++;
          await snapshot(v.id, v.mood, now).catch(() => undefined);
        }
        if (v.level >= 5 && !grown[v.id] && (await settleForm(fromView(v)).catch(() => null))) grew++;
        // streak looks (7 and 30 days): earned, never sold
        earned += (await grantStreakLooks(v.id).catch(() => [] as string[])).length;
      }
      return { looked: views.length, hungry, grew, earned, ...(prize ? { prize } : {}), ...(nearfs ? { nearfs } : {}) };
    }
    case "pings": {
      // challenges the site didn't announce (house pets, other clients): each open one, once per chat
      let challenged = 0;
      for (const d of await openDuels().catch(() => [])) challenged += await notifyChallenge(d).catch(() => 0);
      return { pinged: await pings(now).catch((e: unknown) => `pings failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`), challenged };
    }
    // the weekly riddle factory: a few checked riddles per step until the week has its hundred (lib/riddle-factory.ts)
    case "riddles": {
      const { factoryStep } = await import("./riddle-factory");
      const step = await factoryStep();
      // a finished week (or the first bulk batch) grows the bank: propose it as the duels' next pools, which
      // the arena holds a day in the open before any duel may use them
      if (!step.done) return step;
      const { proposeIfGrown } = await import("./duel-pool-versions");
      return { ...step, pools: await proposeIfGrown().catch((e: unknown) => ({ proposed: false, why: e instanceof Error ? e.message.slice(0, 120) : "failed" })) };
    }
    // riddle quality control: the duels and Sundays settled since last hour counted per riddle, then the
    // retired list and measured difficulties rebuilt (lib/riddle-quality.ts)
    case "riddlestats": {
      const { refreshRiddleStats } = await import("./riddle-quality");
      return { riddleStats: await refreshRiddleStats(now).catch((e: unknown) => `riddle stats failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    // each pet's ledger from the chain: new transactions folded in (lib/ledger.ts)
    case "ledger": {
      const { refreshLedger } = await import("./ledger");
      return { ledger: await refreshLedger().catch((e: unknown) => `ledger failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    // skill ratings from every settled duel and Sunday match: new duels folded in (lib/elo.ts)
    case "elo": {
      const { refreshElo } = await import("./elo");
      return { elo: await refreshElo(now).catch((e: unknown) => `elo failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    case "orders": {
      // standing orders (lib/orders.ts): the rules owners signed, run under the contract's own checks
      const { ordersTick } = await import("./orders");
      return { orders: await ordersTick(now).catch((e: unknown) => `orders failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    case "lottery": {
      // the weekly pet lottery (lib/lottery.ts): open the week, draw after Saturday 18:00 UTC, pay winners
      const { lotteryTick } = await import("./lottery");
      return { lottery: await lotteryTick(now).catch((e: unknown) => `lottery failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    case "feeds": {
      // hired errands (lib/hired.ts): the arena feeds the pets whose sitters' day is due
      const { feedsTick } = await import("./hired");
      return { feeds: await feedsTick(now).catch((e: unknown) => `feeds failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    }
    case "oddsriddle":
      return { oddsriddle: await riddleSettleTick(now).catch((e: unknown) => `odds riddle failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    case "odds":
      return { odds: await oddsTick(now).catch((e: unknown) => `odds failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`) };
    case "expire":
      return { expired: await expireStaleChallenges(now).catch(() => 0) };
    // ended duels and jobs past their 30 days, cleared so the arena gets its storage back; and any
    // duel money leg that failed on the pets contract, sent again (retry_leg)
    case "prune":
      return {
        pruned: await pruneArena().catch((e: unknown) => `prune failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
        legs: await retryOwedLegs().catch((e: unknown) => `leg retry failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
        // short-lived store rows: rate-limit buckets (the longest window is a day) and spent sign-in nonces
        // (a signed message is good for ten minutes), both kept two days to be safe
        // and hourly claims: a sponsored meal's feed run (misc-feedclaim-) and a pair's meet (misc-meet-), one per hour
        store: await Promise.all(["misc-rate-", "misc-nep413-", "misc-feedclaim-", "misc-meet-", "misc-tg-update-"].map((p) => deleteOlder(p, now - 2 * 86_400_000))).then(([rate, nonces, feedclaims, meets, tg]) => ({ rate, nonces, feedclaims, meets, tg })).catch((e: unknown) => `store clean-up failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
      };
    case "rivals":
      return {
        rivals: await rivalryTick(now).catch((e: unknown) => `rivalries failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
        // care circles with three friends feeding this week earn their pet the circle pin frame
        pins: await grantCirclePins().catch((e: unknown) => `circle pins failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
      };
    // last: read more of the chain's history for the public stats page (nearblocks, a few pages an hour)
    case "stats":
      return {
        stats: await refreshStats(now).catch((e: unknown) => `stats failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
        // one KLP price reading a day, for the Earn page's 7-day APR
        klp: await recordKlpPrice(now).catch((e: unknown) => `klp failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
        // the accounts that pay gas for the scheduled work: a dry one stops duels, uploads and orders together
        gas: await lowGas(now).catch((e: unknown) => `gas check failed: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`),
      };
  }
}

async function allPets(): Promise<PetView[]> {
  const total = await getTotalPets().catch(() => 0);
  const views: PetView[] = [];
  for (let from = 0; from < total + 20; from += 100) {
    const page = await getPetsPage(from, 100).catch(() => [] as PetView[]);
    views.push(...page);
    if (page.length < 100) break;
  }
  return views;
}

/** Hunger pings to Telegram followers, within a time budget so a crowd of chats can't hold up the
    steps after it; whoever is left waits for the next hour. */
async function pings(now: number, budgetMs = 40_000): Promise<number> {
  if (!telegramConfigured()) return 0;
  const views = await allPets();
  const byId = new Map(views.map((v) => [v.id, v]));
  let pinged = 0;
  for (const [chatId, sub] of await subscriptions()) {
    if (Date.now() - now > budgetMs) break;
    for (const petId of sub.pets) {
      const v = byId.get(petId);
      if (!v || v.mood !== "hungry") continue;
      // pings are private like letters (30 Oct): only a chat whose recorded owner still owns the pet
      if (!(await chatOwns(sub, petId))) continue;
      const key = `misc-hungerping-${chatId}-${petId}`;
      const mark = await getDoc<Mark>(key).catch(() => null);
      // a new hungry spell only: fed since the last ping, and not within the gap
      if (mark && (now - mark.at < PING_GAP || v.last_fed_at / 1e6 <= mark.at)) continue;
      // a pet with savings can top itself up: the ping offers the errand
      const jar = await jarOf(petId).catch(() => null);
      const jarNear = jar ? toNear(jar.principal) : 0;
      if (await sendPing(chatId, v, jarNear >= 0.1 ? jarNear : undefined)) {
        await putDoc(key, "misc", { at: now }).catch(() => undefined);
        pinged++;
      }
    }
  }
  return pinged;
}

/* The signers that pay gas for scheduled work. Spendable is the balance less the storage it must keep;
   under the floor, the step says so (the control room shows it) and, when KIBBLE_ALERT_CHAT names a
   Telegram chat, a warning goes there at most twice a day. */
const GAS_FLOOR_NEAR = 0.3;
const GAS_ACCOUNTS = ["brain.kibble.near", "oddsbrain.kibble.near", "relayer.kibble.near", "players.kibble.near", "guests.kibble.near"];
async function lowGas(now: number): Promise<{ low: Array<{ account: string; spendable: number }> }> {
  const rpc = process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";
  const low: Array<{ account: string; spendable: number }> = [];
  for (const account of GAS_ACCOUNTS) {
    const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: account } }), signal: AbortSignal.timeout(8_000) }).then((x) => x.json() as Promise<{ result?: { amount: string; storage_usage: number } }>).catch(() => null);
    if (!r?.result) continue;
    const spendable = Number(BigInt(r.result.amount) / 10n ** 18n) / 1e6 - r.result.storage_usage / 100_000;
    if (spendable < GAS_FLOOR_NEAR) low.push({ account, spendable: Math.round(spendable * 1000) / 1000 });
  }
  const chat = process.env.KIBBLE_ALERT_CHAT;
  if (low.length && chat) {
    const last = await getDoc<{ at: number }>("misc-gas-alert").catch(() => null);
    if (!last || now - last.at > 12 * 3_600_000) {
      const { sendTelegram } = await import("./telegram");
      if (await sendTelegram(chat, `Kibble gas is low: ${low.map((l) => `${l.account} ${l.spendable} NEAR spendable`).join(", ")}. Top up before duels, diary uploads and orders stop.`).catch(() => false)) await putDoc("misc-gas-alert", "misc", { at: now }).catch(() => undefined);
    }
  }
  return { low };
}

export async function checkHunger(now = Date.now()): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const step of HOURLY_STEPS) if (step !== "oddsriddle") Object.assign(out, await hourlyStep(step, now));
  return out;
}
