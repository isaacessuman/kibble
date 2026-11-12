# Arena duel upgrades: judge panel, no farming, market freeze, auto-accept (built 31 Oct, NOT deployed)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

One deploy that carries **sudden death** (docs/DEPLOY-ARENA-SUDDEN-DEATH.md, whose rules all still hold)
and four more changes. It replaces that note's build: deploy **this** wasm, not `6cfGSF96…`.

## What changes

1. **Two judges, a third on disagreement.** New signer roles `duel_judge_2` and `duel_judge_3`. A duel
   accepted while judges 1, 2 and 3 are all registered **on three different models** pins the panel
   (`duel_signers.judges` lists the three; otherwise it is empty and the duel has one judge as in the
   sudden-death note). Every round then needs judge 2's signed verdict on **exactly judge 1's request**
   (same question, same reading order, its own model and prompt). When judges 1 and 2 agree on both pets
   the round takes their flags, and a third verdict is refused. When they differ on either pet, judge 3's
   verdict is required and **each pet's majority of the three** counts. `settle_duel_signed` takes a new
   `panel: {verdict_2, verdict_3?}` for round 1, and each `sudden_death` round has its own `panel`. The
   reason on chain uses the sentence of the first judge whose ruling stands; the event's `rounds[].judges`
   lists each judge's flags and call hashes.
2. **No farming.**
   - `create_duel` also asks the pets contract whether the challenger owns the challenged pet, and drops
     the challenge (nothing locked) if it does.
   - `accept_duel` also checks the acceptor doesn't own pet A (it may have changed hands after the
     challenge). The challenger accepting their own challenge was already refused.
   - At most **3 duels between the same two pets are accepted per 7 days**, either way round (the last 3
     accept times, by pair). This is checked at create and at accept. It counts accepted duels, not only
     settled ones, so parallel accepts can't slip past it. New view: `pair_duels(pet_a, pet_b)`.
   - Note: two accounts run by one person can't be told apart on chain. This stops one account farming
     itself, and caps any pair.
3. **Freeze before a market.** What was already safe and what changed:
   - Already safe: a duel's levels, brain tiers and signers (each pet's answer model and prompt, the
     judge's) were pinned at accept, and a signer change waits a day in the open. Duels run with no
     per-pet prompt, so the pet's `prompt_root` plays no part. Every pet of a tier answers with that
     tier's enclave and its one registered prompt.
   - Not safe: a featured duel's Odds market opens **before** the accept (`openFeatured`: create, open the
     market, `hold_duel_draw`, then accept). A level-up, or a signer change maturing, between the market
     opening and the accept would have changed who answers after people had bet.
   - Now: `hold_duel_draw` also reads both pets. At the **first** hold of a duel that isn't accepted yet,
     it pins the levels, names, brain-tier signers, judge(s), pools and rule there and then (`DuelFrozen`,
     shown as `duel_signers.frozen`). The accept keeps those pins, a failed accept doesn't drop them, and
     later holds change nothing. The app holds right after opening the market and accepts only once the
     hold shows. `hold_duel_draw` now wants 80 Tgas (the app was sending 40; changed). A duel with no
     market, or whose market opened after the accept, is pinned at accept as before.
4. **Auto-accept rules on chain.**
   - `set_auto_accept(pet_id, {max_stake, max_level_gap, enabled})`: owner only, checked with the pets
     contract's `is_owner`. The first set attaches exactly **0.01 NEAR**, refundable and counted as owed,
     so storage can't spend it. An update by the same owner attaches nothing. When a new owner sets rules,
     the old owner's deposit is refunded.
   - `clear_auto_accept(pet_id)`: the owner who set the rules clears them and gets the deposit back.
   - `auto_accept(duel_id)`: anyone may call it (give it 120 Tgas). It checks enabled, stake ≤
     `max_stake`, level gap ≤ `max_level_gap`, not the same owner on both sides and the pair cap, then
     locks pet B's stake for the rules' owner with the same `lock_stake_for` path as `accept_duel`. That
     only works while that account still owns the pet.
   - View: `auto_accept_of(pet_id)`.

Gas: `accept_duel` now reads `is_owner` twice and both pets in one step. Every view is attached 10 Tgas
(`is_owner` was 20), so the whole accept still fits the **100 Tgas** the site attaches (4 × 10 + 45 for
the callback, plus the call itself). The unit tests measure the panel settle with **all three judges in
every round** (three rounds = 6 answers + 9 verdicts) at **5.5 Tgas** more host gas than one round. With
mainnet's 8.8 Tgas for a one-round settle and the fixed ~90 Tgas of payouts, it stays well inside the 300
Tgas `settle_duel_signed` is given. A 3-round panel call carries about 40 KB of arguments.

Storage: four new side maps (`DuelPanels`, `PairRecent`, `AutoAccept`, `DuelFrozen`). **No migration**:
the contract struct is unchanged.

## Judges: models and the exact calls

