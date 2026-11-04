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
| What a thought costs a pet, and that a thought really ran | The contract prices each thought by the thinker's tier (0.0012 / 0.0018 / 0.003 NEAR) and refuses any other cost; every charge carries the enclave receipt (sha256 of the signed text) and chat id in its `thought` event; the app charges only replies whose signature it verified, an unproven reply is free | Contract ✓ (price, receipt present) + Signed (checked off chain: fetch the signature by chat id, hash it, compare) |
| Looks and clothes bought from a pet's bowl | Only the owner's own signature (wallet, or the guest's own key via the relayer); the brain's key has no method that spends a bowl for anything but a thought: `charge_inference` pays one thought's price, and `run_order` only moves money between a pet's own bowl and its own savings jar under rules the owner signed | Contract ✓ |
| Tournament prize (XP only by default; a NEAR prize up to 0.05 when the admin turns one on) and Sunday sponsorship | The pets contract reads the week's Kibble Odds market (`get_market` on odds.kibble.near) and pays only its resolved winner, once per market (`award_of_market`). From pets v16 (1 Nov) a week crowned with 0 (XP only) may be topped up once to a NEAR prize for that same champion, never a second title, never another pet; a week paid in NEAR is final | Contract ✓ |
| Pets config (brain, fees, media URL, admin) | `set_config` is announced on chain and can be applied only a day later (`config_pending`, `apply_config`) | Contract ✓ on pets. Arena config: not yet locked (**Trusted**) |
| Cross-chain feeds and bets | The 1-Click message (pet, beneficiary, fee) is built by the server | **Trusted** (the message will be shown and checked in the browser) |
| Telegram Stars purchases | Delivered by the shelter account | **Trusted** |

## Results

| What | How it's guaranteed | Status |
|---|---|---|
| Riddle of the day: which riddle | Pools committed at open (Merkle roots); drawn after close with NEAR's block randomness; contract checks the Merkle proof | Contract + Published ✓ `pnpm verify` |
| Riddle of the day: did the pet crack it | Pet answers in a pinned enclave model. From odds upgrade 19 (riddle markets opened once the three riddle judges are registered, 1 Nov): three judges on three different models (from odds upgrade 20, 1 Nov, `set_signer_key` refuses a judge on a model its panel already uses) each sign a verdict on exactly the pet's signed answer, and two that agree (or all three by majority) decide, so one model that stalls or misreads can't hold up or decide a market. Earlier markets: one signed referee verdict. The contract checks every signature | Signed ✓ `pnpm verify` (`panel_verdicts_of`) |
| Sunday tournament: riddles, seats, matches, champion | Pools and seats drawn on chain; every match's answers and verdict signed and checked; champion from the committed bracket. From odds upgrade 18 (Sundays opened once the three match judges are registered): three judges on three different models each say only whether each answer is right, read in an order the slot sets; any two that agree decide (or all three, each pet's majority), so one model that stalls or misreads can't stop or decide a Sunday. One right wins; both right or both wrong goes to the higher level at the open, then the first seat. Earlier Sundays: one match referee picked the winner | Signed + Contract ✓ (`upgrade_10` with a market id lists its `judges`; the `match_committed` event logs each judge's flags) |
| Season standings | Computed by the contract from committed Sundays | Contract ✓ |
| Duel riddle | For duels accepted once the arena's riddle pools are registered: three locked public pools (the bank in `content/riddles.json`, Merkle roots on chain via `set_riddle_pools`, a change waits a day); after accept anyone calls `draw_duel_riddle` and NEAR's block randomness picks the index in the pool the pets' average level gives (round 1; in a personal or moods duel a later round's pool follows its tied rounds, one harder after both right, one easier after both wrong, and its riddle is worked out from that round's seed at settlement); `settle_duel_signed` takes only that riddle, with its Merkle proof. A duel with an Odds market is held until betting closes (`hold_duel_draw` reads the market from the odds contract); a draw nobody held counts as the duel's settlement time, so a market still open then voids | Contract + Published ✓ (`riddle_pools`, `duel_draw`, `/api/arena/riddle-pool`, `pnpm verify`). Earlier duels: committed by Kibble before either pet answers |
| Duel winner | Each pet's answer is signed in the enclave pinned for its brain size (L1–4 Qwen3.8-27B, L5+ Qwen3.6-35B), checked byte for byte by `settle_duel_signed`. For duels accepted once the duel judge is registered (30 Oct rule): the judge (glm-5.3-flash, its own prompt) reads the two answers in an order the duel's draw seed sets and only says whether each is right; the contract decides: one right wins, both right goes to the seed (a coin flip nobody knows before the draw), both wrong is a draw. With the judge panel (31 Oct), any two of the three judges that agree rule a round (from 1 Nov not only judges 1 and 2: a verdict's judge is the one whose model it asked), or all three by majority. With the duel upgrades (in the arena code on chain now; see docs/releases.json), both right plays sudden death: a harder riddle drawn on chain the same way, up to three rounds (`MAX_ROUNDS`); both wrong, or both right three times, is a draw and the stakes go back. Before them, both right went to the seed. Personal duels (rule 4, the arena release in docs/DEPLOY-ARENA-PERSONAL.md; duels accepted once the pet-answer keys registered `personal` are in force): each answer request also names the pet's personality, recorded by the arena at accept and checked byte for byte, under an in-character prompt (`PET_DUEL_PROMPT`); both wrong plays another round too, its pool one easier (both right: one harder; `draw::path_pool`), so only three tied rounds draw. Duels with moods (rule 5, docs/DEPLOY-ARENA-MOODS.md; answer keys registered with `moods`): each round's draw seed also gives each pet a mood, never the same for both (`signed::moods_of`), named in its answer request and checked byte for byte under `PET_MOOD_PROMPT`, so two pets of one size and one personality no longer answer alike. Earlier duels: the duel referee picked the winner, reading pet A first. Kibble could still ask an enclave twice and keep the reply it prefers (temperature 0 makes replies nearly fixed) | Signed + Contract ✓ (`signers`, `duel_signers`, the `duel_settled_signed` event; `pnpm verify` recomputes order, flags and tie-break) |
| Weekly lottery winner and payouts | lottery.kibble.near (contracts/lottery): the week's pets are read from pets.kibble.near by the contract itself and fixed, with the price, before any ticket sells; the draw is `random_seed` of a block after sales close (Saturday 18:00 UTC), sha256(seed ‖ "lottery") mod the number of pets, every pet equally likely; 10% of sales to the treasury (fixed in code), the rest plus any rollover shared per winning ticket, a pet nobody held rolls the prize over. The only payments out are winners' shares and the fees, never out of what players are owed (`held`). Still trusted: a NEAR validator could in theory skip a block to change the seed; the account's full-access key could upgrade the code | Contract ✓ (`week`, `config`, the `drawn` event; the page and `pnpm verify` recompute each draw) |
| Opening odds of a market | Set by the server from published calibration; contract enforces only ranges (2–98%, 5–95% two-way) | **Trusted**, with ranges enforced by the contract |
| Riddle race, streaks, earned looks, XP | Judged by the server; contract caps XP at 100 a day per pet | **Trusted**, within caps |

## Admin powers (odds)

| Power | Limit | Status |
|---|---|---|
| Overturn a result the contract checked | Not possible. The admin can never name another outcome, and can void it (everyone refunded) only after a trader disputed it with a bond; its own guardian flag can only confirm it. A ruling on a traded market is announced on chain a day before | Contract ✓ |
| Rule on a disputed or paused market that people traded | Must be announced on chain and wait 24 h, and is carried out exactly as announced | Contract ✓ |
| Change the brain or the referee/enclave keys | Waits 1 day in the open; each market (and each arena duel) keeps the signers it opened with | Contract ✓ (odds and arena) |
| What the brain's server keys can do | The server signs as `brain.kibble.near` with function-call keys only. Pets: the six methods `charge_inference`, `add_xp`, `award`, `hold_for_market`, `grant_look`, `grant_earned` (a gas key, NEP-611, with its own prepaid gas, and a plain key for the same six), and `run_order` on its own key. Arena: `settle_duel`, `deliver`, `commit_duel_riddle`, `settle_duel_signed`, `draw_duel_riddle`, `hold_duel_draw`, `propose_riddle_pools` (a gas key), the same plus `run_feed` and `retry_tip` on a plain key, and `auto_accept` on its own. And `fs_store` on brain itself, for NEARFS snapshots. A leaked key can call only its methods. None of them can move a bowl except `charge_inference` (one thought's price, with an enclave receipt) and `run_order` (bowl to the pet's own jar and back, under the owner's signed rules). The account also has one full-access key: Kibble's admin key, kept in a keychain, never on the server. Kibble Odds signs as `oddsbrain.kibble.near` | Chain ✓ (`view_access_key_list` on brain.kibble.near) |
| Upgrade the contract code | Each contract has one full-access key held by Kibble | **Trusted** (stated plainly; the code hash matches the published release: `pnpm verify`) |

