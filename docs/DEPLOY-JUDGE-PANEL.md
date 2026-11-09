# Deploy: no single model can stall a result (1 Nov 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

**Why.** On Sunday 1 Nov (W44) the bracket stopped for three hours, 10:01 to 13:26 UTC. The pets
answered at once, but the one match-referee model (glm-5.3-flash, JSON mode, temperature 0) kept
echoing its input back instead of a verdict for those matches, and only that model's key could
judge a Sunday match. Replayed later, the judge-style request read every one of those matches on
all three models.

**What changes.**

- **Odds upgrade 18.** Three new signer roles, `match_judge`, `match_judge_2` and `match_judge_3`.
  A Sunday market opened once all three are registered, on three different models, pins them. Its
  matches are then judged like a duel: each judge sees the arena's judge request (`judge_request`,
  the same prompt as the duel judges) and only says whether each pet's answer is right. The answers
  are read in an order fixed by the slot (bit 0 of sha256(slot ‖ "order")). `commit_match` then takes
  `judges` (two or three signed verdicts, in any order; each verdict's judge is the one whose model
  it asked) instead of `verdict`. Two judges that agree on both pets decide, or all three by each
  pet's majority. If exactly one pet is right, it wins. If both are right or both are wrong, the
  match goes to the higher level at the open, then pet A, as before. Markets opened before keep the
  match referee. No migration. `upgrade_10` shows `match_judges` and, for a market, its `judges`.
  `repin_signers` covers the judges too.
- **Arena.** A panel duel's round can be ruled by any two of its three judges. A verdict's judge is
  the one whose model it asked (the three models already have to differ), so judges 2 and 3 can rule
  while judge 1's model is down. Three verdicts are now accepted even when two agree. The arguments
  of `settle_duel_signed` are unchanged. No migration.
- **App** (already live, commit `6ddb41b`):
  - Judges 1 and 2 are asked at once. Judge 3 is asked when one of them fails or they disagree.
    Every verdict is kept, so the next knock only asks for what is missing.
  - The W45 Sunday market waits for the three match judges. If they aren't registered, it opens
    on the referee a day before its Sunday rather than skip.
  - Judged Sundays are priced on the judge rule.
  - Leaked "…</think>" text is hidden in the transcripts. The signed bytes are not changed.
  - `pnpm verify` and the duel proof pages identify each judge by its model.

**Deployed 1 Nov 2026, about 14:00 UTC** (both contracts, then the three judges). The app works with the old and the new contracts.
the three match judges. W45 then opens on the panel at the next hourly pass.

## 1. Build check (reproducible, from a clean clone of commit 6ddb41b)

```bash
rm -rf /tmp/kibble-panel && git clone https://github.com/isaacessuman/kibble /tmp/kibble-panel && cd /tmp/kibble-panel && git checkout 6ddb41b && cd contracts/odds && cargo near build reproducible-wasm && cd ../arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-panel/target/near/kibble_odds/kibble_odds.wasm /tmp/kibble-panel/target/near/kibble_arena/kibble_arena.wasm
```

Expected: odds `4993168d308a492f7aeb4dda8871f3191a3f1695580b1f78226234f38d716652` (676,984 bytes, bs58 `5xCr9d6DFVuYYu9RiqMGkidCaC4RsbrzYcccopXB64ED`), arena `1ae9e661270a944ca79f8a4e2aebc6c295334f87855739319cf01c9c307db6a9` (502,838 bytes, bs58 `2p4Tpa3oSSgGd4a2LPvi7cQhgZCYbMNnDj5vBcTK5TAx`). Built with sourcescan/cargo-near:0.22.0-rust-1.99.1.

Tests: odds 166 (new `u18_*`: a Sunday settles on judges 2 and 3 with judge 1 down, on all three
by majority, both right goes to the level, a referee verdict or one judge alone or one judge twice or
a forged or reordered verdict is refused, markets without three distinct judges keep the referee,
the reading order matches the app's vectors). Arena 148 (new: any two judges rule a round while
judge 1 is down, three verdicts taken when two agree, one judge twice refused).

## 2. Deploy (no init call, no migration)

