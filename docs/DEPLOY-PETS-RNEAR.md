# Deploy: pet savings through rNEAR (RHEA Finance), 7 Nov 2026

> **Status, 8 Nov 2026:** steps 1 to 3 are done; step 4 waits until the last jar is back, planned about 9 Nov.

Code commit `78ea4e2`. Reproducible build (`cargo near build reproducible-wasm`):

| Contract | Wasm | Size | Code hash (bs58) |
| --- | --- | --- | --- |
| `pets.kibble.near` | `target/near/kibble_pets/kibble_pets.wasm` | 820,169 bytes | `Cb4s2azijqFc4H3PVbegiQjfTErWdJyMj58WKYLtQaNp` |

sha256 hex `ac2aabcc…2276fd`. No migration, no new key; 156 bytes more code. 330 tests pass.

## What changes

- `set_savings_pool` also accepts `lst.rhealab.near`, that one account (`savings::RNEAR_POOL`): rNEAR, RHEA's
  liquid staking on NEAR, which answers the same staking-pool calls the jar uses and stakes across 124 validators.
- `on_saved` counts only whether the stake went through. rNEAR's `deposit_and_stake` returns the rNEAR it minted;
  the old callback, typed `Result<(), _>`, would have panicked decoding it, leaving the NEAR staked, the jar
  uncredited and the jar busy. A validator pool's empty answer works as before.
- rNEAR's unstake waits four epochs, sometimes one or more extra; a withdraw tried too early fails and the hourly
  tick tries again, as it already does.

## Order

The pool can change only while nothing is staked. Biscuit (#1, owned by `kibble.near`) holds the only jar, 0.1 NEAR
at `astro-stakers.poolv1.near`.

1. **Now, with the contract as it is:** take Biscuit's 0.1 NEAR back to its bowl. The hourly clock runs the cycle;
   the pool releases it in about two days.

```bash
near contract call-function as-transaction pets.kibble.near unsave json-args '{"pet_id":"1","amount":"100000000000000000000000"}' prepaid-gas '100.0 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

2. **Deploy the contract** (any time; it works with today's pool):

```bash
near contract deploy pets.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_pets/kibble_pets.wasm" without-init-call network-config mainnet sign-with-keychain send
```

3. **Once `savings_book` shows `principal_total` 0, `queued` 0 and no cycle** (about two days after step 1), give
   the pets contract its rNEAR storage, so the first save isn't charged 0.00125 NEAR out of its stake:

```bash
near contract call-function as-transaction lst.rhealab.near storage_deposit json-args '{"account_id":"pets.kibble.near","registration_only":true}' prepaid-gas '30.0 Tgas' attached-deposit '0.00125 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

4. Then move the jar to rNEAR:

```bash
near contract call-function as-transaction pets.kibble.near set_savings_pool json-args '{"pool":"lst.rhealab.near"}' prepaid-gas '30.0 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## Check after

- The account shows code hash `Cb4s2azijqFc4H3PVbegiQjfTErWdJyMj58WKYLtQaNp`.
- `savings_book` shows `"pool":"lst.rhealab.near"`; the pet page's jar says it stakes through rNEAR.
- Record the release in `docs/releases.json` and `apps/web/lib/releases.json`, then run `pnpm verify`.
