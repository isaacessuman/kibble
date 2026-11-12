# Arena: personal duels (built 3 Nov, deployed 3 Nov: tx 5Gm3NTHT…)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Same-size pets drew six duels of six (3 Nov): both answer with one model, one fixed prompt, at
temperature 0, so they give the same answer, and only the pet id label differs. Isaac chose two changes
(3 Nov), both in this release, for duels **accepted once the new answer keys are in force**:

- **Each pet answers as its personality.** At accept the arena records both pets' `personality_id`
  (from the same `get_pet` view it reads the levels and names from; 1 to 16 lowercase letters, else
  `"plain"`). Every answer request of the duel then asks `{market, personality, pet, riddle}` (key order
  as written; `signed::pet_request_as`), checked byte for byte like today, under a new fixed prompt,
  `PET_DUEL_PROMPT` (apps/web/lib/signed-rules.ts), whose sha256 the answer keys are registered with.
  Each personality there is a way of working a riddle out, not only a voice (the grumpy pet takes words
  literally, the detective checks each clue, the cheeky one looks for the pun, the sleepy one goes with
  its gut…). Measured on 24 riddles of the bank before building (both duel models, every personality):
  two different personalities on one model split, one right and one wrong, in **20 to 25% of rounds**,
  against none with today's prompt. Two pets of one size **and** one personality (four of the eight pets
  are sages) still answer alike; for them only the second change helps.
- **Both wrong plays another round.** Under rule 4 a round where both pets miss plays on, as two right
  answers already do. The next round's pool follows the tie: **one harder after both right, one easier
  after both wrong** (easy stays easy, hard stays hard; `draw::path_pool`). The judges rule a round after
  the next round's seed may already be drawn, so a later round's draw is **only its seed**
  (`duel_round_draws` shows `index: null` for it); `settle_duel_signed` works its riddle out from the
  seed and the rounds before it (`draw::pick_fresh` in the path's pool, never a riddle an earlier round
  asked) and checks the Merkle proof against that pool's root. A draw is now only **three tied rounds**
  (`decided_by` `all_tied` when the third was both right, `both_wrong` when it was both wrong).

## What changes on chain

- **Rule 4**, pinned at accept (or at an Odds market's hold) when the judge and pools are registered, as
  now, **and both pets' answer signers were registered `personal`**. Otherwise the duel pins rule 3 as
  today: nothing changes until step 3 below has waited out its day.
- `set_signer_key(role, address, model, prompt_sha256, personal?)`: the new optional `personal` (only for
  `pet_small`, `pet_medium`, `pet_big`). `signers` and `duel_signers` show `personal` on every signer;
  `duel_signers` shows `rule: 4` and `minds: ["sage", "detective"]`.
- New view `pool_set(version)`: one registered pool set (roots and sizes), for the path's pool.
- The `duel_settled_signed` event carries `rule` (3 or 4), `minds`, and each round's actual `pool` and
  `index`; `duel_riddle_drawn` logs `pool` and `index` as null for a rule-4 later round.
- Reason on chain (rule 4): "Only Judge was right.", "Round 1 tied; only Maple was right in round 2.",
  "Rounds 1 to 2 tied; only Judge was right in round 3.", "Tied in all 3 rounds; a draw, stakes back."
  Rule 3 keeps its wording.
- **Storage:** two new side maps (`DuelMinds`: two ids of at most 16 bytes per rule-4 duel, cleared by
  `prune_duel` and by a failed accept; `PersonalSigners`: one flag per registered version). **No
  migration**, no init call.
- **Brain key: unchanged** (`draw_duel_riddle` and `settle_duel_signed` keep their names and arguments).
- **Odds: no redeploy.** The odds contract reads `winner`, `settled_at` and `riddle_hash`, which keep their
  meaning. The app opens a duel market's Draw from the rule-4 model (`roundsSplit` in
  lib/opening-odds.ts) once the arena's answer keys are personal, and counts personal duels' draws apart
  (lib/draw-rate.ts: one size and one personality, or anything else), so the old draw record doesn't price
  the new duels.

## Gas

Rule 4 adds one pool-set read and one `pick_fresh` per later round to `settle_duel_signed` (a hash and a
few steps), next to the 9 signature recoveries a 3-round settle already makes: inside the 300 Tgas it
has, as measured for rule 3 (docs/DEPLOY-ARENA-SUDDEN-DEATH.md).

## Build

