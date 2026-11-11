# Kibble DeFi audit, 25 Oct 2026

> **Status on 11 Nov 2026.** This report is a snapshot of its day. Of its open items: season integrity is fixed (c8196dd, and the contract computes season standings from S1b on, TRUST.md "Results"); the relayer is split, with the odds brain on its own account (3c1ea3d, TRUST.md "Admin powers"); the arena was topped up (AUDIT-2026-10-26-R3); storage charging, savings fairness and arena settlement callbacks are fixed (pets deploy of 26 Oct, 4c067df, 04aaeca); pet answers are enclave-signed and checked on chain (64e09dd, 05aaa55). The brain's full-access key stays by design, stated in README "How it works". Whether old keys were removed from Netlify can't be checked from the repo.

Four deep, read-only audits ran in parallel: the odds contract and KLP pool, the pets contract's money,
the arena contract plus the server's keys, and market integrity (who can know or steer a result).
Each finding below was checked against the code before it went on this list.

## The short answer

- **No outside attacker can steal users' or the house's money today.** The market maker maths holds
  (fuzzed, never negative), every payout is capped by what a market owes, claims can't be doubled,
  ownership is checked on every bowl, and every callback is private.
- **What can go wrong is of four kinds:**
  1. **Things that lock money as the app grows** (the odds contract loops over every market ever
     made; storage nobody pays for).
  2. **Things a stolen server key could do** (one hot key does too many jobs; the brain key can spend
     bowls and sponsor pots).
  3. **Ways to bend a market without hacking anything** (a second account beats the owner bar; season
     markets can be thrown; the referee checks less than it could).
  4. **Small leaks** (sponsored guest food can be cashed out; free jobs farm XP).

## Fix list, in order

### Do now (you, minutes)
| # | What | Why |
|---|---|---|
| N1 | Top up arena.kibble.near with 1 NEAR | Only ~0.44 NEAR of storage room left; ~90 more duels fill it |
| N2 | Delete the FullAccess key on brain.kibble.near (after checking the server uses the FC keys) | A stolen full key = everything the brain has |
| N3 | Remove `PLAYERS_PRIVATE_KEY` and old `*_V6/_V8/_V2` keys from Netlify if present | Fewer keys to steal |

### Odds contract (one deploy)
| # | Sev | Fix |
|---|---|---|
| O1 | High | Running totals instead of looping every market in LP/treasury withdrawals and views (locks at ~1,000–1,500 markets) |
| O2 | Med | KLP priced at the full best/worst range until a market ends, never at an unchecked proposal (one LP could take 1.47 NEAR from the others in a test) |
| O3 | Med | Charge real storage for positions and keep it in a storage reserve; drop or charge the on-chain trade log; delete claimed positions |
| O4 | Med | Referee: exact canonical request (no extra keys, temperature 0, fixed seed), riddle hash passed into market creation, unambiguous commitment encoding, referee key fixed per market, time lock on changing it |
| O5 | Med | Cap one market's reserve as a share of the pool, and how far out a house-funded market can close |
| O6 | Med | LP slippage guards (`min_shares`, `min_near`) and a short cooldown between an account's trade and its pool deposit/withdraw |
| O7 | Low | Duels get the same proposal + dispute window as other markets; no early void of a duel |
| O8 | Low | Dispute bond scales with the market; admin can't flag |

### Pets contract (one deploy)
| # | Sev | Fix |
|---|---|---|
| P1 | High | `pay_sponsor` admin-only (or to the recorded champion only) |
| P2 | High | Daily cap on XP the brain can grant; spending caps based on earned XP; one hold per market |
| P3 | Med | Sponsored guest food can't be cashed out by link-then-retire |
| P4 | Med | Solvency check after storage-growing calls; charge storage to whoever causes it |
| P5 | Med | Savings jar: settle yield before every save/unsave (no lost or diluted yield); admin reconcile for a stuck cycle |
| P6 | Med | Sponsor weeks keyed to real Sundays; re-sponsor after refund; arena stake cap counted in total |
| P7 | Low | Job XP through the daily slot |

### Arena contract (one deploy)
| # | Sev | Fix |
|---|---|---|
| A1 | High | Index a duel only after its stake locks, delete empty index entries, require the rival pet to exist, cap open duels per pet, charge storage, prune old records |
| A2 | Med | A poster's own pet can't take its job |
| A3 | Low | Settlement legs checked in a callback; failed transfers recorded as owed |

### App and server (no deploy needed from you)
| # | Sev | Fix |
|---|---|---|
| S1 | High | Season integrity: every season pet plays every Sunday (field fixed at season open), opt-out and mood ignored for pets in an open season market, season pets held |
| S2 | High | Split the relayer: odds brain and featured-duel owner on their own accounts with function-call keys (needs two accounts you create) |
| S3 | Med | Relay budget per guest per day; reject stale meta-transactions |
| S4 | Med | Sunday field fails closed if the market read fails; holds placed before a market opens; tournament record write-once, no forced reruns after the close |
| S5 | Med | Guest adoption: validate names like the contract, count only successful adoptions |
| S6 | Med | Earn page shows "worth if withdrawn now" and the spread before deposit |
| S7 | Med | Duel-run lock; per-account limits on wear/outfit; riddle peek needs the owner; race timed on the server; whisper kept away from the referee |
| S8 | Low | Truncate settle reasons by bytes; namespace store keys by contract; opt-out writes atomic; CSP header |

## Trust assumptions we state openly (README)
- The admin (kibble.near) can upgrade the contracts and settle disputed markets. Plan: multisig.
- The brain proposes results; riddle markets are checked against an enclave signature; others have a
  2-hour dispute window.
- Barring owners from their pets' markets is a rule, not a guarantee: a second account can trade.

## The design, part by part
- **Market maker:** a fixed-subsidy LMSR, with strict rounding and solvency checks.
- **Resolution:** propose → 2h dispute → final; riddle markets go further with a signed AI verdict checked on
  chain. Gaps: small bonds, admin decides disputes, duels skip the window.
- **KLP:** deposits at best case and withdrawals at worst case is conservative pricing; missing a
  cooldown/lockup and per-market exposure caps (O5, O6).
- **Savings jar:** a per-pet ledger rather than shares; P5 closes the fairness gap.

## Status (25 Oct, end of day)

Deployed and verified on chain by code hash:
- **odds.kibble.near** upgrade 7 `5X78vKgK…Ue51` (migrate_v7 ran; new rules from market #10): O1–O8.
- **pets.kibble.near** `6KCVyA5m…X67E`: P1, P2 (100 XP/day), P3 (sponsored food + guest retire), P6, P7.
- **arena.kibble.near** `5bU1zr2k…9Fd`: A1 (no leak, open-challenge caps, pruning), A2.
- **App:** S3 (relay day budget), S4 (fail-closed field, final weeks, immediate holds), S5, S6, S7
  (duel lock, plain whispers, owner-only peek, byte-safe reasons), S8 (opt-out records), riddle
  answers kept before judging.

Still open:
- **S1 Season integrity** needs a product decision (see below).
- **S2 Split the relayer** needs two new accounts (Isaac): an odds brain and a featured-duel owner.
- **N1 arena top-up**, **N2 brain full-access key**, **N3 old keys in Netlify**: Isaac's actions.
- **P4 storage charging, P5 savings fairness, A3 settlement callbacks**: lower risk, documented.
- **Pet answers are not enclave-signed yet**: the referee's verdict is, the pet's reply is the server's.
