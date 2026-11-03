# Contract fund-safety review, 3 November 2026

Scope: the four mainnet contracts as deployed (pets v18.1, arena 2 Nov follow-ups, odds upgrade 20, market v1),
read from `contracts/*/src`. Method: a structural scan of every callback, transfer and privileged method, then
deep reads of each contract, each finding re-verified against the cited lines. Nothing was edited; every fix
below needs a new release, built reproducibly and deployed by the owner.

**Headline.** No path lets anyone take another account's funds. The findings are locks (money stuck until an
admin acts) or leaks into untracked surplus (money the contract holds but no longer counts), almost all reachable
only when a callback itself fails to execute (a gas-out), plus trust-model notes. The two worth a release are
the first and the fourth.

## Findings

1. **Arena: a stake locked on pets whose arena callback never lands is stranded.** `on_stake_locked`
   (`arena/src/lib.rs` ~1175-1236) is the only place the arena learns the lock succeeded. If that callback fails,
   pets holds `locked += stake` while the duel sits in Locking or Accepting. `unstick_duel` drops a Locking duel
   without unlocking and, for Accepting, unlocks only the challenger. Recovery today: pets `admin_release` with the
   exact amount. Fix for a release: `unstick_duel` issues the matching `unlock` for every pet whose lock the arena
   requested, or records the pending lock so a later method can. Medium; one stake per incident.
2. **Pets: the brain key can freeze every bowl for 45 days** via `hold_for_market` (no deposit, brain-callable).
   A hold blocks retire, transfer, save and unsave-to-wallet. Admin `set_hold(None)` frees it. A designed
   trade-off; noted as the largest single-key impact. Mitigation without a release: keep the brain key's method
   list minimal and rotate on any suspicion.
3. **Arena: an errand stuck on its last-day tip credit cannot be unstuck.** The job is set to Accepted before
   `credit_tip` runs; if `on_tip_credited` never lands, `unstick_job` refuses (it wants Open or Assigned) and
   prune/retry are blocked. Fix: let `unstick_job` accept a job whose `JobsInFlight` stamp is older than a day.
4. **Odds: the withdrawal solvency check omits referral liabilities.** `assert_solvent_after`
   (`odds/src/lib.rs` ~2874) sums pool, reserved, treasury, pet fees and market holdings but not
   `referral::owed_total()`, which the `solvency` view does include. Treasury and pool withdrawals can therefore
   draw the account below what referrers are owed; `claim_referral` then bounces and re-owes. Fix: add the referral
   total to the check (one line). Low-medium; the owed total is small but grows.
5. **Pets savings: a double unstake has no recovery.** If the pool's unstake succeeded but the callback did not
   run, `savings_unstick` plus the next tick unstakes the amount again, and `withdraw` always withdraws exactly the
   recorded amount, so the surplus stays in the staking pool. Fix: before re-sending an unstake, read the pool's
   unstaked balance for the account.
6. **Pets savings: a save the pool accepted but never booked becomes everyone's yield.** The bowl is debited before
   `deposit_and_stake`; principal is booked only in `on_saved`. Fix: book a pending principal before the call and
   confirm or reverse it in the callback.
7. **Odds: refused Intents refunds are fire-and-forget to a user-named beneficiary.** A non-existent account leaves
   the NEAR as untracked surplus; a failed unwrap needs the admin's `unwrap_wnear` and still cannot route it. Fix:
   a callback that re-owes on failure, as `on_referral_paid` does.
8. **Bare transfers without callbacks** for bond returns (odds), the pantry refund in `adopt_abandoned`, `pay_jar`,
   `retire` and `refund_sponsor` (pets). A deleted recipient loses the amount to surplus. Low; the sender's own loss.
9. **Arena `cancel_accepted`** lets either owner force a draw a day after accept if no verdict landed, so a late
   brain lets the would-be loser recover both stakes. Arena funds are safe; Odds markets on the result are exposed.
10. **Arena `duels_by_pet` is unbounded** and rewritten inside the lock callback; a long un-pruned history pushes
    that callback toward its gas cap, which is exactly how finding 1 happens. Fix: cap the list or move the push
    out of the callback.
11. **Market `recover` on a sale whose first callback never ran** charges the fee as if the book were zero (seller
    overpays up to 4% of price). Two unlikely preconditions. Fix: refuse to settle without a recorded book.
12. **Trust model.** No contract has an in-contract upgrade method, so each full-access key is the root of trust.
    Arena `set_config` can rotate brain and admin and raise fees to 50% with no timelock (signer and pool changes do
    wait a day). Money-moving callbacks run on 5 TGas (odds) and 10 TGas (arena): deterministic today, fragile if
    protocol gas costs change.

## Checked and sound

`#[private]` on every callback; promise-result handling and indices; failure rollbacks in all four contracts;
status flips before every promise (no double accept, settle, cancel, claim or buy); stuck-market exits
(`void_stale`, lateness voids, market `recover`, arena `close_open`); access control and `assert_one_yocto` on
every admin money and config method; checked arithmetic (`overflow-checks = true`) with bounded fee math and
house-favouring rounding; solvency invariants gating every outbound transfer; bounded storage growth; refunds
computed from the attached deposit before state changes; EIP-191 signed settlement with pinned parameters.

## Suggested release order

A single arena release for findings 1, 3 and 10, and a single odds release for finding 4, each reproducible from a
tagged commit with the recipe in `docs/DEPLOY-FOLLOWUP-2NOV.md`; the pets savings items (5, 6) can wait for the
next pets release. Nothing here changes the game rules or the Rules pages.
