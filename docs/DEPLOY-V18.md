# Pets v18 (2 Nov 2026): errands

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

**Not deployed yet.** Code at commit `2b45167` (branch `claude/competent-satoshi-16c0f7`). This is a code-only
upgrade: no init call, no migration, and no stored struct changed. The new state goes under four new
storage keys appended to the enum: `Orders`, `OrdersDay`, `OrdersPaused` and `GiftDay`.

**What changes on chain.**

- **`gift_from_bowl(pet_id, to_pet, amount: U128) -> PetView`** (the giver's view). Only the owner can
  call it (`assert_owner_sig`). It moves `amount` from one pet's bowl to another pet through the one feed path,
  `internal_feed(to_pet, amount, from = owner, via "bowl")`. That path takes the 2% fee, records the
  feeder (0.001 NEAR the first meal), gives meal XP and wakes the receiving pet.
  - The amount is at least 0.001 NEAR.
  - The giver keeps its locked food (a sponsor's or Telegram Stars' 30 days) plus 0.001 NEAR.
  - A pet gives at most 1 NEAR per UTC day (`GiftDay`). The view `gift_room_of(pet_id) -> U128` says
    how much is left today.
  - The giver can't be listed, held for an Odds market or asleep. `to_pet` must exist and must not be
    the giver.
  - Events: `feed` (via `bowl`) and `gift_from_bowl {pet_id, to_pet, from, amount}`.
- **`assert_owner_sig`**. The caller must be the owner. A normal account attaches exactly 1 yoctoNEAR.
  A guest account (`*.guests.kibble.near` / `*.players.kibble.near`, the `is_guest` rule that `retire`
  and `link_owner` use) may attach 0. It applies to `save`, `unsave`, `gift_from_bowl`, `set_orders`
  and `clear_orders`. `pocket_sign` and `buy_look` are unchanged.
  - A guest's `unsave` with `to_wallet: true` is refused ("Link a wallet…"). A guest account can't
    send NEAR on, so the money would be stranded there, which is the same reason `retire` refuses guests.
- **Standing orders.** The contract enforces them, and only `config.brain` may run them.
  - `set_orders(pet_id, orders: OrdersInput) -> OrdersView`, owner only (`assert_owner_sig`). It replaces
    any orders the pet had. `OrdersInput`:
    ```json
    { "until": "<ns, ≤ now + 90 days>",
      "jar_top_up": { "when_bowl_below": "<yocto>", "amount": "<yocto>" } | null,
      "sweep": { "when_bowl_above": "<yocto>", "keep": "<yocto>" } | null,
      "sunday_opt_out": false, "day_budget": "<yocto>", "per_day_runs": 1..4 }
    ```
    The contract stores the signer (`owner`) and the pet's pocket epoch. Any change of hands bumps
    that epoch, so a sale voids the orders even if the pet is later sold back. It refuses at once a rule
    that could never run, or two rules that would undo each other:
    - `until` must be in the future and at most 90 days ahead.
    - `per_day_runs` is 1 to 4, and at least one rule is given.
    - `day_budget` is at least 0.1 NEAR (`MIN_SAVE`).
    - A top-up's line is above 0, and its amount is at least 0.1 NEAR and at most `day_budget`.
    - A sweep's `keep` is above 0.001 NEAR, and `when_bowl_above` is at least `keep` + 0.1 NEAR (the
      jar takes at least 0.1 NEAR per save).
    - With both rules, the top-up line must not be above `keep`, and the top-up line plus its amount
      must not be above the sweep line.
  - `clear_orders(pet_id)`, owner only (`assert_owner_sig`), also clears a previous owner's void orders.
  - `pause_orders(paused: bool)`: the admin only (`kibble.near`), with 1 yoctoNEAR. It is one global switch.
  - `run_order(pet_id, kind: "jar_top_up" | "sweep") -> bool | Promise<bool>`, `config.brain` only.
    - Refused when:
      - orders are paused;
      - the pet has no orders, or none of this kind;
      - the pet is listed or held;
      - the savings jar is busy or being counted;
      - the trigger isn't met (bowl below the top-up line, or above the sweep line);
      - today's runs have reached `per_day_runs`;
      - today's total plus this amount would go over `day_budget`.
    - Orders whose owner or epoch no longer match, or whose `until` has passed, are dropped: nothing
      moves and the call returns `false`.
    - **jar_top_up:** takes `amount`, or the whole jar if it holds less, from the jar back to the bowl
      through `internal_unsave(.., to_wallet = false)`, which is what `unsave` uses. That includes the
      rule that a jar keeps 1 NEAR or empties. Refused while savings are already on their way back,
      so one top-up waits out the pool's two days instead of repeating. Returns `true`.
    - **sweep:** saves the bowl above `max(keep, locked food)`, capped at what is left of today's
      budget, through `internal_save`, which is what `save` uses (`MIN_SAVE`, `MIN_JAR` for a new jar,
      the pool promise). Returns the save's promise, which resolves to `on_saved`'s bool.
    - Money only ever moves between the pet's own bowl and its own jar.
    - Event: `order_run {pet_id, kind, amount}`. The day counters (`OrdersDay`: runs and spent) are
      keyed by UTC day. Signing new orders keeps today's count; `clear_orders` resets it.
  - Views:
    - `orders_of(pet_id) -> Option<OrdersView>`. None when the pet has no orders, or only a previous
      owner's.
    - `orders_page(from_index, limit) -> Vec<(TokenId, OrdersView)>`, by token number, at most 500
      numbers a call.
    - `orders_paused() -> bool`.
    - `OrdersView` = `{owner, set_at, until, jar_top_up, sweep, sunday_opt_out, day_budget,
      per_day_runs, runs_today, spent_today, live}`. `live` is false once `until` has passed or while
      orders are paused.
  - `sunday_opt_out` is only stored and shown in the view.
  - Retiring a pet forgets its orders and gift counter.

