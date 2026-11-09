# Deploy: pets v18.2, unbiased birth rolls (3 Nov)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

**Deployed 3 Nov 2026** by Isaac, transaction `GfCe4S9p9J4n2Y1jG5RAuw6kEbTX7NBvaBPL8hkbJcPA`; the code hash on chain is `HTCsQAzuv4F8Nv9ha6Z9cxGo9uKfTe1sZpdi9Q1LG6N6`, built at commit `80de149`. A code-only upgrade of
`pets.kibble.near`: no init call, no migration, no stored struct changed, no new storage key, no method
added or removed. Everything but the birth roll behaves exactly as v18.1.

## What changes

A new pet's colour, personality and rare trait were rolled from one byte of the block's random seed
modulo 100. A byte runs 0 to 255, so results 0 to 55 came up three times in 256 and 56 to 99 only twice,
and the first entries of each table were favoured:

| Roll | Written weights | v18.1 actually gave | v18.2 gives |
|---|---|---|---|
| Colours | 24 · 19 · 19 · 19 · 14 · 5 | 28.1 · 22.3 · 19.9 · 14.8 · 10.9 · 3.9 | the written weights |
| Personalities | 16 · 15 · 14 · 12 · 12 · 11 · 10 · 10 | 18.8 · 17.6 · 16.4 · 13.7 · 9.4 · 8.6 · 7.8 · 7.8 | the written weights |
| Any rare trait | 20% (5% each) | 23.4% (5.86% each) | 20% (5% each) |
| A litter's trait | 5 · 25 · 50% | 5.9 · 29.3 · 58.6% | 5 · 25 · 50% |
| Comet at a birth | 1% | 1.17% | 1% |
| Species | 1 in 6 each | 16.4–16.8% | 1 in 6 each |
| Fresh personality in a litter | 1 in 5 | 20.3% | 20% |

`pick(seed, at, len, n)` in `contracts/pets/src/pet.rs` reads `len` bytes starting at `at` and returns
the first one below the largest multiple of `n` that fits in a byte (200 for n = 100, 252 for 6, 255 for
5), modulo `n`; every accepted value is equally likely. If every byte is above that limit (for n = 100 and
four bytes, about twice in a thousand pets) the window is read as one number modulo `n`, whose bias is
under n in 2³². Each roll has its own bytes of the 32-byte seed: species 0–3, colour 4–7, personality
8–11, trait 12–15; for a litter, which parent's species 16 and colour 17, a fresh personality 18–21 and
which parent's 22, the trait chance 23–26, which parent's trait 27, a fresh trait's kind 28, a comet
29–31.

Pets already born keep what they rolled. Nothing on chain is recomputed.

## Tests

`cargo test` in `contracts/pets`: 303 passed (301 before, plus two):
- `pick_is_uniform_and_the_accepted_part_is_exact`: every two-byte window (65,536) is run through
  `pick` and matches the exact formula; for the windows the contract uses, every all-rejected window
  (56⁴ ≈ 9.8 million for n = 100) is run through `pick`, and each value's chance is 1/n to within 10⁻⁹
  (10⁻⁷ for the three-byte comet window).
- `birth_odds_are_the_written_weights`: the palette, personality and trait odds worked out from those
  exact chances equal the written weights to within 10⁻⁸, and 40,000 pseudo-random seeds land on them
  (Ink 4.4–5.6%, a trait 19–21%).
- `children_inherit_the_way_the_rules_say` now reads the comet from its new bytes.

## 1. Build check (reproducible, from a clean clone)

```bash
rm -rf /tmp/kibble-fairroll && git clone https://github.com/isaacessuman/kibble /tmp/kibble-fairroll && cd /tmp/kibble-fairroll && git checkout 80de149 && cd contracts/pets && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-fairroll/target/near/kibble_pets/kibble_pets.wasm
```

Expected: `f471831afa6417e6f7998ca45642ce14030e9cf0b2feba46352459778640f7c3` (782,273 bytes, bs58 `HTCsQAzuv4F8Nv9ha6Z9cxGo9uKfTe1sZpdi9Q1LG6N6`), built with
`sourcescan/cargo-near:0.22.0-rust-1.99.1`. The same file is at
`/Users/isaacessuman/kibble_pets_fairroll.wasm`.

## 2. Deploy (Isaac, from the keychain)

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-fairroll/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

## 3. Check it

The code hash on chain is the build's:

```bash
curl -s https://rpc.mainnet.fastnear.com -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"query","params":{"request_type":"view_account","finality":"final","account_id":"pets.kibble.near"}}' | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['code_hash'])"
```

Expected: `HTCsQAzuv4F8Nv9ha6Z9cxGo9uKfTe1sZpdi9Q1LG6N6`.

State is untouched (the config and a pet read as before):

```bash
near contract call-function as-read-only pets.kibble.near get_config json-args {} network-config mainnet now
```

```bash
near contract call-function as-read-only pets.kibble.near get_pet json-args '{"pet_id":"1"}' network-config mainnet now
```

## 4. After the deploy (Claude, on your word)

- Set `PETS_FAIR_ROLL=1` on Netlify and rebuild, so How it works shows the written odds instead of the
  v18.1 ones (`apps/web/lib/guide-facts.ts` `birthOdds`).
- Merge `pets-fair-roll` into main and record the release in `docs/releases.json` and `pnpm verify`.

Rolling back is a redeploy of v18.1 (code hash `6Cbe6SoEH5RHbV9FYBwzFyCR9NK1dNW7NgTdqedXEFi1`, built
at `76b60fc`): nothing stored depends on the new roll.
