# Arena: moods (built 3 Nov, deployed 3 Nov: tx CRY9UUj6…)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Personal duels (docs/DEPLOY-ARENA-PERSONAL.md) made pets of one brain size answer differently when their
personalities differ. Two pets of one size **and** one personality (four of the eight pets are sages) still
gave the same answer. Isaac chose moods (3 Nov): for duels **accepted once the answer keys are registered
with `moods`** (rule 5):

- **Each round's draw seed gives each pet a mood**, never the same for both: pet A's is byte 0 of
  sha256(seed ‖ "mood") mod 8, pet B's (A + 1 + byte 1 mod 7) mod 8, from careful, bold, curious, stubborn,
  dreamy, steady, playful, practical (`signed::moods_of`, lib/duel-rule.ts `seedMoods`). The seed is drawn
  after the accept, so nobody knows the moods before the round.
- Every answer request asks `{market, mood, personality, pet, riddle}` (`signed::pet_request_in`), checked
  byte for byte under a new prompt, `PET_MOOD_PROMPT` (apps/web/lib/signed-rules.ts), which says how each
  personality and each mood goes about a riddle. sha256 `63f49d87355e01c92b8fa9d692af4b0c37f67b6ff35a47e0a1077e086e3cd031`.
- Everything else is rule 4: personalities recorded at accept, both wrong plays an easier round, a draw only
  after three tied rounds.

Measured before building (24 riddles of the bank, both duel models): two sages in different moods split, one
right and one wrong, in 13 to 22% of rounds (two grumpy pets: 18 to 19%), against none without moods, and
each mood got about as many right as the plain prompt minus a few. A mood that told pets to distrust the
famous answer cut the small brain to 6 of 24 right and was replaced by "steady".

## What changes on chain

- `set_signer_key(…, personal?, moods?)`: `moods` (implies `personal`, pet-answer roles only). `signers` and
  `duel_signers` show `moods` on every signer; `duel_signers` shows `rule: 5`.
- Rule 5 is pinned when both answer signers have moods; one with `personal` only gives rule 4, as now. The
  three keys already waiting (v12, v13, v15, flagged before this release) read as personal without moods.
- The `duel_settled_signed` event's rounds carry `moods` ([pet A's, pet B's]).
- No new storage map, no migration, no init call. The brain key is unchanged.

## Build

Reproducible (`cargo near build reproducible-wasm`) of commit `3c84c30a74d32c98a19d3cb7f63a1d50f64e3229` on the `arena-moods` branch:
541,231 bytes, sha256 hex `0f775db41471ccf0f5b267dfd6d06cb8d9c3080181a65e9683eb7e22e39faf15`, bs58
`23Ngdv8JRBh4dALcM11FnKkdwF6Nzb8ML473cj8XRm9N`. Live now: `E7xZpubzQ6XWMieAGteu3axvgA8CTBZeHNeWyhuFn41e`
(540,280 bytes): 951 bytes more, about 0.01 NEAR. The arena has about 0.70 NEAR free.

Tests: arena 233 (3 new: `moods_are_two_different_ones_from_the_seed`,
`mood_signers_pin_rule_5_and_older_personal_ones_stay_rule_4`,
`two_sages_answer_in_their_rounds_moods_and_nothing_else_settles`); app vitest 439 (the moods and request
bytes against the contract's vectors, the prompt hash, a rule-5 duel run end to end).

## Steps (Isaac)

1. Deploy (the live app keeps working: it runs rule 3 and 4 as now; nothing pins rule 5 until step 3):

```bash
near contract deploy arena.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_arena/kibble_arena.wasm" without-init-call network-config mainnet sign-with-keychain send
```

2. Claude merges `arena-moods` to main (the app for rule 5) and records the release in both releases.json.

3. Register the three answer keys with moods. Each replaces the key now waiting for its role and waits a
   day again:

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_small","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"63f49d87355e01c92b8fa9d692af4b0c37f67b6ff35a47e0a1077e086e3cd031","personal":true,"moods":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_medium","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"63f49d87355e01c92b8fa9d692af4b0c37f67b6ff35a47e0a1077e086e3cd031","personal":true,"moods":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_big","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"63f49d87355e01c92b8fa9d692af4b0c37f67b6ff35a47e0a1077e086e3cd031","personal":true,"moods":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## Still trusted

- As for rule 4. The mood lines are Kibble's wording, fixed by the prompt's hash; a mood can suit one
  riddle better than another, which is luck both pets share (each gets a random mood every round).
