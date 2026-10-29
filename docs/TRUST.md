# What's on chain, what's checked, what you trust

Run `pnpm verify` to check the ✓ rows against NEAR mainnet yourself. It needs no keys or account and is read-only.

**Legend:**
- **Contract** means the contract enforces it; nobody can do otherwise.
- **Signed** means a NEAR AI Cloud enclave signs it and the contract checks the signature.
- **Published** means it's off chain but content-addressed or recomputable, so anyone can check it.
- **Trusted** means you rely on Kibble's server or keys.

## Money

| What | How it's guaranteed | Status |
|---|---|---|
| A pet's bowl belongs to its NFT and moves with it | Contract (pets) | Contract ✓ |
| Only the owner can withdraw, stake, sell or retire a pet | Contract | Contract ✓ |
| Contracts hold at least what they owe (bowls, stakes, escrows, pool) | `owed` / `solvency` views vs balance | Contract ✓ `pnpm verify` |
| Prediction-market prices, fees, payouts and refunds | LMSR in the odds contract | Contract ✓ |
| Backer pool pricing (worst/best case averaged over an hour), 40%/90% exposure caps | Odds contract | Contract ✓ |
| Fee split: half to the pet; the house half shared between backers and Kibble; referrals paid from Kibble's share; 15% of a backer's gain | Odds contract constants | Contract ✓ |
| What a thought costs a pet, and that a thought really ran | Daily cap on chain; the price and the proof of inference come from the server | **Trusted** (being made receipt-bound: the contract will price each thought and record its enclave receipt) |
| Looks bought from a pet's bowl | Brain key, after checking the owner's session | **Trusted** (being moved to owner-signed calls) |
| Tournament prize (0.05 NEAR) | Paid to the server's champion | **Trusted** (being tied to the champion committed on chain) |
| Cross-chain feeds and bets | The 1-Click message (pet, beneficiary, fee) is built by the server | **Trusted** (the message will be shown and checked in the browser) |
| Telegram Stars purchases | Delivered by the shelter account | **Trusted** |

## Results

| What | How it's guaranteed | Status |
|---|---|---|
| Riddle of the day: which riddle | Pools committed at open (Merkle roots); drawn after close with NEAR's block randomness; contract checks the Merkle proof | Contract + Published ✓ `pnpm verify` |
| Riddle of the day: did the pet crack it | Pet answers in a pinned enclave model; referee verdict signed in an enclave; contract checks both | Signed ✓ `pnpm verify` |
| Sunday tournament: riddles, seats, matches, champion | Pools and (from the next odds release) seats drawn on chain; every match's answers and verdict signed and checked; champion from the committed bracket | Signed + Contract ✓ |
| Season standings | Computed by the contract from committed Sundays | Contract ✓ |
| Duel winner | Written by Kibble's brain key | **Trusted** (being moved to signed verdicts, with one pinned model per brain size) |
| Opening odds of a market | Set by the server from published calibration; contract enforces only ranges (2–98%, 5–95% two-way) | **Trusted**, with ranges enforced by the contract |
| Riddle race, streaks, earned looks, XP | Judged by the server; contract caps XP at 100 a day per pet | **Trusted**, within caps |

## Admin powers (odds)

| Power | Limit | Status |
|---|---|---|
| Overturn a result the contract checked (next odds release) | Not possible: the admin can only confirm it or, on a trader's dispute, void it | Contract ✓ |
| Rule on a disputed or paused market that people traded (next odds release) | Must be announced on chain and wait 24 h, and is carried out exactly as announced | Contract ✓ |
| Change the brain or the referee/enclave keys | Waits 1 day in the open; each market keeps the signers it opened with | Contract ✓ |
| Upgrade the contract code | Each contract has one full-access key held by Kibble | **Trusted** (stated plainly; the code hash matches the published release: `pnpm verify`) |

## Pets, memory and AI

| What | How it's guaranteed | Status |
|---|---|---|
| A reply came from a private enclave model | Enclave signature, checked in `/prove` | Signed (checked off chain) |
| The pet's memory wasn't altered | `memory_root` on chain; recompute from `/api/pet/<id>/verify` | Published ✓ (diary events and snapshots are being added, stored on NEAR-native content-addressed storage) |
| The prompt the pet runs on | Prompt blocks on chain; `prompt_root` per thought | Published (being extended to the exact request body, including the model) |

The **Trusted** rows marked "being…" are in progress for the hackathon. This page is updated as each one ships.
