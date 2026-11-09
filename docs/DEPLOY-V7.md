# Pets v7: breeding (deployed 22 Oct 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

The record of what was run for the v7 contract and the recipe for the next version. The chain side needs the admin key, which lives only in Isaac's keychain, so the deploy command is his, run with the app's auto mode off. Each step is safe to run twice.

Built 22 Oct 2026 from `docs/BREEDING.md`: stud listings, a payable `breed` that rolls the child from both parents, parents and children on chain, a seven-day rest for both parents, and the birth-only comet trait. The app side (`/breed`, the Family card, the diary lines from `/api/pet/<id>/born`) is deployed by the push to `main`.

## 1. Deploy the v7 contract with its migration

The wasm is built from `contracts/pets`:

```bash
cd "/Users/isaacessuman/Near Hackathon Project/contracts/pets" && cargo near build non-reproducible-wasm
```

`migrate_v7` keeps every pet and every v6 map as it is and adds four empty maps: `studs` (pet id → fee), `parents` (child → (stud, proposer's pet)), `children` (pet → its children) and `last_bred` (pet → nanoseconds of its last birth). Existing pets read `parents: null`, `children: 0`, `stud_fee: null`, `last_bred_at: 0`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm with-init-call migrate_v7 json-args '{}' prepaid-gas '50 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

Status on 22 Oct: done. The deployed code hash equals the sha256 of a fresh build of the committed source:

```
7a9a69a6857150aa2cb1c08767c312e12bf1ac2da940ced786cd9a0632c51c29
```

Check: the new views answer, and `get_pet` carries the breeding fields.

```bash
near contract call-function as-read-only pets.kibble.near studs json-args '{"from_index":0,"limit":10}' network-config mainnet now
```

```bash
near contract call-function as-read-only pets.kibble.near family_of json-args '{"pet_id":"1"}' network-config mainnet now
```

On 22 Oct Biscuit (pet 1) was listed at 0.05 NEAR and had one child, pet 12.

## 2. Nothing else to run

- No new brain key: breeding is signed by the owners, not by the brain. `set_stud_fee` and `breed` check the caller against the NFT's owner.
- No prompt change: the child's first summary is written off chain by the app from both parents' memories.
- Guests: new guest accounts get `set_stud_fee` in their pets key, so a guest can lend a pet. Proposing (paying the stud fee plus the mint fee and the first bowl) needs a wallet; existing guests link one first. Guests made before 22 Oct cannot list until they link a wallet either.
- Config: the stud share (95%), the rest (2 days) and the minimum level (2) are constants in `contracts/pets/src/lib.rs` (`BREED_FEE_BPS`, `BREED_COOLDOWN`, `BREED_MIN_LEVEL`), not config fields, so there is no admin form to fill.

## After the deploy

- Open `/breed` as the owner of a level 2 pet: "List mine" with a fee, then from another wallet pick it, choose a pet and a name, sign once. The child's page shows the Family card and a diary that opens with "You were born to X and Y"; both parents' diaries get a line.
- The quality sweep includes `/breed`: `pnpm exec playwright test tests/quality.spec.ts`.
