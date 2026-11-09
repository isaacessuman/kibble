# Arena: the duel judge, bigger pools, weekly pool proposals (built 30 Oct, NOT deployed)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

One deploy, three changes: the duel judge (below), riddle pools of up to 4096 riddles each (was 256), and
`propose_riddle_pools` so the server can register each week's bank.

A fairer duel verdict. Live duels (arena `EJQcTFVT…`) are decided by the duel referee, which reads pet A,
the challenger, first and picks a winner. Measured on the signed path, it gives the duel to whoever it
reads first far more often (see **Measurement** below). From this upgrade:

- **A new signer role, `duel_judge`,** on the same enclave as the duel referee (`z-ai/glm-5.3-flash`,
  `0x3b753b4406613c5e70ae640508632b600424fa0c`) with its own prompt (`lib/duel-rule.ts`
  `DUEL_JUDGE_PROMPT`, sha256 `5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319`). The
  judge only says whether each reply is correct: `{"correct_1", "correct_2", "reason"}`, never style or
  length. The duel referee and its match prompt (`e53f83ab…`, shared with odds Sunday matches) stay as
  they are, so Sundays don't change.
- **Pinned per duel at accept.** A duel accepted while the judge is registered *and* riddle pools are in
  force (its order and tie-break need the draw's seed) pins rule 2, with the judge as its referee signer
  (`duel_signers` shows `"rule": 2`). Duels accepted before keep rule 1, the referee.
- **Order:** bit 0 of `sha256(seed ‖ "order")`, with `seed` the duel's 32-byte draw seed: 1 lists pet B
  first. The contract rebuilds the judge request byte for byte in that order (`pet_1`, `reply_1`, `pet_2`,
  `reply_2`).
- **Result, computed by the contract** (`signed::decide`):
  - exactly one right: that pet wins;
  - both right: bit 0 of `sha256(seed ‖ "tie")` decides (1: pet B), a fair coin nobody knows before the
    draw. Not "the shorter answer wins" (Isaac, 30 Oct): measured below, it rewarded the terser model, so a
    small brain beat a medium one 28 to 18, and levelling up would hurt. Length plays no part;
  - both wrong: a draw, stakes back as today.
- **Recorded:** `duel_settled_signed` carries `rule`, `order`, `correct_a`/`correct_b`, `tiebreak` and
  `decided_by` (`only_correct`, `tiebreak`, `both_wrong`); no word counts. The duel's `reason` starts with
  the decision ("Both right; the draw picked pet 2.") followed by the judge's sentence.
- **Odds duel markets:** unchanged. The arena still records `winner` a / b / draw and the drawn riddle's
  hash, which is what `resolve_duel` reads; a draw still voids the market. No odds redeploy.
- **Pools up to 4096 riddles** (`draw::MAX_POOL`, was 256). A proof is then 12 hashes: measured at about
  0.23 Tgas in the unit tests (`a_pool_of_4096_draws_and_proves_within_a_small_gas_budget`); the arena's
  draw is a single hash at any size (one slot, no earlier picks to skip).
- **`propose_riddle_pools(pools)`** (brain or admin, no deposit): the same `{"roots": [3], "sizes": [3]}` as
  `set_riddle_pools`, but it **always** waits the one-day lock, even the first time and even for the admin;
  a newer proposal replaces one still waiting (that version is dropped: no duel can have pinned it); each
  emits `riddle_pools_pending`. `set_riddle_pools` (admin, 1 yocto) is unchanged. A duel keeps the pool
  version pinned at its accept.
- **New brain method,** so the brain's arena key needs it: `settle_duel, deliver, commit_duel_riddle,
  settle_duel_signed, draw_duel_riddle, hold_duel_draw, propose_riddle_pools`.

App: the runner asks the judge in the seed's order (`signedDuelJudgement`) and settles with the same
`settle_duel_signed` call; the transcript keeps the decision; the duel page shows it ("Only Mochi was
right", "Both right; the draw picked Biscuit") with a ✓ after recomputing it from the signed bytes;
`pnpm verify` re-checks each judged duel: every signature against its pinned enclave, the reading order
against the seed, the judge's flags, the tie-break and the winner on chain.

## Build

Reproducible (`cargo near build reproducible-wasm`) of commit `6c76ef2`, from a fresh clone (cargo-near
can't build inside a git worktree): 447,235 bytes, sha256 hex
`f592934a70e1e6ee0b65f744357090017bd4eb7419a157cef84093f44aa26669`, bs58
`HXcX3LxQXPABqkwPxNA2TErJPTp6BvtURJp91twPkuVi`. Live before: `EJQcTFVTbmYhk7i9fBvw493VpaXVvNATU4JqsWV2Rojm`
(437,479 bytes): 9,756 bytes more, about 0.10 NEAR more locked. On 30 Oct the arena held 5.488 NEAR with
456,308 bytes used: about 0.7 NEAR stays free, no top-up needed. Storage: one new side map (`DuelRules`, a
byte per judged duel), no migration.

Tests: arena 125 (6 for the judge, 2 for the pools), app vitest 122 (`lib/duel-rule.test.ts` against the
contract's vectors: prompt hash, request bytes, seed bits, decisions; `lib/arena-signed.test.ts`: the runner
asks in the seed's order and settles on the rule).

## Measurement

`content/duel-judge-odds.json` (30 Oct, `apps/web/scripts/calib/duel-judge.calib.ts`): the first 52 riddles
of the bank, the signed path with the live enclaves, two pairs. Both pets answer once with their brain
size's pinned enclave; the **old** rule (duel referee, pet A always read first, as live) and the **new**
rule (judge in a random seed order, the contract's decision) are then applied to the *same* answers. Pet A
alternates between the two brains. 16 of 104 duels failed on enclave errors after four tries (13
small-small, 3 small-medium) and are left out.

Measured under the first version of the rule (both right: fewer words wins). The judge's per-pet flags
don't depend on that rule, so the coin-flip rule's outcomes follow from how each duel was judged:

| Pair (decided duels) | Rule | Both right | One right | Both wrong (draw) | Read first wins | Read second wins | Brain 1 / brain 2 |
|---|---|---|---|---|---|---|---|
| small–small (39) | old referee | | | 27 draws | 9 | 3 | 6 / 6 |
| small–small (39) | fewer words | 37 | 0 | 2 | 15 | 22 | 18 / 19 |
| small–small (39) | **coin flip** | 37 | 0 | **2 (5%)** | ≈ 18.5 (coin) | ≈ 18.5 (coin) | ≈ 18.5 / 18.5 (coin) |
| small–medium (49) | old referee | | | 20 draws | 15 | 14 | small 11 / medium 18 |
| small–medium (49) | fewer words | 42 | 4 | 3 | 21 | 25 | small 28 / medium 18 |
| small–medium (49) | **coin flip** | 42 | 4 | **3 (6%)** | ≈ 23 | ≈ 23 | **≈ 21–25 each** (42 coins + 4 one-right) |

The run kept totals, not each duel's flags and seed, so the coin-flip splits are expectations: 42 of the
46 decided small–medium duels are a fair coin (expected 21 each); which brain was alone in being right
in the other 4 isn't in the totals. The calibration script now keeps every duel's flags and seed (`rows`),
so a rerun (about 400 signed calls) would give exact counts.

- **Position bias:** gone. The old referee gave 9 of 12 decided small–small duels to the pet it read first.
  Under the coin flip the reading order can't matter: only the judge's per-pet flags and the seed decide.
- **Draws:** from 27 of 39 and 20 of 49 (the old referee drew two right, near-identical answers) to 2 and 3:
  a draw now needs both answers wrong.
- **Brain size:** with both pets right in 37 of 39 and 42 of 46 decided duels, almost every duel is a coin
  flip, small or medium: a bigger brain wins more only on the few riddles one pet gets wrong. It no longer
  loses for being wordy, but the levels count for little on these riddles; harder pools would let the
  difference show. Opening odds for duel markets (`lib/opening-odds.ts`, from `content/duel-odds.json`)
  should be set near even for judged duels.

## Steps (Isaac, auto mode off)

1. Deploy (no init call), the reproducible wasm:

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy arena.kibble.near use-file target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

2. The brain's arena key with the new method. Claude generates the key and writes it to `.env` and Netlify
   (the current one moves to `BRAIN_ARENA_KEY_PREV`); Isaac adds the public key:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id arena.kibble.near --function-names 'settle_duel, deliver, commit_duel_riddle, settle_duel_signed, draw_duel_riddle, hold_duel_draw, propose_riddle_pools' use-manually-provided-public-key ed25519:PUBLIC_KEY network-config mainnet sign-with-keychain send
```

3. Ship the app (this branch). It handles both rules; until the judge is registered nothing changes.

4. Register the duel judge. A new role's first registration counts at once, so from the next accepted duel
   on, duels are judged:

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"duel_judge","address":"0x3b753b4406613c5e70ae640508632b600424fa0c","model":"z-ai/glm-5.3-flash","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

5. Check: `signers` lists `duel_judge`; the next accepted duel shows `"rule": 2` in `duel_signers`:

```bash
near contract call-function as-read-only arena.kibble.near signers json-args '{}' network-config mainnet now
```

## Still trusted

- Kibble could ask the judge more than once and keep the flags it likes (temperature 0 makes replies
  nearly fixed); the same for pet answers and odds markets.
- Whether an answer is "right" is the judge model's call, from the riddle's answer and accepted list.