Reproducible (`cargo near build reproducible-wasm`, image pinned in `contracts/arena/Cargo.toml`) of commit
`01f8cfe` on the `arena-personal-duels` branch: 540,280 bytes, sha256 hex
`c2f03e5841b7b1bc4bf5e7c354db1c03a11c87920eb220031196432a737064f9`, bs58
`E7xZpubzQ6XWMieAGteu3axvgA8CTBZeHNeWyhuFn41e`. Live now: `8D1vrf8Ed6Yna499CdbmssyxQRV7tmBDWESKJzR7wykF`
(533,810 bytes): 6,470 bytes more, about 0.065 NEAR more locked. On 3 Nov the arena held 6.488 NEAR with
572,584 bytes used (about 0.76 NEAR free): about 0.70 NEAR stays free after the deploy, no top-up needed.

Tests: arena 230 (4 new for rule 4: `the_personal_rule_is_the_apps` (the vectors the app tests hold),
`personal_signers_pin_rule_4_with_each_pets_personality`, `both_wrong_plays_an_easier_round_and_it_decides`
(a riddle from the wrong pool, an answer without the pet's personality or with the other pet's, all
refused), `three_tied_rounds_of_either_kind_are_a_draw`); app vitest 436 (`lib/duel-rule.test.ts`,
`lib/signed-rules.test.ts` with the exact request bytes and the prompt hash, `lib/arena-signed.test.ts`:
a personal duel where both miss round 1 and round 2 comes from the easier pool). `pnpm verify` passes on
the live duels (89 checks) and checks rule-4 duels too (each answer asked as the recorded personality, the
path's pool and pick).

## Steps (Isaac, with the admin key)

0. Rebuild and compare (anyone can):

```bash
git clone https://github.com/isaacessuman/kibble.git /tmp/kibble-personal && cd /tmp/kibble-personal && git checkout 01f8cfe && cd contracts/arena && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-personal/target/near/kibble_arena/kibble_arena.wasm
```

It must print `c2f03e5841b7b1bc4bf5e7c354db1c03a11c87920eb220031196432a737064f9`.

1. Deploy the reproducible wasm (no init call, no migration). The live app keeps working: the contract
   still pins rule 3 until step 3's keys are in force.

```bash
near contract deploy arena.kibble.near use-file /tmp/kibble-personal/target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

2. Ship the app: merge the `arena-personal-duels` branch to main (Netlify deploys it). It runs rule-3
   duels exactly as today and rule-4 duels the new way.

3. Register the three answer keys in character: the same enclaves and models as now (versions 5, 6 and 7),
   the new prompt's sha256, `personal: true`. Each change waits a day in the open (`signer_pending`); duels
   accepted after that are rule 4.

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_small","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"b151580931ce929b5bb8d7439ba7b181c83b144aafd212e4f0b52df65fdee106","personal":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_medium","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"b151580931ce929b5bb8d7439ba7b181c83b144aafd212e4f0b52df65fdee106","personal":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_big","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"b151580931ce929b5bb8d7439ba7b181c83b144aafd212e4f0b52df65fdee106","personal":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

4. Check: the three changes wait with `personal: true`, then (a day later) are in force, and the next
   accepted duel pins rule 4 with both personalities:

```bash
near contract call-function as-read-only arena.kibble.near signers json-args '{}' network-config mainnet now
```

```bash
near contract call-function as-read-only arena.kibble.near duel_signers json-args '{"duel_id":NEXT_DUEL_ID}' network-config mainnet now
```

5. Record the release for `pnpm verify` (`docs/releases.json` and apps/web/lib/releases.json,
   `arena.kibble.near`): `code_hash` `E7xZpubzQ6XWMieAGteu3axvgA8CTBZeHNeWyhuFn41e`, build `cargo near build
   reproducible-wasm (sourcescan/cargo-near:0.22.0-rust-1.99.1) at 01f8cfe5ce740b1f28da19fe7e8bd1a1cdbeb183`.

## Still trusted

- As before: Kibble could ask an enclave more than once and keep the reply it prefers (temperature 0
  makes replies nearly fixed), and whether an answer is right is the judges' call.
- What each personality's line in the prompt says is Kibble's wording, fixed by its hash; the arena only
  checks that each pet was asked as the personality it recorded, not that the prompt is fair to every
  personality. Measured, some personalities are right more often than others (the cheeky small pet least).
- The brain could leave a tied duel without drawing the next round; after a day either owner can call a
  draw and take both stakes back (`cancel_accepted`), as for any duel the brain doesn't settle.
