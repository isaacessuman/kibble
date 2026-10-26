import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { ARENA, NETWORK, near } from "./near";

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
  const signer = new Near({ network: NETWORK, keyStore: new InMemoryKeyStore({ [account]: key }), defaultSignerId: account });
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
