# kibble-market adversarial review (30 Oct 2026)

AI-assisted review, checked by Isaac.

Scope: `src/lib.rs`, read against `contracts/pets/src/lib.rs` and near-sdk / near-contract-standards 5.29.1.
`cargo test -p kibble-market`: 24/24 pass. `src/attack_tests.rs` adds 5 tests. At review time they ran only
on a scratch copy; `mod attack_tests` was added with the fixes below.

Summary: I found no direct theft path. Escrow arithmetic is consistent on every path I traced, and the
attack test proves it on the worst path. The real risks are **stranding** (a callback that panics leaves
money and a `busy` flag stuck forever, and nothing can recover them) and **storage/gas DoS**. The cheap
storage attack can cause that stranding on purpose. Fix H1 and H2 before mainnet.

---

## H1 (High): users don't pay for storage, ids are unbounded, so a griefer can burn escrowed NEAR as storage stake and make payouts fail

- `make_offer(pet_id, ..)` stores any string as `Target::Pet`. `make_stat_offer` does the same with
  `Criteria.species`. Only the 16 KB receipt log limit bounds them, because `emit("offer")` logs the
  whole offer. Listings, re-inserted offers, `busy` and `owed` are also paid from the contract balance.
- NEAR checks storage stake against the **whole** account balance, and that balance includes escrow.
  So bytes stored here are backed by buyers' locked NEAR.
- **Exploit:** Mallory makes offers from sybil accounts (20 each), each with 0.1 NEAR and a ~14 KB
  `pet_id`. Test `a_huge_pet_id_offer_costs_the_contract_more_storage_than_the_buyer_locks`: each offer
  takes ~0.14 NEAR of stake against 0.1 NEAR locked. She has no fee to pay and gets every yocto back.
  ~500 such offers use up ~20 NEAR of escrow-backed balance. After that, any receipt that sends NEAR out
  or grows state fails with `LackBalanceForState`:
  - `on_settled` fails **after the pet has moved**. The seller is never paid, the price stays in
    `escrow`, and the pet stays in `busy` forever.
  - `on_paid`/`on_buy_checked` fail on their re-inserts.
  - Honest `withdraw_offer` calls fail until Mallory chooses to withdraw. She can keep their money as hostage.
- **Fix:**
  1. Bound lengths: `pet_id.len() <= 32` (pets uses decimal ids), `species.len() <= 16`. Better: make
     `species` an enum that mirrors pets' `Species`.
  2. Charge storage. Measure `env::storage_usage()` before and after the insert, require the attached
     deposit to cover `delta * storage_byte_cost` on top of `amount`, store it in the offer, and refund
     it on close.
  3. Add an invariant guard at the end of every state-growing entry point:
     `require!(balance >= escrow + fees + storage_cost + RESERVE)`.
  4. Keep a funded reserve, and make `withdraw_fees` leave `RESERVE` behind.

## H2 (High): a panicking callback strands money and there's no recovery path

The design depends on callbacks never panicking. Several panics are still reachable, and the contract
has no timeout, retry or admin rescue for a sale stuck in flight:

1. **Schema coupling to pets.** In 5.29.1, `#[callback_result] Result<Option<PetFacts>, _>` *panics*
   when the bytes don't deserialize (attr_sig_info.rs, "Failed to deserialize callback using JSON").
   It does not return `Err`. Today the shapes match: `species`/`rare_trait` are lowercase enums and
   unknown fields are ignored. But if a pets upgrade renames `balance`, changes `level` to
   `u64`/`Option`, or wraps the result, then every `on_buy_checked` panics. The buyer's NEAR is stuck in
   escrow, the listing is gone and the pet is `busy` forever. Every `on_accept_checked` would also take
   its offer off the board permanently.
2. `on_settled`/`on_paid` use `Result<(), _>`. That only works while `nft_transfer` returns empty bytes,
   because the macro special-cases empty data. If a future pets `nft_transfer` returns any value,
   `on_settled` panics after the pet has moved.
3. `LackBalanceForState` (H1) and gas exhaustion (see M3) also make callbacks fail.
4. `self.escrow -= x` panics on underflow because release has `overflow-checks = true`. I found no
   underflow, but any future bug becomes a stranding.