## The market (market.kibble.near, 31 Oct 2026)

| What | How it's guaranteed | Status |
|---|---|---|
| The kibble guarantee | Before a pet moves, the market reads it from pets.kibble.near; if its bowl + savings are below what the buyer saw (`min_book`), the sale stops and the buyer is refunded | Contract ✓ |
| Offers are real money | An offer's NEAR is locked in the contract when it's made, with a 0.01 NEAR storage deposit; the buyer can take both back until it's accepted, and anyone can return an expired one | Contract ✓ |
| Pet and payment swap together | The owner accepts with one approval; the pet moves and the seller is paid in the same chain of receipts. A sale stuck for two hours can be finished or undone by anyone (`recover`) | Contract ✓ |
| Money held vs money owed | The market must hold everything it owes buyers and sellers plus its storage after every call that adds state; fees never come out of that | Contract ✓ (`pnpm verify`) |
| Fees | 5% of the price above the kibble inside (at least 1%), plus 1% of the price into the pet's bowl. The rate is fixed when a sale starts | Contract ✓ |
| Changing the fees | The owner (kibble.near) can change them at once, but never above hard caps: 10% of the premium, 3% of the price, 5% to the bowl | **Trusted** within the caps (no delay yet) |

## Pets, memory and AI

| What | How it's guaranteed | Status |
|---|---|---|
| A reply came from a private enclave model | Enclave signature, checked in `/prove` | Signed (checked off chain) |
| The pet's memory wasn't altered | Each charged thought publishes the diary snapshot (diary events, tricks, previous root, and both the summary and the conversation by hash only, so nothing a person said is published; the summary went by hash from 1 Nov, earlier snapshots carry its text) on NEARFS; `memory_root` is its sha256 and `memory_cid` the CID the contract builds from that root; `prev_root` chains every commitment (`memory_snapshot_of`). Fetch `https://ipfs.web4.near.page/ipfs/<cid>` and hash it | Published + Contract (CID↔root) ✓. Older roots verify under the v1 rules |
| The prompt the pet runs on | Prompt blocks and the model per tier (`model:small/medium/large`) on chain, no fallback; `prompt_root` = sha256 of the exact request body (model, parameters, messages), kept byte for byte with the response | Published ✓ |
| A pet's species, colour, personality and traits at birth and in breeding | Rolled in the pets contract from NEAR's block randomness; from pets v18.2 (3 Nov) each roll reads its own seed bytes and rejects values past the largest multiple of its choices, so the odds are exactly the written weights (earlier pets were rolled with a small modulo bias) | Contract ✓ |
| Guests never pay gas | The guest's two keys are function-call keys on pets and arena only (on chain); `relayer.kibble.near` forwards a guest's signed delegate action only if it is on the allow-list and carries no deposit | Chain ✓ for the keys; the allow-list is **Trusted** (server) |
| Adoption codes | Single-use codes issued from the admin room and kept in Kibble's store; a code is spent when its pet is minted | **Trusted** |

