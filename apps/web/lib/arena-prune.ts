import "server-only";
import { signerNetwork, signerRetry } from "./rpc-net";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, NETWORK, near } from "./near";
import { bumpDoc } from "./db";

/* Hourly: clear duels and jobs that ended more than 30 days ago, giving their storage back to the
   arena (their history stays in the contract's events). The arena lists what it would clear now
   (prunable_duels / prunable_jobs, a page of records at a time); prune_duel and prune_job are open
   to anyone, so the relayer signs, as it does for expire_duel. A few an hour is plenty. */

type Prunable = { ids: number[]; next: number | null };
const PER_RUN = 20;
const PAGE = 100;
const MAX_PAGES = 10;

/** Ids the arena would clear now, scanning at most MAX_PAGES pages. */
async function prunable(view: "prunable_duels" | "prunable_jobs", want: number): Promise<number[]> {
  const ids: number[] = [];
  let from: number | null = 0;
  for (let page = 0; page < MAX_PAGES && from !== null && ids.length < want; page++) {
    const r = (await near().view(ARENA, view, { from_index: from, limit: PAGE })) as Prunable;
    ids.push(...r.ids);
    from = r.next;
  }
  return ids.slice(0, want);
}

/** Never throws: errors are logged and counted, so the hourly run goes on. */
export async function pruneArena(): Promise<{ duels: number; jobs: number; failed: number } | string> {
  // nothing is pruned before 1 Dec 2026 (5 Nov scan): the first duels would start going from about 21 Nov, while
  // judges are still replaying them and `pnpm verify` re-checks them; the site is promised as-is through 25 Nov
  if (Date.now() < Date.UTC(2026, 11, 1)) return "pruning resumes on 1 Dec 2026";
  const account = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return "no relayer key";
  let duels: number[], jobs: number[];
  try {
    duels = await prunable("prunable_duels", PER_RUN);
    jobs = await prunable("prunable_jobs", PER_RUN - duels.length);
  } catch (e) {
    // an arena from before the prune views answers with an error: nothing to do until it is upgraded
    console.error("arena prune: listing failed", e instanceof Error ? e.message.slice(0, 160) : e);
    return "listing failed";
  }
  if (!duels.length && !jobs.length) return { duels: 0, jobs: 0, failed: 0 };
  const signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account });
  const out = { duels: 0, jobs: 0, failed: 0 };
  for (const [method, list, arg, n] of [["prune_duel", duels, "duel_id", "duels"], ["prune_job", jobs, "job_id", "jobs"]] as const) {
    for (const id of list) {
      try {
        await signer.call(ARENA, method, { [arg]: id }, { gas: "30 Tgas" });
        out[n]++;
      } catch (e) {
        out.failed++;
        console.error(method, id, e instanceof Error ? e.message.slice(0, 160) : e);
      }
    }
  }
  return out;
}

/* Hourly too: a duel's money leg (an unlock or a payout from a locked stake) that failed on the pets
   contract is kept by the arena as an owed leg, and retry_leg re-issues it. Anyone may call it, so
   the relayer signs. Legs are kept by id from 1; a few pages cover every leg the arena has made. A
   leg that keeps failing (say its pet retired) is left for the admin after a handful of tries. */
type OwedLeg = { duel_id: number; what: string; from_pet: string; amount: string };
const LEG_PAGES = 5;
const LEG_PAGE = 200;
const LEGS_PER_RUN = 5;
const LEG_TRIES = 6;

/** Never throws, like pruneArena. */
export async function retryOwedLegs(): Promise<{ retried: number; failed: number; left: number } | string> {
  const account = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return "no relayer key";
  const owed: Array<[number, OwedLeg]> = [];
  try {
    for (let page = 0; page < LEG_PAGES; page++) {
      owed.push(...((await near().view(ARENA, "owed_legs", { from_id: 1 + page * LEG_PAGE, limit: LEG_PAGE })) as Array<[number, OwedLeg]>));
    }
  } catch (e) {
    // an arena from before owed legs answers with an error: nothing to retry
    console.error("owed legs: listing failed", e instanceof Error ? e.message.slice(0, 160) : e);
    return "listing failed";
  }
  if (!owed.length) return { retried: 0, failed: 0, left: 0 };
  const signer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account });
  const out = { retried: 0, failed: 0, left: owed.length };
  for (const [id] of owed) {
    if (out.retried + out.failed >= LEGS_PER_RUN) break;
    // counted before the call: a leg that fails every hour stops costing gas after LEG_TRIES
    if ((await bumpDoc(`misc-leg-try-${id}`, "misc", "n", 1, { max: LEG_TRIES }).catch(() => null)) === null) continue;
    try {
      await signer.call(ARENA, "retry_leg", { leg_id: id }, { gas: "60 Tgas" });
      out.retried++;
    } catch (e) {
      out.failed++;
      console.error("retry_leg", id, e instanceof Error ? e.message.slice(0, 160) : e);
    }
  }
  return out;
}
