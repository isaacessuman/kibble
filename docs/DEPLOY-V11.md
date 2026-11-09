# Pets v11: pocket epochs and the savings jar (deployed 24 Oct 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

The last open item of the 23 Oct audit (`docs/AUDIT-2026-10-22.md`, "Fourth pass"): a Chain Signatures signature an owner asked for through `pocket_sign` before a sale, a link or a shelter adoption could still be broadcast on Base after the pet changed hands. The chain side needs the admin key, which lives only in Isaac's keychain, so the deploy command is his, run with the app's auto mode off. v11 changes storage, so the deploy carries an init call, `migrate_v11`, which runs once.

## The choice: count Base nonces, keep the address

A pocket is an ordinary Base account (an EOA) whose key the MPC derives from `pets.kibble.near` and `pet-<id>`. A signature over a Base transaction is valid for as long as that key controls the address; no contract on NEAR can take it back. So there are only two ways to make an earlier owner's signatures useless:

1. **A new derivation path per epoch** (`pet-<id>-e<n>`). Old signatures would be for a key the new owner never uses, but the pocket address would change at every sale, and whatever sat in the old address would stay where the old signatures can reach it. That breaks "the pocket moves with the token", and it does not protect the money that was there at the sale.
2. **Spend the nonce.** Base accepts one transaction per nonce per account. A signature for nonce *n* is dead the moment any transaction with nonce *n* lands. If the contract knows which nonces were ever signed, a new owner knows exactly what to burn, and a buyer can check it on Base before buying.

v11 does the second and keeps `pet-<id>`:

