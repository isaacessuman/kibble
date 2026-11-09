# Transfer threat model: how a pet changes hands

A pet is an NEP-171 token in `pets.kibble.near` (`contracts/pets`). Everything the pet owns is keyed by its
token id, not by an account: the bowl (`Pet.balance`), locked duel stakes (`Pet.locked`), the savings jar
(`savings`), the Base pocket (derivation path `pet-<id>`, state in `pockets`), looks and wardrobe, the
memory root and snapshots. So the token is the only key. Moving it moves all of them, and nothing has to be
copied or re-assigned.

Every owner-only method reads `owner_of(pet_id)` on the call itself. Control passes the moment
`owner_by_id` changes: the old owner fails those checks in the very next block. Every change of hands
(`nft_transfer`, `nft_transfer_call`, a pet handed back in `nft_resolve_transfer`, `link_owner`,
`adopt_abandoned`, `retire`) also does three things:

1. `bump_pocket`: starts a new pocket epoch and marks every nonce signed so far as inherited.
2. It clears the NEP-178 approvals and the stud listing.
3. `touch`: the new owner's ownership counts as activity.

A pet with a locked stake or an open Odds market hold cannot change hands at all (`assert_transferable`).

Off chain, the web app holds no ownership of its own. Owner routes call `requireOwner`
(`apps/web/lib/auth.ts`), which asks the chain `is_owner` on every action. It never caches a "yes" and caches
a "no" for one minute. Telegram letters are re-checked against the chain on every send (`chatOwns`).

Below, "seller" means anyone who owns the pet before a transfer and wants to keep some of its value after it.
Test names are exact. Pets tests are in `contracts/pets/src/tests.rs`, arena tests in
`contracts/arena/src/tests.rs`, and web tests in `apps/web/lib/*.test.ts`.

## Attacks and what stops them

Sales run on `market.kibble.near` since 31 Oct. Its `buy` names the listing and `min_book`; tests `a_buy_against_an_older_listing_is_refused`, `a_buyer_is_refunded_when_the_seller_drained_the_pet_before_settlement`, `a_failed_transfer_refunds_a_buyer_or_restores_an_offer`. The rows naming the arena describe its older `buy`, still in the contract.

