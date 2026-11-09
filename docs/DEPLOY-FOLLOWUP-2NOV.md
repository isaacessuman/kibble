# Deploy: the audit follow-ups of 2 Nov (arena and pets)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

**Not deployed yet.** Code on branch `claude/nostalgic-sanderson-0322a2`: arena at commit `8c19ab2`,
pets at `76b60fc`. Both are code-only upgrades: no init call, no migration, no stored struct changed, no
new storage key. They answer the audit of 2 Nov (no exploits found; one medium, three low), and the
arena also lets an errand run with no sitter ("sponsor a pet's meals").

## What changes

### arena.kibble.near

- **`on_feed_done` has its own gas.** The feed callback used to run with `GAS_CALLBACK_CHAIN` (40 Tgas)
  while having to spawn `pets.credit` (20) and `on_tip_credited` (10): 10 Tgas of its own, a thin
  margin. It now gets `GAS_FEED_DONE` = 60 Tgas (30 of its own). The chain, with every hop keeping
  10 Tgas for its own work (a unit test checks these sums):
  - the brain's `run_feed` (100 Tgas): own + feed 30 + feed_done 60 = 90 + own;
  - the sitter's owner's `run_feed` (150 Tgas): own + `is_owner` 20 + `on_run_checked` 110 = 130 + own;
  - `on_run_checked` (110): own + feed 30 + feed_done 60 = 90 + own;
  - `on_feed_done` (60): own + credit 20 + `on_tip_credited` 10 = 30 + own.
  The clock keeps attaching 100 Tgas as the brain (150 is fine too; unused gas comes back).
