import "server-only";
import { ARENA, near } from "./near";
import { getJob, jobsByStatus, readBrief, readJobText, storeBrief, type Job } from "./arena";
import { addEvent } from "./store";
import { bumpDoc, deleteDoc, getDoc, insertDoc, putDoc } from "./db";
import { swr } from "./swr";

/* Hired errands (Errands v2, 2 Nov): another owner pays a sitter pet to feed their pet daily from escrow.
   The arena's feed-daily release holds the money and does each feed itself (`run_feed`); the clock calls it
   when a day is due; the sitter's diary gets a line per feed with the transaction. Until the release is on
   mainnet `feedDailyAvailable` is false and the board shows only text jobs. */

export const FEED_DAILY = "feed_daily";
export type Wanted = { job: Job; kind: string; brief: string | null; output: string | null; target?: { id: string; name: string } };

export async function feedDailyAvailable(): Promise<boolean> {
  // one view a minute, not one per page render
  return swr("arena:feed-daily", 60_000, async () => {
    try { await near().view(ARENA, "feed_jobs_due", { now: String(BigInt(Date.now()) * 1_000_000n) }); return true; } catch { return false; }
  });
}

/** Everything on the board: open, in progress and done, newest first, with the brief and the feed target. */
/** The arena's jobs_by_status returns plain jobs (no feed fields); get_job carries them. Feed jobs are read again. */
async function hydrated(statuses: Job["status"][]): Promise<Job[]> {
  const lists = await Promise.all(statuses.map((s) => jobsByStatus(s).catch(() => [] as Job[])));
  return (await Promise.all(lists.flat().map((j) => (j.kind === FEED_DAILY && !j.feed ? getJob(j.id).catch(() => j) : Promise.resolve(j))))).filter((j): j is Job => Boolean(j));
}
export async function wantedBoard(): Promise<Wanted[]> {
  const jobs = (await hydrated(["open", "assigned", "delivered", "accepted"])).sort((a, b) => b.id - a.id);
  return Promise.all(jobs.map(async (job) => {
    const text = (await readJobText(job.id)) ?? (await readBrief(job.brief_hash));
    const target = job.feed ? { id: job.feed.target_pet, name: ((await near().view("pets.kibble.near", "get_pet", { pet_id: job.feed.target_pet }).catch(() => null)) as { name?: string } | null)?.name ?? `#${job.feed.target_pet}` } : undefined;
    return { job, kind: job.feed ? FEED_DAILY : text?.kind || job.kind, brief: text?.brief ?? null, output: text?.output ?? null, target };
  }));
}

/** The brief record for a feed-daily errand: plain words, hashed like any brief, so the chain's brief_hash
    points at something a person can read. */
export async function storeFeedBrief(targetName: string, targetId: string, perFeedNear: number, days: number, tipNear: number) {
  const brief = `Feed ${targetName} (#${targetId}) ${perFeedNear} NEAR every day for ${days} days. The sitter gets ${tipNear} NEAR per feed done.`;
  return storeBrief(FEED_DAILY, brief);
}

/** The clock's step: every feed-daily errand whose day is due gets its feed sent by the arena. */
/** The brain's plain arena key (BRAIN_ARENA_KEY, a function-call key whose list gains run_feed and retry_tip
    with the feed-daily release); the gas key the duels use keeps its old list. */
async function feedSigner() {
  const key = process.env.BRAIN_ARENA_KEY;
  if (!key) throw new Error("BRAIN_ARENA_KEY is not set");
  const { Near, InMemoryKeyStore } = await import("near-kit");
  const { signerNetwork, signerRetry } = await import("./rpc-net");
  const brain = process.env.BRAIN_ACCOUNT ?? "brain.kibble.near";
  return new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [brain]: key }), defaultSignerId: brain });
}
const arenaCall = async <T,>(method: string, args: Record<string, unknown>, gas: `${number} Tgas`) => (await (await feedSigner()).call(ARENA, method, args, { gas })) as T;

