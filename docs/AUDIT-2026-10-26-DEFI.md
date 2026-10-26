# Kibble DeFi audit, round 2 (26 Oct 2026)

Four fresh adversarial audits ran in parallel: the odds contract and KLP pool, the pets contract's
money (including the new Telegram Stars methods), the arena escrow, and the server's keys and money
paths. All 24 exploits the auditors claimed as proved were re-run (scratchpad copies, `audit_*`
tests: 24/24 pass), and the two most serious were read line by line to confirm they assert the loss.
Nothing in the repo or on chain was changed by the audit.

## The short answer

- **No outside attacker can steal funds today.** The market maker never pays out more than it took in
  (1,800-trade random test). No payout can be made twice. Every bowl checks its owner. Every
  callback is private. The webhook, initData, relay and admin checks hold.
- **Live solvency (on chain, 26 Oct):** every contract can pay everyone back, but the spare margins are thin:
  | Contract | Free after storage | Owed | Spare |
  |---|---|---|---|
  | pets.kibble.near | 3.603 | 3.258 | **0.345** |
  | odds.kibble.near | 3.377 | ~2.96 | ~0.4 |
  | arena.kibble.near | 0.417 | 0.02 | 0.40 |
- **The real problems are of three kinds:**
  1. **A bug I shipped on 25 Oct.** The 30-day lock on food bought with Stars can take an owner's
     own NEAR. It can also be laundered out through thrown duels.
  2. **What a stolen hot key can do.** The odds brain can drain about 37% of the pool per market,
     using a second account. The pets brain can farm unlimited XP.
  3. **Storage nobody pays for,** on all three contracts. Combined with the thin margins above, this
     blocks withdrawals long before anyone loses money.

## Fix list, in order

### 1. Pets contract (one deploy): fix the lock first
| # | Sev | Finding (proved) | Fix |
|---|---|---|---|
| P8 | **High** | Stars/sponsor lock never shrinks when the food is eaten; an owner's own later food is held back on retire (`audit_stale_lock_seizes…`, 0.049 NEAR taken) | Clamp the lock to the balance whenever the balance falls; lock only what is still there |
| P9 | Med | A 0.001 NEAR gift re-locks all earlier food for 30 more days (`audit_a_tiny_gift_extends…`) | Separate expiries per gift (capped list), or extend only the new food |
| P10 | Med | Adopting from the shelter inherits the previous lock; the adopter's own food is taken (`audit_adopter_loses…`, 0.196 NEAR) | Clear the lock on `adopt_abandoned` |
| P11 | Med | Locked food can be staked and lost in duels to a second account, then retired out (`audit_duel_throwing…`, 0.68 NEAR) | `lock_stake_for` stakes only `balance − locked food` |
| P12 | Med | Brain key: `charge_inference` with cost 0 grants XP with no daily cap (`audit_brain_farms…`, level 29 in a day) | Require cost ≥ minimum thought; count it in the 100 XP/day |
| P13 | Low | `record("job_rated")` XP has no daily slot | Use the job slot |
| P14 | Low | Sunday sponsorship week label not tied to `sunday_at` (squatting) | Derive the key from `sunday_at` |
| P4 | Med | Storage paid by the contract; 0.345 NEAR spare (feeders, looks, events) | Take storage out of the feed; keep ≥1 NEAR spare (top-up now) |

### 2. Odds contract (one deploy)
| # | Sev | Finding | Fix |
|---|---|---|---|
| O9 | **High** | Brain key + second account: a market closing 2 s after opening, buy the long shot, propose it; 300 → 669 NEAR on a 1000 NEAR pool; disputing needs a 39.9 NEAR bond (`audit_brain_key_alone…`) | Minimum market lifetime (e.g. 1 h) and markets/day limit; bond capped (e.g. 1 NEAR); **admin guardian can pause or dispute without a bond**; longer window when the house loss is large |
| O10 | **High** | Riddle verdicts are not bound to the pet's actual reply; the brain can pick which signed verdict to submit (existing test settles one market both ways) | Commit the reply hash on chain before close (pets/arena contract, key the odds brain doesn't hold); require the verdict's reply to match; one canonical request per market |
| O11 | Med | KLP deposit/withdraw priced off share counts a second account can move (+127 shares for 4.6 NEAR of fees; exit at 996 instead of 972) | Price from the worst range seen over the last hour, or queue withdrawals until markets end (Azuro/HLP style) |
| O12 | Med | Duel seal has no deadline: brain can wait for the result, then seal right or wrong (void) | Seal only within a short window after close, from a different key |
| O13 | Low/Med | A wNEAR bet's `beneficiary` restarts the victim's 10-minute cooldown (`audit_anyone_can_reset…`) | Cooldown on the sender |
| O14 | Low/Med | Storage: pool entries free (274 B), 2.4 KB per active trader vs 0.006 NEAR charged, trade logs kept forever | Charge on first deposit, delete zero entries, charge per account once, prune ended markets |
| O15 | Low | Admin money calls lack 1 yocto | `assert_one_yocto` |
| O16 | Low | Referee key read at settlement, not fixed per market | Record it at open |
| O17 | Low | Share rounding when nearly all shares leave; `min_shares` optional | Dead shares; app always passes `min_shares` |

