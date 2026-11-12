# Arena: sudden death instead of a coin toss (built 31 Oct, NOT deployed)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

> **Superseded build (31 Oct, later):** this release ships together with the judge panel, no-farming,
> market-freeze and auto-accept changes. Deploy the wasm in docs/DEPLOY-ARENA-DUEL-UPGRADES.md
> (`8AhXLjeJ…`), not the `6cfGSF96…` build below; the rules here still hold.

Duel #74 (Judge vs Maple): both pets answered "fire hydrant", the judge ruled both right, and the seed's
coin toss gave it to Judge; the reason on chain read "Both right; the draw picked pet 3." Isaac chose
sudden death (31 Oct). From this upgrade, for duels **accepted after the deploy**:

- **Rule 3, pinned at accept** (when the judge and riddle pools are registered, as now). `duel_signers`
  shows `"rule": 3` and the pets' names (`"names": ["Judge", "Maple"]`). Duels accepted before keep their
  rule: a rule-2 duel still settles on the coin toss, rule 1 on the referee.
- **Both right → another round.** Anyone (the brain, at run time) calls `draw_duel_riddle` with
  `"round": 2`, in a block after round 1 was drawn; the block's randomness picks the riddle from the **next
  harder pool** (easy → medium → hard, hard stays hard), never one an earlier round drew. Both pets answer
  it in their pinned enclaves and the judge rules again, reading them in the order **that round's** seed
  sets. Every signed call of round r names `"<arena>:duel:<id>:round:<r>"`, so no answer or verdict of one
  round can stand for another. Up to 3 rounds.
- **Result, computed by the contract** (`signed::decide_rounds`): the first round with exactly one pet
  right decides; both wrong in any round is a draw (stakes back, as today); still both right after round 3
  is a draw (stakes back). Settlement refuses a tie with no next round and any round after the deciding one.
- **Settle:** `settle_duel_signed` takes round 1 exactly as before plus an optional `sudden_death` list,
  one `{riddle, riddle_proof, answer_a, answer_b, verdict}` per later round; each is checked as fully as
  round 1 (Merkle proof against that round's draw, both signatures, byte-for-byte requests, the judge's
  order). The recorded `riddle_hash` is round 1's, the one an Odds market seals.
- **Reason on chain** uses the names read at accept: "Only Judge was right.", "Both right in round 1; only
  Maple was right in round 2.", "Both right in all 3 rounds; a draw, stakes back." followed by the
  deciding round's judge sentence. The `duel_settled_signed` event carries `rule: 3`, `decided_by`
  (`only_correct`, `both_wrong`, `all_tied`), `decided_in` and a `rounds` list (riddle id and hash, pool,
  order, each pet's correctness, the three signed calls' hashes).
- **Views:** `duel_round_draws(duel_id)` lists every round's draw (each with `round`); `duel_draw` is
  round 1 as before.
