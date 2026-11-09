# Deploy: contract fixes from the 8 Nov forensic scan (phase 1)

> **Status:** deployed 8 Nov 2026. Historical record; current code hashes are in `docs/releases.json`.

Code commit `be247d7`. Reproducible builds (`cargo near build reproducible-wasm`):

| Contract | Wasm | Size | Code hash (bs58) |
| --- | --- | --- | --- |
| `arena.kibble.near` | `target/near/kibble_arena/kibble_arena.wasm` | 594,826 bytes | `4R5wKmyipLC7SxsTLxDLxm9GiLJTDdj8xpSJviwSZGpm` |
| `odds.kibble.near` | `target/near/kibble_odds/kibble_odds.wasm` | 699,879 bytes | `BR8gi9zM9dTcXP4454g2wjNoZn2Rumw8US6JbADmLaA6` |
| `pets.kibble.near` | `target/near/kibble_pets/kibble_pets.wasm` | 820,192 bytes | `GMraj9EFBBg2RkTVLMZEjqpUoWU4f3s3FQfGepKW9SWF` |

No migration and no new keys. Tests: arena 266 (2 ignored), odds 184, pets 330; the app's 518 pass.

## What changes

**Arena**
- Combat duels are closed on chain: `create_duel` refuses a combat challenge until the admin calls
  `set_combat_open(true)`, and `auto_accept` never takes a combat duel. The deployed arena took them from anyone,
  and a challenger who picks the matchup wins most fights. (The site's runner stopped accepting them for house
  pets in dd20ab3.)
- The estimate round reads the last "answer:" that has a number after it, so "Answer: 5103 km (my answer: a
  guess)" reads 5103, not "no number". The app (lib/estimate.ts) and `pnpm verify` read the same way. No rule-7
  duel has settled yet, so no result changes.
- A betting market may hold a duel's draw at most two days ahead (it could reach 120 days, freezing an accepted
  duel's stakes).

**Odds**
- `set_pools_only` (admin, once, can't be undone): from then on riddle and Sunday markets open only on riddle pools
  of at least 20 riddles, so the brain can no longer pick the riddle by committing one. Today's pools hold 186.
- A market reserves the 5,200 bytes of storage it really writes (1,500 before), so the books no longer drift below
  what storage holds. About 0.05 NEAR per market, paid from the pool at its open; the trade log is freed after 30 days.
- A referrer is set only by the trader's own bet or one through NEAR Intents, not by a bet someone else makes for a
  fresh account.

**Pets**
- A stake answer too long to read still counts as staked, so the books can't go short.

## Commands

```bash
near contract deploy arena.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_arena/kibble_arena.wasm" without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy odds.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_odds/kibble_odds.wasm" without-init-call network-config mainnet sign-with-keychain send
```

```bash
near contract deploy pets.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_pets/kibble_pets.wasm" without-init-call network-config mainnet sign-with-keychain send
```

Then, once odds is deployed, switch on pools-only (admin, 1 yoctoNEAR):

```bash
near contract call-function as-transaction odds.kibble.near set_pools_only json-args '{}' prepaid-gas '30.0 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## Check after

- Each account shows its code hash above; `combat_open` on the arena is `false`; `pools_only` on odds is `true`.
- Record the three releases in `docs/releases.json` and `apps/web/lib/releases.json`, then run `pnpm verify`.

## Left as they are, and written down instead (docs/TRUST.md)

- What the admin can do on Odds: void a checked result through a dispute from a second account, pause and void
  before a result is proposed, re-announce a ruling. The admin also holds the upgrade key.
- The arena brain chooses the pools' content (public a day ahead) and changes at once with `set_config`.
- The pets contract trusts the arena to name a stake's owner.
- Season S1 (market #5) is voided from 9 Nov, as the contract couldn't check its result; S1b and later seasons are checked by the contract.
- The market counts 30-day locked food in the kibble guarantee.
- Not fixed yet (low): anyone can keep restarting an empty savings count, which freezes saves for a while at the
  cost of gas; a savings cash-out to a deleted account is not refunded; the lottery could miss a pet retired while
  the week opens.