```bash
near contract deploy odds.kibble.near use-file /tmp/kibble-panel/target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-panel/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

## 3. Register the three match judges on Odds

These are the arena's duel judges: the same enclaves, models and judge prompt (sha256
`5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319`, lib/duel-rule.ts
DUEL_JUDGE_PROMPT). A role registered for the first time counts at once.

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"match_judge","address":"0x3b753b4406613c5e70ae640508632b600424fa0c","model":"z-ai/glm-5.3-flash","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"match_judge_2","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"match_judge_3","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"5b59c69ffb29cd84f0681ba72958873369c8e5f1087df9570e96ee5bfff14319"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## 4. Check

```bash
near contract call-function as-read-only odds.kibble.near upgrade_10 json-args '{}' network-config mainnet now
```

`match_judges` lists the three. After W45 opens, the same view with `{"market_id":"<W45 id>"}`
shows its `judges`. Then record both releases in `docs/releases.json` with the hashes above, built
at `6ddb41b`.

## Still trusted

- Whether an answer is right is still the judges' call. Two of three models must now agree, so one
  model's mistake no longer decides a match.
- If two of the three models are down at once, a match waits for one to come back.
- Riddle-of-the-day markets moved to their own three-judge panel in upgrade 19 (below).

# Odds upgrade 19 (1 Nov 2026): riddle-of-the-day markets on the three-judge panel

**Deployed 1 Nov 2026** (the contract, then the three riddle judges).

**What changes.**
- Three new roles: `riddle_judge`, `riddle_judge_2` and `riddle_judge_3`. A riddle market opened while
  all three are registered (on three different models, with the pet-answer enclave registered) pins
  them.
- Such a market settles only through `resolve_riddle_panel(market_id, riddle, verdicts, cracked,
  pet_answer, riddle_proof)`. It takes two or three judges' signed verdicts in any order; each judge
  is the one whose model the call asked. Each verdict is the riddle referee's own canonical request
  and prompt, about exactly the pet's signed answer. Two judges that agree, or all three by
  majority, decide.
- `resolve_riddle_signed` refuses such a market. Markets opened before keep the single referee.
- New views: `panel_verdicts_of(market_id)`, `upgrade_10.riddle_judges`, and
  `upgrade_10(market).market.riddle_judges`.
- No migration: a new storage key, and no stored struct changed.
- The app (commit `7a4722b`, live) asks judges 1 and 2 at once, and judge 3 when one of them fails,
  hangs for 20 s, or they disagree.

**Measured before building** (1 Nov, W44's real pet answers, the referee request on each model):
- glm-5.3-flash, Qwen3.6-35B and Qwen3.8-27B each read 7 of 7 right answers as cracked.
- Each also read 7 of 7 wrong or hedged ones as missed.
- Qwen3.8-27B took up to 59 s on some, which is what the 20 s fallback is for.

**Build** (reproducible, `sourcescan/cargo-near:0.22.0-rust-1.99.1`, commit `7a4722b`):
- odds sha256 `0fb1d98855a20b32764b0df84bc010feeccbe0352e5d3894aa183c87fcadcb9d`
- 691,112 bytes, bs58 `24GQb4B8o3jCMrmwS1V6HphTkBQ76tzVQRjpfTDMLxCk`
- Tests: odds 168 (new `u19_*`).

```bash
near contract deploy odds.kibble.near use-file /tmp/kibble-riddle/target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

Register the three riddle judges. They use the same enclaves as the match judges, with the riddle
referee's prompt (sha256 `322648fb…02c3`, `content/riddles.json` market_referee_prompt):

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"riddle_judge","address":"0x3b753b4406613c5e70ae640508632b600424fa0c","model":"z-ai/glm-5.3-flash","prompt_sha256":"322648fbb694e43137bc7b9c690bb943419fbb4a70fa0a97caee1e354c5802c3"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"riddle_judge_2","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"322648fbb694e43137bc7b9c690bb943419fbb4a70fa0a97caee1e354c5802c3"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction odds.kibble.near set_signer_key json-args '{"role":"riddle_judge_3","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"322648fbb694e43137bc7b9c690bb943419fbb4a70fa0a97caee1e354c5802c3"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

# Pets (1 Nov 2026, evening): an XP-only Sunday still crowns its champion

**Deployed 1 Nov 2026.**

`award` now takes an amount of 0 (it used to require more than 0). The callback still reads the
week's Kibble Odds market and acts only for its final winner, once per market. It adds the champion's
title (which unlocks the champions-only looks) and records `award_of_market`. With an amount of 0 it
moves nothing. There is no state change and no migration. Test: `an_xp_only_sunday_still_crowns_its_champion_with_nothing_moved`
(pets 223).

The app (commit `8da2944`, live) sends the award of 0 on XP-only weeks. On the old contract it gives
the XP at once and sends the title later. The hourly pass crowns W44's champion (Judge, #3) once this
is deployed.

Build: reproducible at `8da2944`. pets sha256 `7fafc09f9987722df2261dbfd1f6a0834081faf2b6c7f3a6cc7733d62628a386`,
bs58 `9bSDQmF9kefUihLpHFdAhNhazxc3a3YxNzprZEft96wf`.

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-pets/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

# Odds upgrade 20 and pets v16 (1 Nov 2026, night): contract hardening

**Odds upgrade 20 deployed 1 Nov 2026** (tx `859cfZf8ng33dxXzTRHr8SUyTGmLe4Cw4rJV5fJQSQXU`, code hash checked on chain). **Pets v16 deployed 1 Nov 2026** (tx `FXwx3ame9fyJ34MuuNzSjXcu5BkgPxAcpTDwnF3LLKT1`, code hash checked on chain). Code at commit `45774db` (with the review fixes: `award_amount_of`, a clearer repin error). Both are code-only changes: no init call
and no migration.

