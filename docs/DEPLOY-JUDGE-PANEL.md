# Deploy: no single model can stall a result (1 Nov 2026)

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
- Riddle-of-the-day markets still have one referee: a stall there ends in a refund a day after
  the close, not a wrong result (docs/TRUST.md).
