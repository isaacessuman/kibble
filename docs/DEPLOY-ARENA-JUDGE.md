# Arena: the duel judge, bigger pools, weekly pool proposals (built 30 Oct, NOT deployed)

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
  - both right: the answer with fewer words wins. A word is a run of letters and digits (Unicode
    Alphabetic or Numeric, Rust's `is_alphanumeric`; the app's `/[\p{Alphabetic}\p{N}]+/gu`), counted
    over the pet's whole signed reply. Words, not characters, so punctuation, markdown and emoji never
    count and a shorter synonym doesn't win by a letter: only a plainer answer beats a padded one. Neither
    pet can play it: each answers with the fixed prompt inside its enclave;
  - the same number of words: bit 0 of `sha256(seed ‖ "tie")` decides (1: pet B);
  - both wrong: a draw, stakes back as today.
- **Recorded:** `duel_settled_signed` carries `rule`, `order`, `correct_a`/`correct_b`, `words_a`/`words_b`,
  `tiebreak` and `decided_by`; the duel's `reason` starts with the decision ("Both right; pet 8's answer
  was shorter (1 vs 6 words).") followed by the judge's sentence.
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
`settle_duel_signed` call; the transcript keeps the decision; the duel page shows it ("Both right; Mochi's
answer was shorter (1 word vs 6)", "Both right in 2 words; the draw picked Biscuit") with a ✓ after
recomputing it from the signed bytes; `pnpm verify` re-checks each judged duel: every signature against its
pinned enclave, the reading order against the seed, the word counts, the tie-break and the winner on chain.

## Build

BUILD_NUMBERS

Tests: arena 126 (7 new for the judge, 2 for the pools), app vitest 122 (`lib/duel-rule.test.ts` against the contract's
vectors: prompt hash, request bytes, word counts, seed bits, decisions; `lib/arena-signed.test.ts`: the
runner asks in the seed's order and settles on the rule).

## Measurement

MEASUREMENT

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