**What changes on chain.**
- **Odds upgrade 20.**
  - `set_signer_key` refuses a judge on a model that another seat of the same panel already uses, either
    in force or waiting out its day. A panel therefore always has three different models.
  - `repin_signers` no longer fails the whole call when a panel's new pins would share a model. That panel
    keeps its old pins and the call logs `panel_kept`; the pet-answer and referee keys still move.
  - Rotating models: a seat can always take a new key on its own model. Swapping two seats' models
    (A and B) is refused directly; move one seat to a fourth model first, then the other, then back,
    each change waiting out its day.
- **Pets v16.**
  - Unlisting (`set_stud_fee` with no fee) skips the level and awake checks, so an owner can always take
    a listing down, including for a sleeping pet.
  - A market crowned with an award of 0 (an XP-only Sunday) can be topped up once to a NEAR prize, for
    the same champion only, with no second title. A market paid in NEAR stays final.
  - The amount of each award is now kept under a new storage key, `AwardAmounts`, appended to the enum.
    Awards made before v16 have no amount on record, so they can't be topped up. A new view,
    `award_amount_of(market_id)`, says what a market's award paid ("0" means it can still be topped up once).
  - The app never sends a top-up by itself: its hourly pass only crowns XP-only weeks with 0. A top-up is
    a deliberate `award` call from the brain for the same champion. It goes into the champion's bowl,
    so if the pet was sold since, the buyer gets it.
  - Deploy v16 before an XP-only week you may want to top up is crowned: a crowning made on v15 is final.

**What doesn't change.** No stored struct changed and no migration is needed. Every existing view and
method keeps its arguments. Markets already open keep their pins.

**Tests.** Pets 228 (new: `an_xp_only_crowning_can_be_topped_up_once_to_a_near_prize`,
`a_sleeping_or_young_pet_can_always_be_unlisted`). Odds 170 (new: `u20_a_judge_never_shares_a_model_with_its_panel`,
`u20_a_repin_moves_a_markets_judges_to_the_keys_in_force`; `commit_match` with three judges measured at
3.75 Tgas of host gas, against the 200 Tgas the app sends). Arena 149 and market 41 are unchanged.

**Build** (reproducible, `sourcescan/cargo-near:0.22.0-rust-1.99.1`, from a clean clone of `45774db`):

```bash
rm -rf /tmp/kibble-u20b && git clone https://github.com/isaacessuman/kibble /tmp/kibble-u20b && cd /tmp/kibble-u20b && git checkout 45774db && cd contracts/odds && cargo near build reproducible-wasm && cd ../pets && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-u20b/target/near/kibble_odds/kibble_odds.wasm /tmp/kibble-u20b/target/near/kibble_pets/kibble_pets.wasm
```

Expected:
- odds `fd6586a0906033f0ca77e2081d6b155bf71be7efa1fb3eb82f12595a46e8d450` (693,880 bytes, bs58 `J49wNtvhQqBRVkqxSBYEzmzPi59LM3Fip5UnMaJVLtM5`)
- pets `f4a9c0dd990d1db757784dee7cc55587200ef74728a317f24437395e1c68c58f` (734,972 bytes, bs58 `HU4cKh8XGN74z14zWhhxRn1HhLZ2d3Z1Zvv5zosLwD9p`)

**Deploy** (odds grows by about 2.6 KB, roughly 0.03 NEAR more held for storage):

```bash
near contract deploy odds.kibble.near use-file /tmp/kibble-u20b/target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-u20b/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

**Check.** `pnpm verify` should pass. `upgrade_10` should still list three different models for each panel.

# Pets v17 (2 Nov 2026): the shelter lists only pets that can leave

**Deployed 2 Nov 2026** (tx `CdAnkcvu28Fa9aZGiWx9SwpsvgtYAmt2T8aBDXm4jxPR`, code hash checked on chain). Code at commit `ce1cf9f`. Code only: no init call, no migration, no
stored struct changed.

**What changes on chain.** The `shelter` view leaves out an abandoned pet that is still in a duel or a
job (`locked > 0`) or held for an open Kibble Odds market, which `adopt_abandoned` would refuse anyway.
Such a pet is still `abandoned` in `get_pet`, and shows on the cots once the lock or hold passes.
Nothing about adopting, feeding or paying changes. Test: `the_shelter_lists_only_pets_that_can_leave`
(pets 229).

**Build** (reproducible, `sourcescan/cargo-near:0.22.0-rust-1.99.1`, from a clean clone of `ce1cf9f`):

```bash
rm -rf /tmp/kibble-v17 && git clone https://github.com/isaacessuman/kibble /tmp/kibble-v17 && cd /tmp/kibble-v17 && git checkout ce1cf9f && cd contracts/pets && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-v17/target/near/kibble_pets/kibble_pets.wasm
```

Expected: pets `76827d757f4a8efed14e5be3e7a95cb99b5fe5c9e80f121629f6a82c5ee5db0d` (735,129 bytes, bs58
`8ycWqWJBfgAX72EVwWJf8Bh9b1DBFNwfNWt4QQmWt1Lx`). The built file is already at that path on Isaac's machine.

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-v17/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

**Check.** `pnpm verify` passes once `docs/releases.json` records the new hash (done after the deploy).