- **Odds duel markets: no odds redeploy.** The odds contract reads `winner`, `settled_at` and
  `riddle_hash`; all keep their meaning (`riddle_hash` is round 1's sealed riddle, `settled_at` still counts
  from round 1's draw). A draw still voids the market. Opening prices now follow sudden death
  (`lib/opening-odds.ts duelOpening`: a pet's chance to be the only one right in the round that decides).
  Note: a pair that keeps tying for three rounds is now a draw where the coin used to pick a winner, so a
  few more duel markets may void; the 30 Oct calibration had 37 of 39 small-small duels both right on
  round 1, on easy riddles, so whether medium and hard rounds separate them is worth watching.
- **Brain key: unchanged.** The brain already holds `draw_duel_riddle` and `settle_duel_signed`; only
  their arguments grew (both new arguments are optional, so the live app's calls still work).
- **Storage:** two new side maps (`DuelRounds`, at most two draws per duel; `DuelNames`, two names of at
  most 32 bytes), written under the same room checks as the draws, cleared by `prune_duel`. **No migration**
  (the contract struct is unchanged, so there is no `migrate` call).

## Gas

`settle_duel_signed` keeps its 300 Tgas. Measured in the unit tests
(`three_rounds_settle_within_the_300_tgas_budget`): the host-side cost (9 signature recoveries, 3 Merkle
proofs, hashing, storage) of a 3-round settle is **3.36 Tgas more** than a 1-round one; the unit-test VM
doesn't count wasm instructions. On mainnet the 1-round settle of duel #74 burnt **8.8 Tgas** (receipt
`7GABqqd6…`). The payouts attach a fixed ~90 Tgas (three legs and the loss record at 20, the callback at
10), the same for any number of rounds. Even at three times the round-1 burn, a 3-round settle is about
26 + 90 Tgas: well inside 300, no need to split. A 3-round call's arguments are about 3 × 8 KB.

## Build

Reproducible (`cargo near build reproducible-wasm`, image pinned in `contracts/arena/Cargo.toml`) of commit
`6ae480f`, from a fresh clone (cargo-near can't build inside a git worktree): 466,882 bytes, sha256 hex
`536d07d50ca495bead2a44b41e52d94546c4461ba1873b35c220e3ad8a9db0eb`, bs58 `6cfGSF96kkagPrjQE2Gh1baRZMwgjjKUreVXC8DqqV8e`. Live now: `7P5YRDAd2y8AkoYCNWMABwqLaqL5iZcZW15ETc4di6vu` (the coin-toss release,
built at `981319b`; its build recipe gave 447,235 bytes): about 19.6 KB more, ≈ 0.2 NEAR more locked. On
31 Oct the arena held 5.487 NEAR with 468,727 bytes used (≈ 0.80 NEAR free): about 0.6 NEAR stays free
after the deploy, no top-up needed. The commit must be on GitHub for the clone below (push the branch
first).

Tests: arena 133 (8 for sudden death: `the_rounds_rule_is_the_apps`,
`both_right_plays_a_harder_round_2_and_it_decides`,
`a_round_that_decides_ends_the_duel_and_one_right_in_round_1_needs_no_more`,
`both_right_three_times_is_a_draw`, `both_wrong_in_round_2_is_a_draw`, `a_forged_round_is_refused`,
`a_hard_duel_stays_hard_and_never_asks_one_riddle_twice`, `three_rounds_settle_within_the_300_tgas_budget`);
app vitest 192 (`lib/duel-rule.test.ts` sudden death against the contract's vectors,
`lib/arena-signed.test.ts`: round 2 decides, three ties and both-wrong draws, a run cut off at round 2
resumes there).

## Steps (Isaac, with the admin key)

0. Rebuild and compare (anyone can):

```bash
git clone https://github.com/isaacessuman/kibble.git /tmp/kibble-sd && cd /tmp/kibble-sd && git checkout 6ae480f76f14310cc7cec21c9622ad0d574da906 && cd contracts/arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-sd/target/near/kibble_arena/kibble_arena.wasm
```

It must print `536d07d50ca495bead2a44b41e52d94546c4461ba1873b35c220e3ad8a9db0eb`.

1. Ship the app first (merge this branch to main; Netlify deploys it). It runs rule-1 and rule-2 duels
   exactly as today and plays rounds only for a duel pinned to rule 3, which the live contract never pins;
   on the live contract the new `duel_round_draws` view is simply missing and treated as "no rounds".
   (The other order would leave newly accepted duels unsettled until the app ships: the live app would ask
   the referee on a rule-3 duel, which the contract refuses.)

2. Deploy the reproducible wasm (no init call, no migration):

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-sd/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

3. Check: the new view answers, and the next accepted duel pins rule 3 with the names:

```bash
near contract call-function as-read-only arena.kibble.near duel_round_draws json-args '{"duel_id":74}' network-config mainnet now
```

```bash
near contract call-function as-read-only arena.kibble.near duel_signers json-args '{"duel_id":NEXT_DUEL_ID}' network-config mainnet now
```

4. Record the release for `pnpm verify` (`docs/releases.json`, `arena.kibble.near`): `code_hash`
   `6cfGSF96kkagPrjQE2Gh1baRZMwgjjKUreVXC8DqqV8e`, build `cargo near build reproducible-wasm (sourcescan/cargo-near:0.22.0-rust-1.99.1) at
   6ae480f76f14310cc7cec21c9622ad0d574da906`.

## Still trusted

- As before: Kibble could ask the judge more than once and keep the flags it likes (temperature 0 makes
  replies nearly fixed), and whether an answer is right is the judge model's call.
- The brain could leave a tied duel without drawing round 2; after a day either owner can call a draw and
  take both stakes back (`cancel_accepted`), as for any duel the brain doesn't settle.
