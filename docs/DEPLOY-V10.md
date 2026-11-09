# Pets v10: the audit fixes (deployed 23 Oct 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

The chain side needs the admin key, which lives only in Isaac's keychain, so the deploy command is his, run with the app's auto mode off. Each step is safe to run twice. No state migration: v10 changes code only, every map and field stays as v9 left it, so the deploy carries no init call.

## What changes

From the third audit pass of 22 Oct (`docs/AUDIT-2026-10-22.md`, "Third pass"):

- `breed` takes an `expected_fee` and refuses when the stud's fee no longer matches it, so a stud's owner cannot raise the fee between the breeder's quote and the birth. The app sends the fee it showed.
- `award` and `retire` check the account's real free balance (after the storage stake and the pets' money), not only the treasury ledger, so a prize or a refund can never be promised from money the account does not hold. `withdraw_treasury` shares the same helper.
- `ft_on_transfer` (Intents feeds) has the same 0.001 NEAR minimum as a wallet feed, so a 1-yocto wNEAR transfer cannot wake a pet or keep it out of the shelter.
- `charge_inference` caps `memory_root` at 64 bytes, as it already did `prompt_root`.
- `retire` removes the pet's `parents`, `children` and `last_bred` records and prunes it from each parent's children list, so `family_of` never names a pet that is gone.
- `mint` refuses the pets contract and the arena as owners, as `link_owner` already did.
- Both parents rest two days after a birth instead of seven, so a second litter fits inside the judging window.
- `pocket_sign` takes exactly 1 yoctoNEAR (the signer's fee) instead of any amount, so no excess can land on the contract outside the ledger.

Five new tests cover them: 76 pass, clippy clean.

## 1. Build

```bash
cd "/Users/isaacessuman/Near Hackathon Project/contracts/pets" && cargo near build non-reproducible-wasm
```

## 2. Deploy (Isaac, auto mode off)

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

## 3. Check

The views answer as before, and a breed with a stale fee is refused:

```bash
near contract call-function as-read-only pets.kibble.near studs json-args '{"from_index":0,"limit":10}' network-config mainnet now
```

Then open `/breed` on the live site: the proposal sends `expected_fee` with the fee it shows.

## Status

Deployed 23 Oct 2026 by Isaac's keychain key, without an init call (transaction `9QVpM3aJ4jCJy4yQEwY8bdUv5Ba6YBiFvnxCsXZzRgr3`). The code hash on `pets.kibble.near` equals the base58 sha256 of the committed build:

```
HvfvC1zeVjc5sbRoVpXJwhcS8TrFJo8AW9KMMGHMPjNN
```

Checked after the deploy: `get_pet`, `studs`, `family_of`, `treasury_balance`, `owed` and `get_config` answer as before; pets, bowls and the breeding records are unchanged.