- **Fix:**
  - Read results by hand: `env::promise_result_checked(0, 16_384)` followed by a fallible
    `serde_json::from_slice`. Treat any parse error as a refusal (refund, or put the offer back).
    Use `PromiseResult` success/failure only for `nft_transfer`/`transfer`, never deserialize them.
  - Record every in-flight sale: `pending: LookupMap<u64, Pending{pet, seller, buyer, price, offer, started_at}>`,
    keyed in `busy`. Add a permissionless `recover(pending_id)`, callable after ~1 hour, that views
    `nft_token(pet)`. If the buyer owns the pet, settle (pay seller, keep fee). If not, refund the buyer
    or restore the offer. Then remove the record.

## M1 (Medium): the offer board can be DoS'd for free (O(n) `open_offer`, global `MAX_OFFERS`, unbounded views)

- `open_offer` reads **every** offer to count the caller's (`self.offers.values().filter(..)`). Test
  `open_offer_gas_grows_with_the_whole_board`: ~76 GGas per existing offer in the mocked VM (15 TGas at
  100 offers, 30 at 300), so ~390 TGas at 5000. On chain, each entry is 2 storage reads at ≥56 GGas base
  plus trie nodes, so new offers likely start failing around 2000 offers, well before `MAX_OFFERS`.
- `offers()`/`stat_offers()` load and sort the whole board, so RPC views break even earlier and the
  front end goes blank.
- `max_offers_per_buyer` doesn't help against sybils. `make_offer` has no fee and is fully refundable.
  With 5000 × 0.1 NEAR = 500 NEAR of capital (or ~200 NEAR to hit the gas wall) and 250 accounts,
  Mallory locks the board for everyone and takes it all back whenever she likes.
- **Fix:**
  - Keep `offers_by_buyer: LookupMap<AccountId, u32>` (inc/dec in open/close/accept/restore) and
    `offers_by_pet: LookupMap<PetId, Vec<u64>>` with a small per-pet cap.
  - Paginate views by id range instead of sorting everything. Keep stat offers in a separate, capped,
    sorted structure.
  - Add a small non-refundable fee or a storage deposit (H1) to `make_offer`.
  - Drop the global cap, or make it large once nothing iterates the board.

## M2 (Medium): config changes reach in-flight sales; admin calls take no 1 yocto

- `on_settled` computes `split(&self.config, ..)` at settlement. The owner can call `set_config` between
  `buy` and `on_settled` and raise fees to the caps (10% premium / 3% floor / 5% bowl) on a sale the
  buyer and seller priced under the old split. **Fix:** snapshot `(premium_fee_bps, min_fee_bps,
  bowl_bps)` into the pending record (H2) at `buy`/`start_accept`.
- `withdraw_fees` and `set_config` don't `assert_one_yocto()`, so a leaked function-call key for
  `kibble.near` could call them. **Fix:** add `assert_one_yocto()`.
- `set_config` leaves several fields unbounded:
  - `max_offers_per_buyer = 0` stops all offers.
  - `stat_offer_fee` and `min_price` have no upper bound.
  - `max_offers_per_buyer` can be huge.
  **Fix:** bound each, e.g. 1..=100, ≤ 1 NEAR, ≤ 1000 NEAR.

## M3 (Medium, needs measuring): gas budgets look adequate but are untested, and a shortfall strands money

- Static budgets:
  - `buy` reserves 10 + 110 TGas.
  - `on_buy_checked`/`on_accept_checked` (110) reserve 20 + 70, which leaves ~20 for their own work,
    including parsing a ~2–4 KB PetView.
  - `on_settled` (70) reserves 20 + 20 + 10, which leaves ~20.
  - `on_fed` (20) reserves 10.
- near-sdk's default unused-gas weight shares leftover gas with these calls, so a 300 TGas tx has a lot
  of headroom. A tx with too little gas fails at `buy` (promise creation panics), which is safe.
- The danger is a callback's own work exceeding its margin. If `on_settled` runs out of gas after the
  transfer, that's a strand (H2).
- `nft_on_approve` gets `prepaid − 10 TGas` *static* from the standard. Two consequences:
  - pets' own `nft_approve` must burn < 10 TGas, or every approve-with-msg fails outright.
  - A wallet's default 30 TGas makes `nft_on_approve` panic (it needs ≥ ~125). The approval then
    remains as a zombie (L1).