- `pocket_sign` no longer takes a bare 32-byte hash (a hash could have been anything: another chain, any nonce, a message). It takes the whole Base transaction (`PocketTx`: chain id, nonce, fees, gas, to, value, data), hashes it itself exactly as Base does (EIP-1559, `keccak256(0x02 || rlp([...]))`, empty access list) and sends that hash to `v1.signer`. Only chain 8453 (and 84532 when `testnet_tools` is on) is signed.
- Per pet it keeps `PocketState { epoch, next_nonce, inherited_below }`. `next_nonce` is one past the highest nonce ever signed. A signature may reach at most 64 past it, so nobody can park a signature at a nonce the pocket would never reach and make it look tainted forever.
- Every change of hands (`nft_transfer`, `nft_transfer_call`, a market buy through the arena's approval, `link_owner`, `adopt_abandoned`, `retire`) bumps `epoch` and sets `inherited_below = next_nonce`. Every signature an earlier owner holds is for a nonce below `inherited_below`.
- `pocket_sign` takes the `epoch` the request was built in and refuses it if the pet has changed hands since, even if the same account owns it again.
- The new owner may sign any nonce, including the inherited ones. Signing nonce *n* < `next_nonce` never moves the count back: it is how an owner bumps a fee, and how a new owner cancels what the seller holds (a zero-value self-transfer at each inherited nonce).
- A pet with a market approval (listed) cannot sign. The seller cannot add a signature between the buyer's check and the buy; to sign again they have to take the pet off the market, which ends the listing.

What this guarantees, and it can be checked by anyone: once the pocket's nonce on Base (`eth_getTransactionCount(pocket, "latest")`) reaches `inherited_below`, nothing an earlier owner asked for can ever be broadcast; once it reaches `next_nonce`, no unspent signature exists at all. What it does not do: a seller who watches the chain can still broadcast a signature they hold in the seconds after a sale, before the buyer's cancels land. So the passport's existing advice stays true for the moment of sale, but it now has an end: a buyer can see on Base before buying whether any signature is outstanding (`next_nonce` against the Base nonce), and after buying can close every inherited one in a few cancels.

Signatures asked for under v10 were bare hashes and cannot be counted. Every pocket starts v11 at epoch 0 with `next_nonce` 0; the first v11 spend (at the Base nonce, at most 64 ahead) catches the count up. Before deploying, it is worth checking that every v10 `pocket_sign` event was followed by its broadcast (every passport stamp has a Base tx), so no v10 signature is still unspent.

## The savings jar (added 24 Oct, same deploy)

A pet's owner can stake part of the bowl with a NEAR validator; the yield comes back into the bowl and pays for thoughts. About 5% a year at today's numbers (2.5% yearly issuance over ~593M NEAR staked, less the validator's 1%), so roughly 5.8 NEAR saved pays for a thought a day for good. Code: `contracts/pets/src/savings.rs` and the "savings jar" section of `src/lib.rs`.

- `save(pet_id, amount)` (owner, 1 yocto, 100 Tgas from the app): bowl to the pool's `deposit_and_stake`. At least 0.1 NEAR; the bowl keeps a little so the pet stays awake. If the pool refuses, the callback puts it back in the bowl.
- `unsave(pet_id, amount, to_wallet)` (owner, 1 yocto): savings join the next cycle and, when the pool releases them about two days later, land back in the bowl, or with `to_wallet: true` in the wallet of the owner who asked (paid to that account even if the pet changes hands meanwhile; a new owner's own cash-out waits until a previous owner's has arrived).
- `savings_tick()` (anyone; the app calls it hourly with the relayer key, 200 Tgas): with no cycle running it reads the pool's staked balance, counts everything above principal plus queued withdrawals as yield, splits it over matured principal (a deposit earns from the next count on, so a deposit made just before a count takes nothing it did not earn), and unstakes the yield with the queued withdrawals. Four epochs later the next tick withdraws and pays every pet's bowl. One cycle at a time, because a second `unstake` would restart the pool's timer for everything already unstaked. A busy flag blocks a new deposit or count while the pool is answering; `savings_unstick` (admin, after an hour) clears one whose callback never came back.
- Only the owner moves savings, and only to the pet's bowl or to their own wallet. They sell with the pet (`nft_transfer` keeps the jar; the new owner controls it), and `retire` refuses a pet whose jar is not empty.
- Accounting: staked NEAR leaves the account balance at the same moment it leaves the bowl, and comes back as liquid NEAR in the callback that credits the bowls, so `owed`, `free_balance` and `withdraw_treasury` need no change. The pool's share rounding (a few yocto) is never asked for: a cycle unstakes at most what the pool reports.
- Pool: `astro-stakers.poolv1.near` (largest validator, 1% fee, full uptime when chosen). `set_savings_pool` (admin) works only while nothing is staked or on its way back.
- Views: `savings_of(pet_id)`, `savings_book()`; `get_pet` and every pet view gain `savings` and `savings_earned`.
- Tests: 15 new (99 in all): deposit and refused deposit, owner-only and limits, the busy flag, yield to matured principal only, proportional split, withdrawals riding the next cycle (and ones asked during a cycle waiting for the one after), a failed unstake retried and a failed withdraw kept, the pool's rounding, a sleeping pet woken by a payout, retire refused and savings following a sale, the pool switch, the share math at large amounts, a cash-out to the owner's wallet next to a bowl withdrawal, and a previous owner's cash-out paid to them while the new owner waits.
- Storage: the wasm grew 41 KB, so `pets.kibble.near` needs about 0.41 NEAR more for storage. Before the 24 Oct top-up it was already about 0.02 NEAR short of covering the pets' own money; Isaac sent 1.3 NEAR, leaving about 0.87 NEAR spare after the deploy.

## What changes in the contract

- `pocket_sign(pet_id, epoch, tx: PocketTx)` replaces `pocket_sign(pet_id, payload)`. Still exactly 1 yoctoNEAR, still 300 Tgas from the app. The `pocket_sign` event is version 1.1.0 and adds `epoch`, `chain_id` and `nonce`; `payload` is still the signed hash in hex.
- New views: `pocket_of(pet_id) -> { path, epoch, next_nonce, inherited_below }` (it still answers for a retired pet) and `pocket_hash(tx) -> "0x…"`, the hash `pocket_sign` would sign, so the app can check its own serializer.
- New storage: `pockets: LookupMap<TokenId, PocketState>` under a new storage key, added by `migrate_v11`. `ContractV10` is the layout v8 to v10 used.
- Code: `contracts/pets/src/pocket.rs` (the transaction, RLP and the hash), `src/lib.rs` (`pocket_sign`, `pocket_of`, `pocket_hash`, `bump_pocket`, `is_listed`, `migrate_v11`).

Tests: 84 pass (76 before; the two old pocket tests rewritten for the new call; ten new). They cover the hash against two transactions serialized by viem (a USDC transfer and a plain ETH send), sign then sale (the seller's two signatures land below `inherited_below`, the seller can sign nothing more, the buyer cancels both inherited nonces without moving the count back), a request built before a change of hands refused even when the same owner has the pet back, each of market buy, `link_owner`, shelter adoption and `retire` bumping the epoch, a listed pet refusing to sign, other chains, a nonce too far ahead, a malformed `to`, and `migrate_v11` keeping every pet and starting pockets at zero. Clippy is clean on the new code.

## 0. Ship the app change first (see "App changes" below)

The v10 app calls `pocket_sign` with `payload`, which v11 refuses. No money is at risk in that gap, but every pocket spend would fail until the app is updated, so the app change should be live before the deploy. It can be written to work against both versions (it switches on whether `pocket_of` answers).

## 1. Build and compare the hash

```bash
cd "/Users/isaacessuman/Near Hackathon Project/contracts/pets" && cargo near build non-reproducible-wasm
```

```bash
shasum -a 256 "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_pets/kibble_pets.wasm"
```

The build of main with the savings jar (24 Oct, same toolchain) printed:

```
size        556815 bytes
sha256 hex  040a7702289d12f92d3792d8db826bbdfce636e29af58600c551b999a7ce5203
sha256 bs58 GmtPSXszyt7qTNTQGyxsD6D42d3gFHsk4VzLrpGGvUA
```

A non-reproducible build can differ across toolchains. If your hash differs, the source is what counts: check `git log -1 -- contracts/pets` is this commit, and record the hash you actually deploy under "Status".

## 2. Deploy with the migration (Isaac, auto mode off)

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm with-init-call migrate_v11 json-args '{}' prepaid-gas '50 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

Run it once. `migrate_v11` reads the v10 layout; a second run cannot read v11 state as v10 and fails without changing anything. If you need to redeploy the same code later, use `without-init-call`.

## 3. Check

The views answer as before, and the new one answers for an existing pet:

```bash
near contract call-function as-read-only pets.kibble.near pocket_of json-args '{"pet_id":"1"}' network-config mainnet now
```

Expect `{"path":"pet-1","epoch":0,"next_nonce":0,"inherited_below":0}`. Then:

```bash
near contract call-function as-read-only pets.kibble.near pocket_hash json-args '{"tx":{"chain_id":8453,"nonce":3,"max_priority_fee_per_gas":"1000000","max_fee_per_gas":"12000000","gas_limit":"96000","to":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","value":"0","data":"0xa9059cbb000000000000000000000000111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000186a0"}}' network-config mainnet now
```

Expect `"0xb0f48506071c806fa8eaadb202e379347fd305bd64ebc7761ac12a2647542fa9"` (viem's hash of the same transaction). And the savings jar:

```bash
near contract call-function as-read-only pets.kibble.near savings_book json-args '{}' network-config mainnet now
```

Expect `"pool":"astro-stakers.poolv1.near"`, zeros and `"cycle":null`. The jar then appears on every pet page; save 0.1 NEAR from a pet's bowl in the owner wallet to try it, and the hourly check starts the first cycle. Also check `get_pet`, `pets_page`, `treasury_balance`, `owed` and `get_config` answer as before, and spend a few cents of USDC from a pocket on the live site.

## App changes (all live on main already)

- `lib/pocket.ts` `prepareUsdcTransfer`: also return the transaction in the contract's shape: `{ chain_id, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit, to, value, data }`, with the fees, gas and value as decimal strings. Read `pocket_of` for the `epoch` (and optionally check `pocket_hash(tx)` equals viem's hash once, as a guard against serializer drift). `broadcast` is unchanged: it serializes the same fields with the returned r, s, v.
- `app/pet/[id]/pocket.tsx`: call `pocket_sign` with `{ pet_id, epoch, tx }` instead of `{ pet_id, payload }`. A refusal reading "changed hands since this request was built" means prepare again; "Take the pet off the market" means the pet is listed.
- `app/api/pet/[id]/pocket/route.ts`: return `epoch` and the contract-shaped `tx` from `prepare`. The pending record and `broadcast` step stay as they are.
- Pocket card and passport: show the pocket's state from `pocket_of` and the Base nonce. If the Base nonce is below `inherited_below`, say that an earlier owner may still hold signatures and offer "Close old signatures": one zero-value self-transfer per nonce from the Base nonce up to `inherited_below - 1`, each through `pocket_sign`. If it is below `next_nonce` only, the outstanding signatures are this owner's own.
- Market: on a listed pet, show "pocket clear" when the Base nonce has reached `next_nonce`, and otherwise how many signatures are outstanding, so a buyer knows before buying. Listing now freezes the pocket; say so next to "List".
- Passport copy: the line "buyers should treat pocket contents as the seller's until swept" can become "…until the pocket's nonce on Base reaches the one the contract shows".
- A switch on whether `pocket_of` answers lets the app ship before the contract, so there is no window where spends fail. (Done: commit 9062860.)
- Savings jar: `app/pet/[id]/savings-jar.tsx`, `/api/pet/[id]/savings`, `lib/savings.ts` (reads, rate history, the hourly `savings_tick` with the relayer key), the leaf on my pets, the market, the leaderboard and the pet page. It stays hidden until `savings_of` answers, so it ships before the contract.
- Not done yet: the pocket card's `pocket_of` state, "Close old signatures" and the market's "pocket clear".

## Status

Deployed 24 Oct 2026 (UTC) by Isaac's keychain key, with `migrate_v11`, in transaction `7T977ck754BodTXjjQB3Tfz8GLb5N5x84duXrtuciPuh` (4.3 Tgas burned). The code hash on `pets.kibble.near` equals the base58 sha256 of the committed build:

```
GmtPSXszyt7qTNTQGyxsD6D42d3gFHsk4VzLrpGGvUA
```

Checked right after: `pocket_of` answers `{"path":"pet-1","epoch":0,"next_nonce":0,"inherited_below":0}`; `pocket_hash` of the sample transaction is viem's `0xb0f4…2fa9`; `savings_book` shows `astro-stakers.poolv1.near` with zeros and no cycle; `get_pet`, `nft_total_supply` (12), `owed` (3.1779 NEAR) and `treasury_balance` (0.7196 NEAR) read as before the deploy. The live site switched by itself: pocket spends use the v11 call, the savings jar shows on every pet page, and the hourly check reports "empty" until the first save. Storage is now 579,629 bytes; the account holds 8.949 NEAR, which covers storage and every pet's own money with about 0.7 NEAR to spare (the treasury ledger, 0.72 NEAR, is a little ahead of that, so treasury withdrawals stay bounded by `free_balance` as designed). The audit item "pocket epoch on ownership change" is fixed.