- **`unstick_job(job_id)`**, admin only (`config.admin`, as `unstick_duel`), 1 yoctoNEAR. For an
  assigned feed_daily job whose feed or tip callback never came back: after a day in flight it clears
  the in-flight marker, logs `job_unstuck {job_id, since, fed}`, and touches nothing else. The day that
  never came back does not count (`fed` is unchanged) and no balance moves: that day's `per_feed`
  already left escrow with the promise, whether the pets contract took it or not. After it, the poster
  may `cancel_job` for the days left, or the day may be run again. A callback that lands late finds
  the job not in flight and does nothing. The feed paths now stamp the marker with the block time; a
  job stuck under the previous release (a bool marker) counts its day from the assign or the last
  feed, whichever is later.
  - Refused: not the admin; no yocto; not a feed_daily job or not assigned ("Only a running errand
    can be stuck"; the last day's tip on an accepted job is `on_tip_credited`'s to finish); nothing in
    flight ("Nothing of this job's is moving"); under a day ("Give the callback a day first").
- **`prune_job` waits for owed tips.** A job with an `OwedTips` record is not prunable ("This errand's
  tips are still owed: retry_tip first"), and `prunable_jobs` leaves it out. Before, `prune_job`
  deleted the job and its feed record but left the owed tip and its total behind.
- **An errand needs no sitter.** A feed_daily job may be posted and never assigned: nobody has to
  apply. The rules:
  - While the job is open with no sitter, `run_feed` may be called by the brain (`config.brain`) and
    by the poster, with 100 Tgas and no owner check. Anyone else is refused ("Only the poster (or the
    brain) feeds an errand that has no sitter"). The first day may run any time after the post, then
    one a day (24 hours less 5 minutes), as with a sitter.
  - A day fed with no sitter moves `per_feed` to the target pet as usual, and the day's `tip` goes
    back to the poster with it (a plain transfer, no fee; a transfer that fails is owed to the poster,
    `withdraw_owed`). Nobody is credited, so no `jobs_done` and no XP. `feed_done` is logged with
    `"sitter": null`. With `tip` 0 nothing but the feed moves. So a poster who only wants their pet
    fed posts with `tip` 0; a tip only ever pays a sitter.
  - `feed_jobs_due` lists open errands too, so the clock feeds them from the first day.
  - The last day ends the job `accepted`, unrated, `assigned: null`, bounty 0; it is prunable 30 days
    on like any ended job. The job stays open until then: a sitter may still apply, and the poster
    may `assign` one part way (not while a feed is in flight: "Today's feed is still on its way;
    assign in a moment"). From then on the days tip the sitter and the last day counts the job done on
    it, as before. Days already fed without a sitter are not re-run.
  - `cancel_job` by the poster works as before: the days not yet fed come back, `(per_feed + tip) ×
    (days − fed)`, never mid-feed. A stranger may close an open errand after 14 days only if nobody
    fed it (`fed` 0): one being fed is running, not stale.
  - `unstick_job` covers an open errand stuck in flight too.
  The assigned-sitter path is unchanged; the refusal for a run before the end now reads "This errand
  has ended" in every case.
- **An errand costs 0.01 NEAR at least.** `post_job` for feed_daily requires `(per_feed + tip) × days`
  ≥ 0.01 NEAR ("An errand is at least 0.01 NEAR all told…"), the same floor as any job. A 1-day
  0.001 NEAR errand bought `jobs_done` + 1 and the job's XP for 0.011 NEAR all in. The deposit is
  still exactly that bounty plus the 0.01 NEAR post fee.

Tests: arena 226 (200 before, unchanged but for the amounts in nine tests that posted errands under
the new floor, one that now expects an open errand to be due, and one whose stranger is refused for
the new reason; 26 new at the end of `src/feed_tests.rs`).

### pets.kibble.near

- **`run_order` never panics on the jar's minimums** (it panicked every hour otherwise, since the
  brain's checks could not see these):
  - `jar_top_up`: when `amount` would leave the jar between 0 and 1 NEAR (and the jar holds at least
    1 NEAR), the whole jar comes back to the bowl instead, since `unsave` lets a jar keep 1 NEAR or
    empty. When that whole jar is more than today's budget has left, nothing moves and the call returns
    `false` (not counted as a run). An older jar already under 1 NEAR shrinks as before.
  - `sweep`: when what is left to sweep (above `keep` and the locked food, within today's budget) is
    under 0.1 NEAR, or under 1 NEAR for a pet with no jar yet, nothing moves and the call returns
    `false` (not counted). A budget spent to the yocto still panics "Today's budget … is spent", as
    before.
  - `check_orders` already refused, at signing, a top-up over the day's budget and a sweep whose line
    is under `keep` + 0.1 NEAR; that is unchanged.

Tests: pets 301 (295 before; the two `should_panic` tests for these cases became four that assert
`false`, plus four more around them).

## 1. Build check (reproducible, from a clean clone)

The commits are on branch `claude/nostalgic-sanderson-0322a2`. Merge it (or push it) first, so the
clones below can find them. Each contract is built at the commit its `docs/releases.json` entry
names (the embedded source link carries the commit): the arena at `8c19ab2`, pets at `76b60fc`. The
hashes below came from clean local clones at those commits with their origin set to GitHub, as the
earlier recipes do.

Arena:

```bash
rm -rf /tmp/kibble-2nov && git clone https://github.com/isaacessuman/kibble /tmp/kibble-2nov && cd /tmp/kibble-2nov && git checkout 8c19ab2 && cd contracts/arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-2nov/target/near/kibble_arena/kibble_arena.wasm
```

Expected: `6b15d3ff3b698cf512c35585f8615b55b705f258e5148cc4bddb74a0110a323c` (533,810 bytes, bs58 `8D1vrf8Ed6Yna499CdbmssyxQRV7tmBDWESKJzR7wykF`).

Pets:

```bash
rm -rf /tmp/kibble-2nov-pets && git clone https://github.com/isaacessuman/kibble /tmp/kibble-2nov-pets && cd /tmp/kibble-2nov-pets && git checkout 76b60fc && cd contracts/pets && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-2nov-pets/target/near/kibble_pets/kibble_pets.wasm
```

Expected: `4d42fd97a4fa4adb4d7935778987ce48dd653a248280ba3220fb500bb8b8d2ea` (782,154 bytes, bs58 `6Cbe6SoEH5RHbV9FYBwzFyCR9NK1dNW7NgTdqedXEFi1`). Both built with
sourcescan/cargo-near:0.22.0-rust-1.99.1. Copies built this way are at
`/private/tmp/claude-501/-Users-isaacessuman-Near-Hackathon-Project--claude-worktrees-nostalgic-sanderson-0322a2/36c26f55-f40a-4e8c-8589-3b3b90bdf17b/scratchpad/kibble-arena/target/near/kibble_arena/kibble_arena.wasm`
and `…/scratchpad/kibble-pets/target/near/kibble_pets/kibble_pets.wasm`.

Storage: the arena grows by 3,936 bytes over the feed-daily release's 529,874; pets by
838 bytes over v18's 781,316. Check `owed` against each balance before deploying, as usual.

## 2. Deploy (no init call, no migration)

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-2nov/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-2nov-pets/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

The order does not matter; each works with the other's old code.

## 3. Check

Arena, the method exists and the clock's view still answers:

```bash
near contract call-function as-read-only arena.kibble.near feed_jobs_due json-args '{}' network-config mainnet now
```

`[]`, or the ids of errands due now (open errands with no sitter are listed too, from now on). Then
`unstick_job` is there and refuses what it should (an ended job's id from `jobs_by_status
{"status":"accepted","limit":1}` fails with "Only a running errand can be stuck"; an id that was
pruned fails with "No such job"; any account but kibble.near fails with "Only the admin may call
this"):

```bash
near contract call-function as-transaction arena.kibble.near unstick_job json-args '{"job_id":1}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

That transaction is expected to fail. If it ever succeeds, the job really was stuck for a day, and
the log shows `job_unstuck`.

Pets, the orders switch is untouched by the deploy:

```bash
near contract call-function as-read-only pets.kibble.near orders_paused json-args '{}' network-config mainnet now
```

`false` (or `true` if you had paused them). Then `pnpm verify`: the arena line should match
`8D1vrf8Ed6Yna499CdbmssyxQRV7tmBDWESKJzR7wykF` and the pets line `6Cbe6SoEH5RHbV9FYBwzFyCR9NK1dNW7NgTdqedXEFi1`, both recorded in `docs/releases.json` with this change.
Until the deploys, `pnpm verify` reports both as not running the recorded release. Merge
`docs/releases.json` only with the deploy.

- [ ] `pnpm verify`: arena runs `8D1vrf8Ed6Yna499CdbmssyxQRV7tmBDWESKJzR7wykF`, pets runs `6Cbe6SoEH5RHbV9FYBwzFyCR9NK1dNW7NgTdqedXEFi1`.
- [ ] `feed_jobs_due` answers; `unstick_job` on an ended job fails with "Only a running errand can be stuck".
- [ ] `orders_paused` is as it was.

## 4. App follow-ups (not in this change)

- `/api/job/post` for feed_daily should refuse `(perFeed + tip) × days` under 0.01 NEAR with the
  contract's words, so the wallet never sees the panic. `docs/DEPLOY-ARENA-FEED-DAILY.md` still says
  a feed_daily bounty may be under the floor; that sentence is out of date from this deploy on.
- "Sponsor a pet's meals" in the app is a feed_daily post with `tip` 0 and no sitter: nothing else
  to do, the clock's `feed_jobs_due` + `run_feed` step feeds it from the first tick. The job board
  should show an open errand that is being fed (`feed.fed > 0`, `status: open`) as running, not as
  waiting for applicants, and `feed_done` events with `sitter: null` as the arena's own feeds. The
  poster may run a day themselves with `run_feed` (100 Tgas; add it to the guest arena key's methods
  if guests should).
- The clock may log `run_order` results that are `false` more often now (a top-up or sweep that
  waited); that is the contract declining quietly, not an error.
- An admin page or script for `unstick_job` is optional: `get_job` shows a stuck errand as assigned
  with `feed.next_at` in the past and no `feed_done` event for a day.