| Attack | What stops it | Where in code | Test |
|---|---|---|---|
| Take the bowl money out just before the sale | The bowl reaches a wallet only through `retire`, which burns the token so it cannot be bought, or bowl → jar → `unsave(to_wallet)`, about two days later and refused while the pet has any approval (locked food can't be saved). A listed pet cannot stake its bowl or shop from it. | `pets/lib.rs: lock_stake_for` (`is_listed`), `internal_dress`, `looks.rs: internal_buy_look`, `retire` | `a_listed_pet_cannot_stake_or_shop`, `transfer_moves_the_balance_and_memory_with_the_token` |
| Retire the listed pet after the buyer has paid | The burn happens first, so the arena's `nft_transfer` fails. `on_sold` then refunds the buyer, and anyone can drop the dead listing. | `arena/lib.rs: buy`, `on_sold`, `unlist` / `on_delist_checked` | `failed_transfer_refunds_the_buyer_and_keeps_no_fee`, `r4_a_listing_of_a_retired_pet_can_be_dropped_by_anyone` (arena) |
| Front-run the buyer: unlist, drain (cash out, stake, pocket spend), then relist at the same price | `buy` requires the `approval_id` the buyer saw. Any new `nft_approve` issues a new id, so a stale buy is refused. | `arena/lib.rs: buy` | `a_buy_for_a_listing_made_again_since_is_refused`, `a_buy_must_name_the_listing` (arena) |
| Keep an NFT approval so a marketplace can move the pet back later | `nft_transfer` goes through near-contract-standards `internal_transfer`, which removes all approvals. `link_owner` and `adopt_abandoned` call `clear_approvals`. The arena drops any listing the pets contract no longer backs. | `pets/lib.rs: nft_transfer`, `clear_approvals`, `link_owner`, `adopt_abandoned` | `linking_a_wallet_drops_market_approvals`, `adopting_from_the_shelter_drops_market_approvals`, `r3_anyone_can_drop_a_listing_the_pets_contract_no_longer_backs` (arena); `a_plain_transfer_drops_approvals_and_the_stud_listing` (pets) |
| Ask the pocket for a new signature after the sale, using a request built before it | `pocket_sign` checks the caller against `owner_of` and the `epoch` against the current one. Every change of hands bumps the epoch. | `pets/lib.rs: pocket_sign`, `bump_pocket` | `a_sale_turns_the_sellers_pocket_signatures_into_inherited_nonces`, `a_request_built_before_a_change_of_hands_is_refused_even_for_the_same_owner`, `every_change_of_hands_starts_a_new_pocket_epoch` |
| Pre-sign pocket spends, keep them, and broadcast on Base after the sale | Only partly stopped (see open risks). Signing is blocked while the pet is listed. Nonces cannot skip ahead, so no far-future signatures exist. On a sale every signed nonce falls below `inherited_below`. The buyer can sign replacements for those nonces, and the pet page's pocket card warns while Base's nonce is behind `next_nonce`. | `pets/lib.rs: pocket_sign`, `bump_pocket`, `pocket_of`; `apps/web/app/pet/[id]/pocket.tsx`; `apps/web/lib/pocket-words.ts` | `a_listed_pet_cannot_sign`, `the_pocket_cannot_park_a_signature_ahead`, `a_sale_turns_the_sellers_pocket_signatures_into_inherited_nonces`; web: "splits an earlier owner's from this owner's", "is clear once Base has caught up" |
| Leave an ERC-20 allowance from the pocket, then pull the tokens after the sale | The pocket signs only three things: a plain ETH send, a USDC `transfer`, or a USDC `approve(spender, 0)`. It never signs an allowance, `increaseAllowance`, Permit2, or calls to other contracts. | `pets/pocket.rs: PocketTx::check_shape` | `the_pocket_never_signs_an_approval`, `the_pocket_cancels_allowances_on_usdc_only` |
| Cash the savings jar out to the seller's wallet while the pet is listed | `unsave(to_wallet: true)` is refused while the pet has any approval. Moving savings back into the bowl is still allowed, because that money stays with the pet. | `pets/lib.rs: unsave` | `savings_cannot_be_cashed_out_from_under_a_listing` |
| Empty the jar after the sale | `unsave` and `save` are owner-only and read `owner_of` at call time. The jar is keyed by token, so it moves with the sale. | `pets/lib.rs: unsave`, `save` | `a_pet_with_savings_cannot_be_retired_and_savings_sell_with_it` |
| Start a savings cash-out to the seller's wallet, then sell | Allowed by design and visible. The amount leaves `principal` at `unsave`, and the pet's `savings` view and the market show `principal` only. The buyer cannot redirect it. The buyer also cannot cash out to their own wallet until it lands, so the two never mix. | `pets/lib.rs: unsave` (`cash_to`), `count_step` (plan snapshots `cash`), `pay_jar`, `decorate` | `a_previous_owners_cash_out_arrives_before_the_next_owner_can_cash_out`, `savings_can_go_to_the_owners_wallet` |
| Sell in the middle of a savings payout and collect the yield anyway | `pay_jar` pays yield (less fee) and returned savings into the pet's bowl, keyed by token. Whoever owns the pet when its page is paid gets them. Only the `cash` part, which was asked for before the plan, goes to the account named then. While jars are being weighed and planned, `save`, `unsave` and `retire` of a jar pet are frozen, so the count cannot be gamed. | `pets/lib.rs: count_step`, `pay_step`, `pay_jar`, `assert_jars_open` | `jar_changes_mid_cycle_are_refused_while_counting_and_wait_for_the_next_cycle_after` (sells `ids[3]` after the plan, before withdraw and pay); `random_savings_with_three_hundred_jars_stay_covered`, `random_savings_with_another_seed_stay_covered` (random sales at every stage, with conservation checked each step). See open risks for what these do not assert. |
| Retire the pet to cash out a jar that is mid-cycle | `retire` requires an empty jar (`principal == 0 && withdrawing == 0`), refuses while a save is in flight, and refuses while jars are being counted. | `pets/lib.rs: retire`, `assert_savings_idle`, `assert_jars_open` | `a_pet_with_savings_cannot_be_retired_and_savings_sell_with_it`, `jar_changes_mid_cycle_are_refused_while_counting_and_wait_for_the_next_cycle_after` |
| Open a duel with the pet's stake, then sell | A locked stake (`locked > 0`) blocks every transfer path. `lock_stake_for` checks the owner at lock time and refuses a listed pet. The stake only ever returns to the pet's bowl (`unlock`) or another pet's bowl or the treasury (`pay_from_locked`), never to an account. | `pets/lib.rs: assert_transferable`, `link_owner`, `lock_stake_for`, `unlock`, `pay_from_locked`; `arena/lib.rs: create_duel`, `on_target_checked` | `locked_pets_cannot_be_transferred`, `arena_locks_stakes_within_cap_and_credits_winnings`, `unlock_returns_a_stake_after_a_draw`, `a_listed_pet_cannot_stake_or_shop` |
| Claim a job bounty after the sale | `claim_job` checks `is_owner`, but the bounty goes to the pet (`credit` into the bowl), not to the caller. Duel winnings also go to the bowl. | `arena/lib.rs: accept`, `claim_job`, `on_claim_checked`; `pets/lib.rs: credit` | `job_lifecycle_post_apply_assign_deliver_accept` (arena); `a_bounty_paid_after_a_sale_goes_to_the_pet_not_the_seller` (arena) |
| `nft_transfer_call` to a receiver that signs from the pocket or lists at stud, then hands the pet back | `nft_transfer_call` bumps the epoch before the call. If the token comes back, `nft_resolve_transfer` bumps it again and drops the stud listing, so nothing the receiver started stays live. | `pets/lib.rs: nft_transfer_call`, `nft_resolve_transfer` | `a_pet_handed_back_after_transfer_call_starts_a_new_pocket_epoch`, `a_pet_kept_after_transfer_call_keeps_its_epoch` |
| Keep a stud listing so the seller earns breeding fees | Every change of hands removes the stud listing. Stud fees are paid into the stud's bowl in any case, never to an account. | `pets/lib.rs: nft_transfer`, `nft_transfer_call`, `nft_resolve_transfer`, `clear_approvals`, `breed` | `a_sale_drops_the_stud_listing` (via `link_owner`), `a_pet_handed_back_after_transfer_call_starts_a_new_pocket_epoch` |
| Take the pet back through the shelter right after selling it | A transfer counts as activity (`touch`), so a sold pet is never adoptable at once. A pet with savings or a used pocket never enters the shelter. | `pets/lib.rs: touch`, `adopt_abandoned`, `shelterable` | `a_sold_pet_is_not_abandoned_the_moment_it_changes_hands`, `a_pet_with_savings_never_goes_to_the_shelter`, `a_pet_whose_pocket_was_used_never_goes_to_the_shelter` |
| Sell a pet to dodge an open Kibble Odds market | A market hold blocks transfer, link, retire and adoption until it ends. Only the brain or admin can set a hold, and only the admin can release one. | `pets/lib.rs: assert_not_held`, `hold_for_market`, `set_hold` | `a_held_pet_cannot_change_hands`, `a_held_pet_cannot_be_retired`, `the_admin_releases_a_hold_and_the_pet_can_change_hands`, `an_owner_cannot_release_their_own_hold` |
| Keep a signed-in web session and keep acting as owner | Session tokens prove the account, not ownership. `requireOwner` asks `is_owner` on chain for every owner action and never caches a "yes". Every owner API route goes through it (`spendMessage` calls it for owner and account sessions). | `apps/web/lib/auth.ts: requireOwner`, `spendMessage` | `auth-account.test.ts`: "opens no pet the account doesn't own: ownership is read from the chain each time" |
| Keep receiving the pet's private Telegram letters | A subscription stores the account that proved ownership. Every letter send and every home view re-checks that account on chain with `chatOwns`. | `apps/web/lib/telegram.ts: chatOwns` and the send loop; `app/api/telegram/route.ts`; `app/api/tg/home/route.ts` | `telegram-letters.test.ts`: "a chat reads a pet's letters only while the account it proved still owns it" (flips the owner to a buyer) |
| Send the pet into a contract that cannot hand it on, so nobody can use it | Transfers and links to the pets contract or the arena are refused. | `pets/lib.rs: assert_transferable`, `link_owner` | `a_pet_cannot_be_sent_into_a_contract_that_cannot_hand_it_on`, `a_pet_cannot_be_linked_into_the_arena` |

## Open and accepted risks

These risks are either not prevented on chain or not covered by a test. Items 4, 5, 7 and 8 were closed on
1 Nov with the tests named; the rest stand.

1. **Pre-signed pocket spends are not prevented, only made visible.** A signature made before the sale is
   still a valid Base transaction after it. The contract can only (a) stop signing while the pet is listed,
   (b) refuse gaps, so signatures cover at most `next_nonce` consecutive nonces, and (c) let the buyer sign
   replacements for the same nonces. The seller can still race the buyer's replacement on Base. A private
   sale (plain `nft_transfer`, no listing) gets no market warning at all. Buyers should check that
   `pocket_of.next_nonce` equals the pocket's Base nonce before paying. The pet page's pocket card shows
   this; a buyer has to look before paying, on the market or in a private sale.
2. **A cash-out asked before a private sale still pays the seller.** This is correct, because that NEAR
   already left the jar's principal. But `unsave(to_wallet)` is blocked only while an approval exists. A
   seller can ask for a cash-out and then list, or sell privately. The amount is shown (`savings_of.cash_out`
   and `cash_to`, and "On its way to…" in `savings-jar.tsx`). `PetView.savings` and the market's jar figure
   show principal only, so the price a buyer sees does not include it.
3. **A listed pet's bowl can still shrink by thinking.** `charge_inference` does not check `is_listed`, so
   the seller can keep chatting while the pet is listed. This is capped by `daily_cap` (0.04 NEAR at level
   1, up to 1 NEAR a day), and the money goes to the treasury, not the seller. The buy does not bind the
   bowl balance the buyer saw. `save` is also allowed while listed, but that money stays with the pet.
4. **Closed 1 Nov: a sale while the payout is in the Paying stage.** `a_pet_sold_in_the_middle_of_a_payout_pays_its_buyer`
   sells two pets after page 1 of a 90-jar payout and before their own page. One had asked savings back to
   its bowl, the other to its owner's wallet before the plan. The yield and returned savings land in the
   bowls the buyer now owns, and the only NEAR to a wallet is the pre-plan cash-out, to the seller. The
   seller's `unsave` is refused after the sale, and the buyer's works.
5. **Closed 1 Nov: approval clearing on plain `nft_transfer`.** `a_plain_transfer_drops_approvals_and_the_stud_listing`
   approves the arena and lists at stud, transfers with plain `nft_transfer`, and checks that
   `nft_is_approved` is false, the stud listing is gone, and the seller can't move the pet back.
6. **Memory kept by the seller.** The memory root, snapshots, prompt root, looks and wardrobe are keyed by
   token and move with it, but only `memory_root` has a transfer test
   (`transfer_moves_the_balance_and_memory_with_the_token`). Anything the seller already read or downloaded
   while they owned the pet (diary, letters, chat history) cannot be taken back.
7. **Closed 1 Nov: owner sessions sold mid-session.** `lib/auth-account.test.ts` ("a sale in the middle of a
   session") flips the owner on chain while the seller's wallet-wide and per-pet sessions are still
   unexpired. Both are refused at once, and the buyer's new session opens the pet.
8. **Closed 1 Nov: jobs across a sale.** `a_bounty_paid_after_a_sale_goes_to_the_pet_not_the_seller` (arena)
   checks that an accepted job pays the pets contract's `credit` by token id and sends nothing to the
   seller's account. `a_payment_after_a_sale_lands_in_the_buyers_bowl` (pets) checks that the `credit`
   lands in the bowl the buyer now owns. Jobs still lock nothing, so a pet with an assigned job can be sold;
   the bounty simply follows the pet.
9. **Allowances made before the pocket rules.** An ERC-20 allowance granted from a pocket before
   `check_shape` existed would survive a sale. The buyer can cancel it with a USDC `approve(spender, 0)`, but
   the contract does not detect it.

## Test runs (30 Oct 2026, local only, nothing on chain)

- `contracts/pets`: `cargo test -- transfer sale pocket listed held hold_and_the_pet savings cash_out
  jar_changes_mid_cycle random_savings handed_back kept_after locked_pets linking_a_wallet adopting_from
  contract_that_cannot` gave 38 passed, 0 failed. A second run filtered on `savings_sell_with_it
  a_sale_drops_the_stud a_sold_pet transfer_moves arena_locks_stakes` gave 5 passed.
- `contracts/arena`: `cargo test -- listing buy sale failed_transfer` gave 11 passed.
- `apps/web`: `vitest run lib/auth-account.test.ts lib/telegram-letters.test.ts lib/pocket-words.test.ts`
  gave 12 passed.
- 1 Nov: `contracts/pets` `cargo test a_pet_sold_in_the_middle a_plain_transfer_drops a_payment_after_a_sale`,
  `contracts/arena` `cargo test a_bounty_paid_after_a_sale`, and `apps/web` `vitest run lib/auth-account.test.ts`
  all pass, along with the full suites.