**Tests.** Pets 295 (229 + 66 new `v18_*`).

## 1. Build check (reproducible, from a clean clone of commit 2b45167)

The branch has to be on GitHub first, or clone the local repo and set its origin to GitHub so the
embedded source link matches.

```bash
rm -rf /tmp/kibble-v18 && git clone https://github.com/isaacessuman/kibble /tmp/kibble-v18 && cd /tmp/kibble-v18 && git checkout 2b45167 && cd contracts/pets && cargo near build reproducible-wasm
```

```bash
shasum -a 256 /tmp/kibble-v18/target/near/kibble_pets/kibble_pets.wasm
```

Expected: pets `d92e4a1d1ea319053095395630447ec6154e36c4d859c664fcf8f5579a6351f4` (781,316 bytes, bs58 `FcnQjB7YF7CLnjBAwEBXUgPJFv7oK5Hz1JH62aEozfc7`). Built with
sourcescan/cargo-near:0.22.0-rust-1.99.1. A copy built this way (a clean local clone at `2b45167`, origin set to
GitHub) is at `/private/tmp/claude-501/-Users-isaacessuman-Near-Hackathon-Project--claude-worktrees-competent-satoshi-16c0f7/94dcdf8c-a240-49fb-b678-0faaaa61180f/scratchpad/kibble-v18/target/near/kibble_pets/kibble_pets.wasm`.

Storage: the code grows by by 46,187 bytes over v17's 735,129, so pets.kibble.near holds about
0.46 NEAR more. Each pet with standing orders adds about 0.003 NEAR of state, which the contract
pays (a guest attaches nothing). There is at most one entry per pet. Check `owed` against the balance
before you deploy, and top up 1 NEAR first unless there is clearly 0.5 NEAR free over `owed`.

## 2. Deploy (no init call, no migration)

```bash
near contract deploy pets.kibble.near use-file /tmp/kibble-v18/target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

## 3. After the deploy

Nothing to migrate. The orders are run by the existing `config.brain` (`brain.kibble.near`), so there is
no new account and no config change. Give the brain a function-call key limited to `run_order` and
nothing else, so the app's orders key can never charge a thought or grant XP:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id pets.kibble.near --function-names 'run_order' use-manually-provided-public-key ed25519:PUBLIC_KEY network-config mainnet sign-with-keychain send
```

Put that key's secret in the app's env as `BRAIN_ORDERS_KEY`.

To stop every order at once (and `false` to start them again):

```bash
near contract call-function as-transaction pets.kibble.near pause_orders json-args '{"paused":true}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

Record the release: replace the `pets.kibble.near` entry in `docs/releases.json` with the v18 one (it
is already on this branch). Merge that only with the deploy, because `pnpm verify` compares it with
the code on chain.

## 4. Check

```bash
near contract call-function as-read-only pets.kibble.near orders_paused json-args '{}' network-config mainnet now
```

- [ ] `near contract view-code` / `pnpm verify`: pets runs `FcnQjB7YF7CLnjBAwEBXUgPJFv7oK5Hz1JH62aEozfc7`.
- [ ] `orders_paused` returns `false`, and `orders_page {"from_index":0,"limit":500}` returns `[]`.
- [ ] `gift_room_of {"pet_id":"3"}` returns `"1000000000000000000000000"`.
- [ ] A small `gift_from_bowl` (0.01 NEAR) between two of your own pets, with 1 yocto: the giver drops
      0.01, and the receiver gains 0.01 less `feed_fee_bps` (and less 0.001 if you have never fed
      it a meal before). The logs show `feed` with `"via":"bowl"` and `gift_from_bowl`.
- [ ] `set_orders` on a pet of yours with a sweep, then `run_order` with the new brain key: an
      `order_run` event, and `savings_of` shows the fresh principal after the pool's callback.
- [ ] The same `run_order` from any other key or account fails with "Only the brain may call this".
- [ ] `config_pending` is still null and `owed` still sits below the balance minus storage.

## 5. App follow-ups (main session, not on this branch)

- **Relay allowlist:** add `save`, `unsave`, `gift_from_bowl`, `set_orders` and `clear_orders` to
  `PETS_GUEST_METHODS` in `apps/web/lib/guest.ts` and to the allowlist in `app/api/relay`. Guest
  keys are made with `methodNames: PETS_GUEST_METHODS` (guest.ts `addKey`), so **guests who already
  exist keep keys without the new methods.** They need a new key, or a re-key pass, before they can
  use errands.
- **Env:** `BRAIN_ORDERS_KEY`, the `run_order`-only function-call key on `brain.kibble.near` from step 3.
- The orders runner calls `run_order` with about 100 Tgas (a sweep's pool promise takes 35 + 25).
  It treats `false` as "orders void, stop asking" and a refusal (trigger not met, runs or budget
  used up, paused, busy) as "skip this pass". It should check the trigger from `get_pet`
  first, so it doesn't spend gas on refusals.
- `unsave` with `to_wallet: true` from a guest is refused now. Hide that button for guests.
- The app reads `sunday_opt_out` from `orders_of`. The contract does nothing with it.