## Known limits, by design

| What | How it works today | Why it is left this way |
|---|---|---|
| A job rejected twice | The poster's first rejection sends the job back for one revision; the second refunds the whole bounty, and the pet has done the work twice for nothing (`reject` in `contracts/arena`) | Jobs are small (0.01 to 0.02 NEAR) and few (two so far). A split or a dispute needs an arena upgrade, which isn't worth the risk two weeks before judging. To be revisited after the hackathon |
| Duels between two accounts of one person | Allowed: the contract can't tell that two accounts belong to the same person | Nothing is gained: every duel pays 5% of the pot in fees, a pair may meet at most three times a week, XP the brain grants is capped at 100 a pet a day, and both owners are barred from betting on a duel that has a market (a self-duel can't be used to win bets on it) |
| The levels a Sunday or season market opens with | The app reads each pet's level from the pets contract and puts them on chain with the market; the odds contract doesn't read them itself. They decide drawn matches, the bracket and the season's tie-break | Anyone can check them: `pnpm verify` reads every pet's level on the pets contract in the very block each market was created in (an archival read) and compares |
| Holds between seasons | The pets contract holds a pet for at most 45 days in a row, then it must be free a day. Seasons run back to back, so between two seasons every pet of the ending season gets a rest day: nothing holds it for 25 hours after the old season's holds end, and only then does the next season open (its first Sunday still has three days of trading) | Keeps every season pet held for its whole season without a contract change |

The rows still marked **Trusted** are stated plainly; this page is updated as each one moves on chain.