- A failing `get_pet` (10) or `nft_transfer` (20) **is** safe: it ends in a refusal and a refund, or the
  offer goes back. But a budget that is too tight turns every sale into a refund.
- **Fix:** add a near-workspaces sandbox test that runs buy/accept against the real pets wasm and asserts
  `gas_burnt` per receipt with a 2× margin. Have the front end send 300 TGas.

## L1 (Low): stale listings and zombie approvals after the seller re-approves

- `nft_on_approve{"price"}` doesn't check `busy` (test `a_listing_can_be_made_while_the_pet_is_busy`).
  If the in-flight buy is then refused, `on_buy_checked` re-inserts the *old* listing over the new one.
  Test `a_refused_buy_overwrites_a_newer_listing_with_the_stale_one` shows approval 7 at 2 NEAR
  replacing approval 8 at 5 NEAR.
- An accept (new approval id) that is refused leaves any existing listing pointing at a dead approval id.
- A buyer of such a listing loses only gas and time: `buy` locks the NEAR, the transfer fails and they
  get a refund.
- Any panic in `nft_on_approve` leaves the approval live on pets, because NEP-178 doesn't roll back.
  This covers below min price, market full, no such offer, expired, busy and low gas. The pet then
  counts as "listed" and can't stake/shop/unsave until the owner calls `nft_revoke`.
- **Fix:**
  - In the refusal path, re-insert only if `listings.get(pet)` is None or has the same `approval_id`.
  - In `nft_on_approve`, refuse price listings while `busy`.
  - In `start_accept`, remove any listing of the pet.
  - In the front end, pre-check accept/list conditions with views, and show "revoke approval" when the
    pet has an approval but no listing.

## L2 (Low): Criteria foot-guns

- `rare_trait: Some(false)` is ignored silently, so it matches pets with traits.
- `{rare_trait: Some(false)}` and `{min_level: Some(0)}` pass the "name at least one stat" check but
  match every pet.
- An unknown species (`"dragon"`) is accepted and can never fill. The buyer pays the 0.01 fee for it.
- Casing is fine: pets serializes `species`/`rare_trait` lowercase, comparisons ignore case, and `"none"`
  is handled.
- **Fix:** make species an enum, reject `Some(false)` (or implement "must have no trait"), and require at
  least one restrictive bound.

## L3 (Low): `withdraw_fees` has no callback

If the transfer fails, `fees` was already reduced and the NEAR becomes untracked surplus. `owner` is a
fixed existing account, so this is near-impossible. You can add an `on_fees_sent` that restores
`fees` on failure.

---

## Checked and fine

- **Faked callbacks:** all six callbacks are `#[private]`. `nft_on_approve` requires
  `predecessor == self.pets`, and `pets` is set once at init with no setter.
- **Can `owner_id` from pets be trusted?** Yes. The standard's `nft_approve` requires
  `predecessor == owner` and passes that `owner_id` and the fresh `approval_id`. Every ownership change
  in pets clears approvals: `nft_transfer`, `nft_transfer_call`, `adopt_abandoned` and `link_owner`
  (`clear_approvals`), plus burn (`internal_burn` also resets approval ids, and token ids are never
  reused). So a transfer under the approval can only move the pet out of the wallet of the account
  that approved it. That is the `seller` who gets paid. `nft_resolve_transfer` restores approvals only
  to the same previous owner.
- **No accepting for a pet you don't own:** this follows from the point above. `Target::Pet` is
  checked against `token_id`, and `buyer != owner` is checked.
- **Double sale / double accept / buy-vs-accept race:** `buy` removes the listing and sets `busy`.
  `start_accept` removes the offer and sets `busy`. A concurrent second sale or accept panics.
- **Seller re-approves mid-flight:** the old approval id dies, the transfer fails and the buyer is
  refunded (or the offer restored). The seller can always abort a pending sale by re-approving,
  transferring, retiring, a duel lock or an Odds hold. Each ends in a refund, never a loss.
- **Stale approval ids:** `buy` requires the exact `approval_id` and exact deposit, so a re-list or
  price change makes the buy panic and refund in the same receipt.
