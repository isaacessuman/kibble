# The weekly pet lottery (built and deployed 4 Nov: account created, tx 5FemYkmR… deploy and init, brain key CbwxiAHX…)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Isaac's last Kibble Odds feature (4 Nov): a pot a week, one pet drawn by NEAR's block randomness, its
tickets share 90%, Kibble keeps 10%. A new contract, `lottery.kibble.near` (contracts/lottery); the odds
contract is not touched.

## The rules, as the contract enforces them

- **The week** runs Monday 00:00 to Saturday 18:00 UTC. `open_week` (anyone; the server calls it) reads every
  pet from pets.kibble.near itself, 20 a call, and fixes the list, the ticket price (1 NEAR) and the **draw
  time** (the close plus the draw delay, **1 hour** by default) before any ticket sells.
- **Tickets** (`buy`): any number on any entered pet, exactly count × price. All of it goes to the pot.
- **The draw** (`draw`, anyone, from the week's draw time on, with at least 100 Tgas): the block's
  `random_seed` picks one pet, `sha256(seed ‖ "lottery")` first 8 bytes mod the number of pets. **Every pet
  has the same chance**: the contract never looks at a pet's level, age or tickets. Lots of tickets on a pet
  don't make it likelier to win; they split its prize more ways.
- **The split:** 10% of every week's sales to the treasury, at every draw (`FEE_BPS`, fixed in code). The rest
  plus any rollover is shared equally **per winning ticket**. **Nobody on the drawn pet:** the 90% rolls into
  next week's pot (no second fee on it).
- **Payouts:** `pay` (anyone; the server sends every winner's share within minutes) or `claim` (the winner).
  The contract tracks what it owes players (`held`) and refuses any buy, payment or fee withdrawal that
  would leave it short; fees keep a 1 NEAR reserve for storage.
- **Admin** (kibble.near, from the admin page): next weeks' ticket price (0.1 to 100 NEAR), draw delay (0 to
  1440 minutes) and treasury. Nothing else; the admin can't touch the pot or pick a pet.

Proof: each draw stores its block, seed, index and split on chain; the page's "Check it yourself on NEAR"
recomputes it in the browser, and `pnpm verify` rechecks every week. Still trusted: a NEAR validator could in
theory skip producing a block to change the seed (as for the duels); the account's full-access key could
upgrade the code (as for every Kibble contract).

## Audit

An independent review of the contract (4 Nov) found no way to take money that isn't yours, and two High,
one Medium and three Low issues, all fixed and re-reviewed (commits 14acc4d, b63d6e0): a gas trick that could
steer the draw (now `draw` needs 100 Tgas first), an `open_week` that could be bricked or run out of gas
(now one page per call, restartable after 10 minutes), storage paid from what players are owed (now each
ticket's fee pays its records, a reserve stays back, every buy and payment is checked), plus the growing
buyers list, empty weeks slowing draws and an unprotected init.

Tests: lottery 15 (12 before the v2 fix below); app vitest 442 (lib/lottery-math.test.ts against the contract's vectors).

## Build

Reproducible (`cargo near build reproducible-wasm`) of commit `da0f6f93b43cb3d11364a89d366d672b9ea66833` on
the `lottery` branch: 224,066 bytes, sha256 hex `03f86454fdc23dcbd4366997e1e4e2c28daf8941f52a03bdcb99e8c28fc2d470`,
bs58 `GVuKtqX6zQKYMsZQ2GGqJwQcSLixupkrTTUJGmKzeij`. Storage about 2.25 NEAR plus the 1 NEAR reserve: fund it
with 3.5 NEAR (kibble.near holds 4.78).

## Steps (Isaac)

1. Create the account, funded from kibble.near:

```bash
near account create-account fund-myself lottery.kibble.near '3.5 NEAR' autogenerate-new-keypair save-to-keychain sign-as kibble.near network-config mainnet sign-with-keychain send
```

2. Deploy and initialise in one transaction (init only works from the account itself). Admin and treasury are
   kibble.near (the treasury can be changed later):

```bash
near contract deploy lottery.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_lottery/kibble_lottery.wasm" with-init-call new json-args '{"admin":"kibble.near","pets":"pets.kibble.near","treasury":"kibble.near"}' prepaid-gas '30 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

3. Give the server its lottery key: a function-call key on brain.kibble.near for the four calls anyone may
   make (its secret is already in apps/web/.env as BRAIN_LOTTERY_KEY; this is the public half):

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id lottery.kibble.near --function-names 'open_week, draw, pay, withdraw_fees' use-manually-provided-public-key ed25519:HLzuwA7sSW5J7LxVQuNv183bgXbD2e5eiriLox8SHb9Q network-config mainnet sign-with-keychain send
```

4. Then Claude: sets BRAIN_LOTTERY_KEY, LOTTERY_CONTRACT and NEXT_PUBLIC_LOTTERY_CONTRACT on Netlify, merges
   the `lottery` branch (the page, the jobs and the admin box ship), opens this week, records the release in
   docs/releases.json and apps/web/lib/releases.json, and runs `pnpm verify`.

Optional: brain.kibble.near holds 0.66 NEAR spendable; the lottery adds a few calls a week (well under 0.01
NEAR), but the account is low overall.

## v2 (4 Nov): the pick in its own receipt

The 4 Nov forensic scan found that `draw` read `random_seed` in the same receipt, so one transaction of
`draw` then `claim` reverted whenever `claim` panicked on a losing pick: anyone holding a ticket could retry
every block from the draw time until they won. Nobody had bought a ticket yet (week 2966: 0 sales).

Fix (commit `6f785320333fffd619722f0c994b823267b8f4e1`): `draw` only asks and writes a pending marker;
`finish_draw`, a `#[private]` callback with fixed gas, picks in a later receipt that nothing in the asking
transaction can see or undo. A second ask is refused while one is in flight (asked again after 120 blocks if
it never finished). `pay` refuses in the draw's own block, and a share sent but not yet confirmed counts as in
flight, so fees can't take a failed transfer's refund. No state migration (the new markers are raw keys).

Reproducible build: 228,306 bytes, sha256 hex `2bbe2ba8a31ecc9d7e3590b34e8c9207944162a23b50a7511382d7a7cfee97fd`,
bs58 `3wkih2Yeno4BJ2nUtqFJ8FzmHo99K9k1StpfFyNe6d8Y`. Deployed by Isaac 4 Nov (15:59 UTC), tx `6ZV1cUahqcFFjdyVGamzMMDC1fMs6oRaqWjZKtvc1ftQ`:

```bash
near contract deploy lottery.kibble.near use-file kibble_lottery.wasm without-init-call network-config mainnet sign-with-keychain send
```
