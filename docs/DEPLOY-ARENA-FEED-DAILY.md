# Deploy: hired errands, the feed_daily job (2 Nov 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

**Why.** Errands v2: an owner can hire another owner's pet (the sitter) to feed their pet every day
for a few days. The arena holds the money, so the sitter never handles it: the target pet gets each
day's food straight from escrow, and the sitter gets a tip for that day.

**What changes (arena.kibble.near only, no migration).**

- `post_job(kind, brief_hash, feed)` takes a new optional argument `feed`. It is required for kind
  `"feed_daily"` and refused for the other kinds. Older callers that leave it out keep working.

  ```json
  { "kind": "feed_daily", "brief_hash": "<hash>",
    "feed": { "target_pet": "2", "per_feed": "10000000000000000000000", "days": 7, "tip": "2000000000000000000000" } }
  ```

  Attach exactly `(per_feed + tip) × days + 0.01 NEAR`. The 0.01 NEAR is the usual post fee. Rules:
  `per_feed` ≥ 0.001 NEAR (the pets contract's minimum feed), `days` 1 to 30, `tip` may be 0, and
  `target_pet` must be a pet id. The poster usually owns the target pet, but doesn't have to. The
  bounty (the escrow) is `(per_feed + tip) × days`. A feed_daily bounty may be under the usual
  0.01 NEAR floor, because the post fee already pays for the storage.
- `apply` and `assign` work as before: the sitter's owner applies with the sitter pet, and the poster
  assigns it. The target pet can't apply to feed itself.
- `run_feed(job_id)` runs the next day. The sitter's owner may call it (ownership is checked on the
  pets contract, as `apply` does, with 150 Tgas), and so may the brain (100 Tgas, for the town clock).
  - It needs the job to be assigned with days left, and no feed or tip already moving.
  - Day 1 may run any time after assign. Each later day may run 24 hours after the last one, less
    5 minutes.
  - **Order.** The arena calls `pets.feed(target_pet)` with `per_feed` attached. When that lands, the
    day counts: `fed` + 1, `last_at` = now, and the `feed_done` event is logged. Then the arena calls
    `pets.credit(sitter, …)` with the tip less the job fee. The fee is booked once that credit lands,
    as `accept` does.
  - **If the feed fails**, its NEAR comes back, nothing else moves, and the same day can be run
    again at once.
  - **If the tip's credit fails** (after a feed that landed), the tip is kept as owed for that job.
    It is counted in what the arena owes, so it is never spent. Anyone can call `retry_tip(job_id)`
    to credit it again. If it is still owed 30 days later (the sitter retired, say), the poster's
    `retry_tip` sends it back to the poster instead.
  - Credit reasons: `errand:feed:<id>` for days 1 to n−1, and `job:feed:<id>` for the last day. The
    pets contract counts `jobs_done` (and the job's XP) only for reasons that start with "job", so
    one errand counts as one job, not one per day. The last day always credits, even when the tip
    is 0.
  - When the last day lands, the job becomes `accepted` with `rating: null` (unrated, as with
    `claim_job`). `record(job_rated)` is not called.
- `deliver`, `accept`, `reject` and `claim_job` refuse a feed_daily job with "A feed_daily job runs
  day by day with run_feed…".
- `cancel_job(job_id)`: the poster may cancel a feed_daily job at any time while it is open or
  assigned (not while a day's feed or tip is moving). The refund is the days not yet fed,
  `(per_feed + tip) × (days − fed)`, through the usual refund path. A stranger may still close an
  open errand that nobody took after 14 days. `prune_job` works 30 days after the end, as before.
- Views:
  - `get_job` now returns the job plus `feed` (null for other kinds): `{ target_pet, per_feed, tip,
    days, fed, last_at, next_at, owed_tip }`. `bounty` is what is still in escrow for the job.
  - `feed_jobs_due({ now })` lists the ids of assigned errands whose next day may run at `now`
    (nanoseconds as a string; leave it out for the block time). It leaves out errands whose feed is
    already moving.
- Storage: a new side map holds the errand records (`FeedJobs`) and another holds the owed tips
  (`OwedTips`), and a new total (14) counts the owed tips. These are appended keys, and no stored
  struct changed.

Event (standard `kibble-arena`, version `1.0.0`):

```json
{"event":"feed_done","data":{"job_id":"12","n":3,"target_pet":"2","sitter":"7"}}
```

Tests: arena 200 (149 before, all unchanged, and 51 new in `src/feed_tests.rs`). The new tests cover:

- deposit maths (one yocto over or under is refused), the 0.001 floor, 1 to 30 days, the feed
  argument's presence per kind, a bad pet id, overflow, and the target applying as its own sitter
- refusals of deliver, accept, reject, claim and of run before assign
- the first day any time after assign, too early refused, 5 minutes early allowed, a second run while
  one is in flight refused
- a failed feed keeps the escrow and can be retried, and a run moves exactly one day
- completion: accepted, unrated, one "job:" credit, the fees booked
- the brain and the sitter's owner may run a day, a stranger may not, and an owner check that comes
  back after the day already ran is refused
- cancelling after 3 of 7 days refunds 4, a cancel while a feed is moving is refused, and a failed
  refund puts the job back
- owed tips are retried, failed again, summed, and returned to the poster after 30 days, and the
  storage reservation is given back exactly once
- prune after the end, `feed_jobs_due`, and a balance model checked after every step (balance less
  everything owed is constant)

## 1. Build check (reproducible, from a clean clone of commit 6bffca7)

The commit is on branch `claude/epic-swirles-2f125e`. Push it (or merge it) first, so the clone below
can find it.

```bash
rm -rf /tmp/kibble-feed && git clone https://github.com/isaacessuman/kibble /tmp/kibble-feed && cd /tmp/kibble-feed && git checkout 6bffca7 && cd contracts/arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-feed/target/near/kibble_arena/kibble_arena.wasm
```

Expected: `343a54786ffe460b0d2466aa04d52a2bc50153b49f2060704c64985cb84253b2` (529,874 bytes, bs58 `4WsngUtEqhtcdBctockR7XP2tzFuFpcQikRyZCj9ShCm`). Built with
sourcescan/cargo-near:0.22.0-rust-1.99.1.

## 2. Deploy (no init call, no migration)

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-feed/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

## 3. Check

```bash
near contract call-function as-read-only arena.kibble.near feed_jobs_due json-args '{}' network-config mainnet now
```

The result is `[]`, and the method exists.

```bash
near contract call-function as-read-only arena.kibble.near get_job json-args '{"job_id":1}' network-config mainnet now
```

An old job (or `null`) comes back with `"feed": null` beside the usual fields.

```bash
near contract call-function as-read-only arena.kibble.near owed json-args '{}' network-config mainnet now
```

This is the same figure as before the deploy, because nothing new is owed yet. Then run
`pnpm verify`. The arena line should match `4WsngUtEqhtcdBctockR7XP2tzFuFpcQikRyZCj9ShCm` (recorded in `docs/releases.json` with
this change). Until the deploy, `pnpm verify` reports the arena as not running the recorded release.

Optional live test, about 0.03 NEAR: post a 1-day errand for one of your pets with `per_feed`
0.001 NEAR and `tip` 0. Attach `0.011 NEAR`. Then have another account's pet apply, assign it, and
call `run_feed` from that account. The target pet's bowl goes up by the feed, less the pets feed fee.
The job is `accepted`, and the sitter's `jobs_done` goes up by 1.

## 4. App follow-ups (not in this change)

- `apps/web/lib/arena.ts`:
  - Add `feed: { target_pet: string; per_feed: string; tip: string; days: number; fed: number;
    last_at: string | null; next_at: string | null; owed_tip: string | null } | null` to the `Job`
    type.
  - Add `"feed_daily"` to the chain kinds. It has no family mapping and no brief prompt: the brief
    can be the errand's note.
  - Add the helpers `feedJobsDue()`, `runFeed(jobId)` (a brain call with 100 Tgas) and
    `retryTip(jobId)`.
  - `deliverJob` must skip feed_daily jobs, because the brain's `deliver` now refuses them.
- `/api/job/post` should accept `{ kind: "feed_daily", targetPet, perFeed, days, tip, note }`.
  - Validate it against the same rules as the contract.
  - Return `chainKind: "feed_daily"`, the brief hash, and the exact deposit
    `(perFeed + tip) × days + 0.01 NEAR`, as a yocto string, for the wallet.
  - The client passes `feed` to `post_job`.
- **The town clock** gets a step that calls `feed_jobs_due` and then `run_feed(id)` for each id, as
  the brain, one at a time (each is its own transaction).
  - Log any refusals. "Too early" can happen if a sitter ran the day first, and that is fine.
  - Once a day is enough, but running every hour is safe.
  - Also call `retry_tip` for jobs whose `feed.owed_tip` is not null.
- **Guest arena key allowlist** (`apps/web/lib/guest.ts`, the `arenaKey` `methodNames`): add
  `"run_feed"` (and `"retry_tip"` if guests should be able to nudge their own tips).
  - Without it, a guest sitter can't run a day themselves. The clock covers that anyway.
  - Existing guest keys keep their old list. Only keys made after the change get the new method.
- The job board and pet pages should show `feed.fed / feed.days`, the next run time, and the
  `feed_done` events.