- **Expiry:** checked at accept. An offer that expires while in flight still completes. That's fine
  because it was accepted in time. Restored expired offers are refunded through `expire_offer`.
- **Book value between the view and the transfer:** while an approval exists, pets blocks staking,
  shopping, pocket signing and unsave-to-wallet. What's left:
  - `charge_inference` (brain, daily cap).
  - `unsave` to the bowl and `save`. These lower `savings`/`balance` temporarily but stay in the pet.
  - Testnet `fast_forward(drain)` (admin/brain, testnet tools only).
  None of these move value to the seller. `savings` = `jar.principal`, so a cash-out already on its way
  to the seller isn't counted.
- **Escrow accounting:** I traced listing/offer × refusal/transfer-fail/success × feed ok/fail ×
  pay ok/fail × `withdraw_owed`. The counter is consistent, and test
  `escrow_balances_through_failed_feed_failed_pay_and_owed_withdrawal` ends at exactly 0. The counter
  deliberately *over*-counts outgoing transfers until `on_paid`, which is conservative for
  `withdraw_fees`. Each `nft_transfer` takes 1 yocto from the contract's own funds, untracked
  (negligible).
- **Fee maths:** `price ≤ ~1.2e33` yocto × bps ≤ 1e4 fits easily in u128. `fee ≤ price − bowl` and
  `bowl ≤ 5%`, so `fee + bowl + seller == price`.
- **`withdraw_fees`:** bounded by `fees`, and by `balance − amount ≥ escrow + storage`. Safe today. It
  doesn't reserve for future storage growth (H1).
- **`prune_listing`:** removes only the listing whose `approval_id` was checked, so a race with a
  re-list is safe.
- **If pets panics or is mid-upgrade:** a failed `get_pet`/`nft_transfer`/`feed` is handled safely
  (refusal, refund, or the bowl share goes to the seller). Only a *successful* call with a changed
  shape is dangerous (H2.1).
- **Book value:** it includes Stars/sponsor-locked food, which can't be cashed out for 30 days. That's
  disclosure only. Mention it in the UI.

---

## Fixed (31 Oct 2026, same day)

All findings were fixed before deploy. `cargo test -p kibble-market`: 41 pass, including `attack_tests.rs`, where each attack above is now a test that the fix holds.

- **H1:**
  - Pet ids must be 1–20 digits, and species one of the six.
  - Every offer carries a refundable 0.01 NEAR deposit that covers its storage (`an_offer_pays_for_its_own_storage`).
  - Every state-growing call ends with `assert_solvent`: balance ≥ escrow + storage.
  - `withdraw_fees` keeps escrow + storage behind.
- **H2:**
  - Callbacks take only the pet id and read results by hand (`promise_result_checked`, a fallible parse). An unreadable pet is a refusal, never a panic (`a_pet_the_market_cannot_read_stops_the_sale_instead_of_stranding_it`).
  - Every sale in flight has a `pending` record. After two hours anyone can `recover(pet)`: it reads `nft_token` and settles if the buyer owns the pet, or undoes the sale otherwise. If that view fails, the record stays for a later try.
  - Escrow arithmetic saturates.
- **M1:** `by_buyer` and `by_pet` indexes, at most 50 offers per pet, and a separate set for stat offers (capped at 500). Every view is paginated, and no call iterates the whole board (`offer_gas_stays_flat_as_the_board_grows`).
- **M2:**
  - Fee rates are fixed into the pending record when a sale starts (`fees_are_fixed_when_a_sale_starts`).
  - `withdraw_fees` and `set_config` require 1 yoctoNEAR.
  - Every config field is bounded.
- **M3:**
  - The gas budgets were raised: checked 115 TGas, settled 75 TGas.
  - The app attaches 300 TGas to buys and accepts, 100 to a plain listing.
  - A gas measurement against the real pets contract is still to do: the first mainnet sales will use tiny amounts, with gas checked per receipt.
- **L1:**
  - Listing is refused while a sale of that pet is settling.
  - A refused buy restores its listing only if no newer one exists.
  - Accepting an offer removes any listing of that pet.
- **L2:** `rare_trait: false` now means the pet must not have a rare trait. Criteria that every pet meets, and unknown species, are refused.
- **L3:** a failed `withdraw_fees` transfer restores the fee count.