### 3. Arena contract (one deploy)
| # | Sev | Finding | Fix |
|---|---|---|---|
| A3 | Med | Settlement and sale payouts unchecked; a failed leg strands a stake or a sale price | Check each leg in a callback; record failures as owed with a retry |
| A4 | Med | Arena pays all storage; a free draw leaves 421 B for 30 days; nothing calls `prune_*` (proved sizes) | Storage deposit on create/apply/list; solvency check before transfers; hourly pruning |
| A5 | Low | `prune_job` during an in-flight payment strands the bounty (proved) | In-flight states pruning refuses |
| A6 | Low | Batched `create_duel` bypasses the open-challenge caps (proved) | Per-pet counters |
| A7 | Low | Fees read at payout, not fixed at creation (proved) | Snapshot the fee |
| A8 | Low | Expired challenges still acceptable (proved); prune clock from creation lets a late-settled duel vanish and void its market (proved) | Refuse late accepts; prune 30 days after settlement |
| A9 | Low | Full duel history scanned on create; no timeout out of Locking/Accepting; incoming-slot squatting | Counters; admin/timeout unstick; per-challenger slots |

### 4. App and server (no deploy needed)
| # | Sev | Finding | Fix |
|---|---|---|---|
| S9 | Med | House pets drained by peek + whispered answer against auto-accepted duels (≈0.05 NEAR × 12/day/house pet) | No peek/whisper tie-break against house or auto-accepted pets |
| S10 | Med | Stars: an RPC timeout after a transaction that landed is refunded (item + Stars kept); same-nickname double adoption; a second payment on a non-open order | Check the tx status before refunding; adoption delivered only if the buyer's key exists; refuse non-open orders |
| S11 | Med | `/admin` page data (incl. /paysupport texts and Telegram ids) is rendered for anyone; support text must never be read as instructions | Gate the page's data behind the admin signature |
| S12 | Low | Stars priced from a fallback/stale NEAR price | Refuse when price is unknown or > 30 min old; clamp jumps |
| S13 | Low | Daily Stars cap counted only on payment | Reserve at order time, release on expiry/refund |
| S14 | Low | Shelter refill uses `feed` (unlocked) | Use `gift_food` |
| S15 | Low | Owner sign-in messages have no time, so a phished signature works forever | Time in the message, 5-minute freshness |
| S16 | Low | compete/circle routes skip the on-chain owner re-check | `requireOwner` |
| S17 | Info | `X-Frame-Options: SAMEORIGIN` likely blocks the Mini App in Telegram Web; no `script-src` CSP | Allow `frame-ancestors https://web.telegram.org`; add a script CSP |
| S2 | High (open) | Relayer key is guests' gas payer, odds brain, featured owner and expirer | Odds brain on its own account with a function-call key |

## How Kibble compares (round 2)
- **Market maker:** same capped-loss LMSR as Augur/Gnosis, and it held up under fuzzing. One
  difference: a shared pool funds every market, where Gnosis funds each separately. That is what
  exposes KLP pricing (O11).
- **Resolution:** same propose-dispute-settle model as Polymarket/UMA. UMA settles disputes by token
  vote with fixed bonds. Here one admin decides, the bond grows with the stake, and one brain key
  proposes everything. O9 and O10 close the gap (guardian, capped bond, committed replies).
- **KLP pool:** Azuro caps each market's exposure and queues withdrawals until games end. GMX GLP
  prices from oracles nobody can move and adds a cooldown. Hyperliquid HLP has a 4-day lock. Kibble
  has the caps; it needs queued or hour-window pricing (O11).
- **Savings jar:** a per-pet ledger on one validator, with yield paid into the bowl. That is simpler
  than Lido/LiNEAR share tokens, but more centralised and slower to exit.
- **Escrow:** a standard full-up-front escrow like Gitcoin bounties. It lacks fee snapshots, owed
  records for failed payouts, and storage deposits (A3, A4, A7). Pull-style crediting to bowls, which
  winners already get, is the right pattern to extend.

## Trust assumptions to state openly (README)
- The admin (kibble.near) can upgrade all three contracts and settles disputes. Plan: multisig.
- The brain proposes results. Until O9/O10 ship, a stolen brain key plus a second account could take
  part of the pool before anyone disputes.
- Barring pet owners from their own markets is a rule, not a guarantee.

## Status

- **pets.kibble.near** deployed 26 Oct, `9LcXPEos…ubRh` (commit 1ab69bf), verified on chain:
  P4 (feeder storage), P8–P14. Topped up 1.5 NEAR; spare after storage and owed: 1.845 NEAR.
- **App** (commit 6c12dc5, live): S9–S16, frame-ancestors for Telegram Web.
- **odds.kibble.near** built (commit 23e47a7), `APhWpAJM…Sv3m`, 76 tests: O9 (min lifetime, bond 0.1–1,
  guardian_flag, 24 h window on big markets), O11 (hour-window pricing), O12 (seal within 2 h of the
  bell), O13, O14 (LP storage, empty backers removed, prune_market), O15 (1 yocto), O16, O17. Not fixed:
  O10 (needs an enclave-signed pet answer). Deployed and verified 26 Oct (pool value unchanged, 2.956 NEAR).
- **arena.kibble.near** built (commit 04aaeca), `9zRPidxd…Ern4`, 70 tests: A3 (checked legs, retry_leg,
  withdraw_owed), A5, A6, A7, A8, A9 (unstick_duel, decline_duel), solvency guard, hourly pruning.
  Deployed and verified 26 Oct; spare after storage and owed only 0.011 NEAR until topped up.
- After the arena deploy: use `retry_leg` (not pets `admin_release`) for a failed leg.