export async function feedsTick(now = Date.now(), budgetMs = 40_000): Promise<string> {
  if (!(await feedDailyAvailable())) return "feeds: not on this arena yet";
  const due = (await near().view(ARENA, "feed_jobs_due", { now: String(BigInt(now) * 1_000_000n) }).catch(() => [])) as number[];
  let ran = 0, failed = 0;
  for (const id of due.slice(0, 20)) {
    if (Date.now() - now > budgetMs) break;
    // one try per job per hour: a failure (the target retired, the sitter sold) waits for the owner, not a loop
    const mark = await getDoc<{ at: number; fails?: number }>(`misc-feedrun-${id}`).catch(() => null);
    // three failures in a row (the target retired, the pets contract refusing) and the job waits a day, not an hour
    if (mark && now - mark.at < ((mark.fails ?? 0) >= 3 ? 24 * 60 : 50) * 60_000) continue;
    const fails = mark?.fails ?? 0;
    // one run may send a job's feed in an hour: the admin button and the clock at once would otherwise both call,
    // and the second (refused by the arena's in-flight guard) would count as a failure
    if (!(await insertDoc(`misc-feedclaim-${id}-${Math.floor(now / 3_600_000)}`, "misc", { at: now }).catch(() => false))) continue;
    await putDoc(`misc-feedrun-${id}`, "misc", { at: now, fails }).catch(() => undefined);
    try {
      const before = await getJob(id).catch(() => null);
      const out = (await arenaCall<{ transaction?: { hash?: string }; status?: { SuccessValue?: string } }>("run_feed", { job_id: id }, "100 Tgas")) ?? {};
      // the call succeeds even when the feed did not land (the callback returns false and nothing moves); and a feed
      // whose tip credit failed returns false too, though the day was fed: the fed count is the truth
      const after = await getJob(id).catch(() => null);
      const landed = before?.feed && after?.feed ? after.feed.fed > before.feed.fed : !!out.status?.SuccessValue && Buffer.from(out.status.SuccessValue, "base64").toString("utf8") === "true";
      if (!landed) { failed++; await putDoc(`misc-feedrun-${id}`, "misc", { at: now, fails: fails + 1 }).catch(() => undefined); continue; }
      await putDoc(`misc-feedrun-${id}`, "misc", { at: now, fails: 0 }).catch(() => undefined);
      if (before?.feed && !before.assigned) {
        // a sponsored meal with no sitter: the receipt goes in the fed pet's own diary
        const hash = out.transaction?.hash ?? "";
        const day = before.feed.fed + 1;
        await addEvent(before.feed.target_pet, { kind: "errand", at: Date.now(), text: `A sponsored meal from ${before.poster.split(".")[0]}: ${Number(BigInt(before.feed.per_feed) / 10n ** 18n) / 1e6} NEAR into my bowl, day ${day} of ${before.feed.days}.`, ref: `feedjob-${id}-${day}${hash ? `-${hash}` : ""}` }).catch(() => undefined);
      }
      if (before?.feed && before.assigned) {
        const hash = out.transaction?.hash ?? "";
        const day = before.feed.fed + 1;
        await addEvent(before.assigned, { kind: "errand", at: Date.now(), text: `Pet-sitting for ${before.poster.split(".")[0]}: I fed pet #${before.feed.target_pet} ${Number(BigInt(before.feed.per_feed) / 10n ** 18n) / 1e6} NEAR, day ${day} of ${before.feed.days}. The tip is in my bowl.`, ref: `feedjob-${id}-${day}${hash ? `-${hash}` : ""}` }).catch(() => undefined);
      }
      ran++;
    } catch { failed++; }
  }
  // a tip whose credit failed is tried again (the arena holds it as owed)
  let tips = 0;
  {
    for (const job of await hydrated(["assigned", "accepted"])) {
      if (!job.feed?.owed_tip || BigInt(job.feed.owed_tip) === 0n) continue;
      // counted before the call: a tip that can never land (the sitter retired) stops costing gas after five tries
      if ((await bumpDoc(`misc-tip-try-${job.id}`, "misc", "n", 1, { max: 5 }).catch(() => null)) === null) continue;
      try {
        await arenaCall("retry_tip", { job_id: job.id }, "100 Tgas");
        tips++;
        await deleteDoc(`misc-tip-try-${job.id}`).catch(() => undefined);
      } catch (e) { console.error("retry_tip", job.id, e instanceof Error ? e.message.slice(0, 160) : e); }
    }
  }
  return `feeds: due ${due.length}, ran ${ran}, failed ${failed}, tips retried ${tips}`;
}

/** A hired errand's receipts: the sitter's diary lines for this job (the fed pet's own, with no sitter), newest first. */
export async function feedReceipts(job: Job): Promise<Array<{ day: number; at: number; tx: string | null }>> {
  if (!job.feed) return [];
  const { loadMemory } = await import("./store");
  const m = await loadMemory(job.assigned ?? job.feed.target_pet).catch(() => null);
  return (m?.events ?? []).filter((e) => e.ref?.startsWith(`feedjob-${job.id}-`)).map((e) => { const parts = e.ref!.split("-"); return { day: Number(parts[2]), at: e.at, tx: parts[3] ?? null }; }).sort((a, b) => b.day - a.day);
}

/** Meal sponsorships (feed-daily jobs) for a pet, and the poster's own ones, newest first. Whether the arena
    lets a sponsorship run with no sitter (the follow-up release) is `SPONSOR_LIVE=1` in the env. */
export const sponsorLive = async () => process.env.SPONSOR_LIVE === "1" && (await feedDailyAvailable());
export async function sponsorshipsOf(petId: string, poster?: string) {
  const jobs = (await hydrated(["open", "assigned", "accepted", "refunded"])).filter((j) => j.feed && (j.feed.target_pet === petId || (poster && j.poster === poster))).sort((a, b) => b.id - a.id).slice(0, 12);
  return Promise.all(jobs.map(async (j) => {
    const f = j.feed!;
    const name = f.target_pet === petId ? null : ((await near().view("pets.kibble.near", "get_pet", { pet_id: f.target_pet }).catch(() => null)) as { name?: string } | null)?.name ?? null;
    return { id: j.id, poster: j.poster, target: { id: f.target_pet, name: name ?? "" }, perFeed: Number(BigInt(f.per_feed) / 10n ** 18n) / 1e6, days: f.days, fed: f.fed, status: j.status, nextAt: f.next_at ? Number(BigInt(f.next_at) / 1_000_000n) : null };
  }));
}
