# Deploy: third scan contract fixes (5 Nov 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Commit `2ca6739`. Reproducible builds (`cargo near build reproducible-wasm`) of that commit:

| Contract | Wasm | Code hash (bs58) |
| --- | --- | --- |
| `pets.kibble.near` | `target/near/kibble_pets/kibble_pets.wasm` (818,982 bytes) | `1TJzkgBNNyGhqCfkoNx7NpXDLdK4KRoWzgBmjeiQv4Z` |
| `odds.kibble.near` | `target/near/kibble_odds/kibble_odds.wasm` (699,158 bytes) | `13Nc2hp3G8wCXRYHFQjiaujZr5KVdV9tRvSiyGG1sLoV` |

Neither changes the stored state, so both deploy with no init or migration call.

## What changes

**pets** (327 tests)
- `testnet_tools: true` is refused at `new`, when a config change is announced (`set_config`) and when it is
  applied (`apply_config`), unless the contract's account ends in `.testnet`. `fast_forward`, Base Sepolia in
  `pocket_sign` and the any-pool waiver in `set_savings_pool` also check the account, so the demo tools stay
  off on mainnet even if the flag were true in state.
- `nft_transfer_call` gives the hand-back (`nft_resolve_transfer`) 30 Tgas instead of the standard's 5, so a
  pet sent to a contract that refuses it always comes back. A caller now attaches at least 60 Tgas. Nothing in
  Kibble calls it (sales use `nft_transfer`).

**odds** (183 tests)
- Every new market pays for its own storage at creation: the bytes it adds, from the treasury first and then
  the free pool, with the 40% and 90% caps checked again on what is left (event `market_storage`). This stops
  the drift that made `pnpm verify`'s solvency check fail; it does not refill the gap already there
  (about 0.042 NEAR on 5 Nov), which still needs a top-up.
- `assert_solvent_after` (treasury and pool withdrawals) now counts unclaimed referral rewards, like
  `solvency` and `headroom` (one `owed_total()`).
- A duel market settled from the arena's record is marked checked: the admin can confirm it or, on a trader's
  bonded dispute, void it, never name another winner. An unruled dispute lets the arena's result stand.
- `repin_signers` refuses a market that has been traded or has closed. Trade-off: if an enclave restarts
  with a new key while a traded market is open, that market can no longer move to the new key and voids
  (everyone refunded).

The app side is already live (`apps/web/lib/odds.ts`): the pool room leaves 0.012 NEAR for a market's storage.

## Deploy (on Isaac's go)

From the repo root, after checking out `2ca6739` or later with the wasm above:

```bash
near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

## Check after

- `near contract view-account-summary` (or NearBlocks) shows the two code hashes above.
- pets: `get_config` still has `testnet_tools: false`; the next hourly thoughts charge as before.
- odds: the next riddle or featured market logs a `market_storage` event; `solvency` view: what is held minus
  what is owed stops shrinking as markets open.
- Then record both in `docs/releases.json` and `apps/web/lib/releases.json` and run `pnpm verify --readme`.