Judge 1 stays the GLM judge already registered. Judges 2 and 3 run on the two Qwen enclaves the pet tiers
already use, both checked as model-signing on 28 Oct (docs/DEPLOY-ARENA-SIGNED.md). All three use the same
judge prompt, `DUEL_JUDGE_PROMPT` in `lib/duel-rule.ts`, sha256
`5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319` (the app refuses a judge whose
registered prompt isn't this one).

| Role | Model | Enclave address |
|---|---|---|
| `duel_judge` (registered) | `z-ai/glm-5.3-flash` | `0x3b753b4406613c5e70ae640508632b600424fa0c` |
| `duel_judge_2` | `Qwen/Qwen3.6-35B-A3B-FP8` | `0xfdbd7952498b333206f360d71d97a1e0961e8ddf` |
| `duel_judge_3` | `Qwen/Qwen3.8-27B` | `0x835ab53d20294ef795906dff21ae4c045336aa26` |

Check each enclave's attestation is still current before registering (`pnpm tsx scripts/attest.mts` as
for the pet signers). Qwen3.6-35B also answers for medium and big pets, so judge 2 sometimes rules on
answers from its own model; with judges 1 and 3 on other models, a lone bias can't decide a split. Neither
Qwen model has been calibrated as a judge yet (`scripts/calib/duel-judge.calib.ts` measured GLM only).
Worth one calibration run before registering, so the JSON verdicts parse.

## Build

Reproducible (`cargo near build reproducible-wasm`) of commit `7c7a739`
(`7c7a73924d9ce3f780c29f0aa8b01dbdbaa7c413`), from a fresh clone: **501,933 bytes**, sha256 hex
`6a7ddafadd901554da1f866b511f225dd1e7031356e0eaa24907fa4465af1bb1`, bs58
`8AhXLjeJ4dMyPuZvxWdjJfiqB63x6wiZDr5rNVpogmHA`. Live now: `7P5YRDAd2y8AkoYCNWMABwqLaqL5iZcZW15ETc4di6vu`
(about 447 KB). That is about **54.7 KB more, ≈ 0.55 NEAR more locked**. On 31 Oct the arena held 5.487 NEAR
with 468,727 bytes used (≈ 0.80 NEAR free), which would leave about 0.2 NEAR, close to the arena's 0.05 NEAR
growth margin. **Top up the arena with 1 NEAR first.**

Tests: arena 142 (17 for this release and sudden death), app vitest 195.

## Steps (Isaac, with the admin key)

0. Push the branch, then rebuild and compare:

```bash
git clone https://github.com/isaacessuman/kibble.git /tmp/kibble-up && cd /tmp/kibble-up && git checkout 7c7a73924d9ce3f780c29f0aa8b01dbdbaa7c413 && cd contracts/arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-up/target/near/kibble_arena/kibble_arena.wasm
```

It must print `6a7ddafadd901554da1f866b511f225dd1e7031356e0eaa24907fa4465af1bb1`.

1. Top up the arena (1 NEAR):

```bash
near tokens kibble.near send-near arena.kibble.near '1 NEAR' network-config mainnet sign-with-keychain send
```

2. Ship the app first (merge the branch to main; Netlify deploys it). On the live contract the new views
   are missing and read as "none", a duel is never pinned to a panel, and `hold_duel_draw` at 80 Tgas works
   either way.

3. Deploy (no init call, no migration):

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-up/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

4. The brain's arena key gains `auto_accept`. A new key is generated locally and stored in `.env` and
   Netlify; the current key becomes `BRAIN_ARENA_KEY_PREV`. Isaac adds the public key:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id arena.kibble.near --function-names 'settle_duel, deliver, commit_duel_riddle, settle_duel_signed, draw_duel_riddle, hold_duel_draw, propose_riddle_pools, auto_accept' use-manually-provided-public-key ed25519:PUBLIC_KEY network-config mainnet sign-with-keychain send
```

5. Register judges 2 and 3 (each role's first registration counts at once, so the next accepted duel gets
   the panel):

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"duel_judge_2","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"duel_judge_3","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

6. Check: `signers` lists all seven roles, and the next accepted duel shows `"rule": 3` with three
   `judges`:

```bash
near contract call-function as-read-only arena.kibble.near signers json-args '{}' network-config mainnet now
```

```bash
near contract call-function as-read-only arena.kibble.near duel_signers json-args '{"duel_id":NEXT_DUEL_ID}' network-config mainnet now
```

7. Record the release for `pnpm verify` (`docs/releases.json`, `arena.kibble.near`): code_hash
   `8AhXLjeJ4dMyPuZvxWdjJfiqB63x6wiZDr5rNVpogmHA`, build `cargo near build reproducible-wasm
   (sourcescan/cargo-near:0.22.0-rust-1.99.1) at 7c7a73924d9ce3f780c29f0aa8b01dbdbaa7c413`.

## Still trusted

- Whether an answer is right is the judges' call. Kibble could still re-ask a judge and keep the flags it
  likes (temperature 0 makes replies nearly fixed). With a panel it would have to do so on two or three
  enclaves at once.
- The pair cap and the same-owner check see accounts, not people.
- Featured house pets: the pair cap also applies to them, so the same two house pets can be featured at
  most three times a week.
