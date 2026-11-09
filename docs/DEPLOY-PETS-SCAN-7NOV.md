# Deploy: pets fixes from the 7 Nov forensic scan

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Code commit `0798caa`. Reproducible build (`cargo near build reproducible-wasm`):

| Contract | Wasm | Size | Code hash (bs58) |
| --- | --- | --- | --- |
| `pets.kibble.near` | `target/near/kibble_pets/kibble_pets.wasm` | 820,013 bytes | `9n2S5wHwXHDLzwT3ZXXLNVq1etTPwmtrMGeeefQvs5QW` |

sha256 hex `82664065…c2a063`. No migration, no new key; about 1 KB more code (the contract has about 1.07 NEAR spare).
328 tests pass.

## What changes

- `buy_look` takes the price the owner saw (`expected_price`, optional) and refuses a look whose catalogue price
  changed since. `set_look` reprices at once, so a leaked admin key could otherwise empty a bowl on the next
  "buy from bowl". The shop already sends it; the contract live today ignores the extra argument.
- `set_savings_pool` accepts only `*.poolv1.near` (it also took `*.pool.near`, whose parent holds full-access keys).
  The pool in use, `astro-stakers.poolv1.near`, is unaffected.

Not changed, on purpose: a thought signed by a key that isn't registered is still charged and flagged (only
Kibble's brain key can submit one, and refusing it would leave pets unbilled for a day after each enclave key
rotation); docs/TRUST.md now says so.

## Deploy (Isaac)

```bash
near contract deploy pets.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_pets/kibble_pets.wasm" without-init-call network-config mainnet sign-with-keychain send
```

Then record it in `docs/releases.json` and `apps/web/lib/releases.json` and run `pnpm verify`.
