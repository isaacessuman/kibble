# Kibble Odds: deploying odds.kibble.near (not deployed yet)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Kibble Odds is the prediction and trading feature: share markets on duels and the Sunday tournament. The research and rules are in `docs/ODDS-RESEARCH.md`, the contract in `contracts/odds`, and the app in `apps/web/app/predict`, `apps/web/app/trade`, `lib/odds.ts` and `lib/odds-ops.ts`. The app is already live and shows "opening soon" until the contract below exists.

Everything here is Isaac's to run, with the app's auto mode off: creating an account and deploying both need the keychain.

## What it needs

| Item | Amount | Why |
|---|---|---|
| New account `odds.kibble.near` | 4 NEAR | ~2.9 NEAR of storage for the 290 KB contract, plus room for markets and positions |
| The house pool (`fund`) | 7 NEAR | Funds each market's worst case up front: 0.69 NEAR per duel, 4.16 NEAR per eight-pet Sunday market. Each market's stake returns to the pool when it resolves, less what it lost |
| `kibble.near` (admin) | ~11.5 NEAR before you start | It pays for the account and the pool. It has about 0.2 NEAR today |

## 0. Top up kibble.near

Send about 11.5 NEAR to `kibble.near` from your own wallet.

## 1. Build and compare the hash

```bash
cd "/Users/isaacessuman/Near Hackathon Project/contracts/odds" && cargo near build non-reproducible-wasm
```

```bash
shasum -a 256 "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_odds/kibble_odds.wasm"
```

The build on 24 Oct printed:

```
size        290124 bytes
sha256 hex  f605ceaf0a31152e08c1d279781f9a255ba980496dbc06e3c103fdc96b347086
sha256 bs58 HZNRvXta2Jfc8cNCQHNq2qaH7km33qrxzwp63Pe8Jt3o
```

## 2. Create the account

```bash
near account create-account fund-myself odds.kibble.near '4 NEAR' autogenerate-new-keypair save-to-keychain sign-as kibble.near network-config mainnet sign-with-keychain send
```

## 3. Deploy with its settings

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm with-init-call new json-args '{"config":{"admin":"kibble.near","brain":"relayer.kibble.near","arena":"arena.kibble.near","pets":"pets.kibble.near","wrap_token":"wrap.near"}}' prepaid-gas '30 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

- `admin` (kibble.near) funds the pool and withdraws the treasury.
- `brain` (relayer.kibble.near) opens markets, seals riddles at the bell and names Sunday's champion. The server already holds its key. It cannot move anyone's money, and the contract bars it from trading.
- `arena` is where duel results are read from; `pets` is where the pets' 1% fee share is fed; `wrap_token` is wNEAR, for bets from other chains.

## 4. Fund the pool

```bash
near contract call-function as-transaction odds.kibble.near fund json-args '{}' prepaid-gas '30 Tgas' attached-deposit '7 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## 5. Give the featured duels a second house owner

The arena refuses an account accepting its own challenge, so a featured duel needs house pets on two accounts. This moves Pudding (#4) from players.kibble.near to relayer.kibble.near; the server holds both keys:

```bash
near contract call-function as-transaction pets.kibble.near nft_transfer json-args '{"receiver_id":"relayer.kibble.near","token_id":"4"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as players.kibble.near network-config mainnet sign-with-keychain send
```

Without this step the Sunday market and any market still run; only the two featured duels a day are skipped.

## 6. Check

```bash
near contract call-function as-read-only odds.kibble.near book json-args '{}' network-config mainnet now
```

Expect `pool` at 7 NEAR, nothing reserved, no markets. Then:

- **The site switches by itself:** https://playkibble.com/predict and /trade read the contract within a minute.
- **The hourly check (minute :17) runs it all:**
  - **Featured duels:** six hours before each bell (12:00 and 18:00 UTC) it opens a featured duel and its market.
  - **The bell:** it runs the duel (sealed riddle, no whispers) and settles the market.
  - **Monday:** it opens the Sunday market.
  - **Pets:** it pays each pet its fee share.
- **To try it now:** run the hourly check by hand from the admin page, or ask Claude to.

## Money, in one place

- 2% of every buy and sell: 1% to the odds treasury (`withdraw_treasury`, admin), 1% into the bowl of the pet the trade was about (`pay_pet`, anyone).
- **Worst case for the house:** about 14 NEAR a week (two featured duels a day plus one Sunday market), and usually much less.
- **Break-even:** roughly 1,000 NEAR of weekly volume.
- **Winners and refunds:** winners claim 1 NEAR per share. Voids refund what was put in, fees included, less the 0.002 NEAR storage charge, paid from the traders' own money in that market (pro rata if someone sold at a profit first; see docs/AUDIT-2026-10-24.md).

## Status

Not deployed. Contract tests: 18 (odds), 99 (pets), 31 (arena). App: typecheck clean, 20 web tests, screens checked with the development preview.

## Upgrade 2 (24 Oct): the split

Predict now holds today's quick questions (featured duels, the riddle of the day, Sunday); Trade holds season shares. The contract gains two market kinds, with no migration: existing markets are stored unchanged, and the new kinds are appended to the enum.
- `Riddle { day, pet }`: Yes/No. The brain opens it with the pet's owner barred, seals the riddle at 12:00 UTC (`seal`) and settles it with `resolve_riddle(market_id, cracked)`. The pets' half of the fees goes to that pet.
- `Season { season }`: opened with `create_season_market`, resolved with `resolve_tournament` to the pet with the most Sunday points.

Build: 301,469 bytes, sha256 `285d1d4fb9ae0d18d7ecbe0ef0673dfd3807ae4c3d3fa279074ec67a6e5cd930`. 21 tests.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

The pool needs more for the new markets to be open at the same time:

| Market | Reserved |
|---|---|
| Sunday (8 pets, b = 2) | 4.16 |
| Season 1 (about 12 pets, b = 1) | 2.48 |
| Three riddle markets (b = 1) | 2.08 |
| Two featured duels (b = 1) | 1.39 |

That is about 10.1 NEAR in total, against the 7 funded on 24 Oct, so add 5 NEAR (`fund`, from kibble.near). Until then, the hourly check retries any market the pool cannot fund yet.

## Upgrade 3 (24 Oct): a markets view that stays cheap

`markets` used to price every market ever made before returning a page, so its gas grew with the history until `/api/odds` would fail. Now it walks down from the newest id and prices only the page. The new `unsettled` view lists every market not yet resolved or voided, including ones past their close, so the season market and any late settlement are always found. There is no storage change and no migration. Until this upgrade lands, the app falls back to the old view.

Build: 299,927 bytes, sha256 `4361a64eac02ccc1359e44bb9071010794ba9587665783032038967737e386af`. 22 tests.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

## Upgrade 4 (24 Oct): propose then finalise, fees shaped by the price

From the design review in docs/ODDS-RESEARCH.md section 10:
- **Propose, then finalise.** `resolve_riddle` and `resolve_tournament` (Sunday and season) now *propose* the result. Anyone can `flag(market_id, reason)` with a 0.1 NEAR bond within 2 hours. An unflagged proposal becomes final via `finalize` (anyone; the app calls it every hour). A flagged market is settled by the admin with `settle_flagged(market_id, outcome | null)`; the bond goes back to the flagger if the result changes, and to the treasury otherwise. Duels still settle straight from the arena.
- **Fee curve.** Per share the fee is 0.04 × p × (1 − p), split half house, half pet. On a buy it is priced at the price before the trade; on a sale at its average price.
- **Clarifications.** `clarify(market_id, text)` (brain or admin) adds an add-only note on chain, and trading pauses for 10 minutes. `notes(market_id)` lists them.
- **Claims never expire.** `sweep` is gone.
- **The market view gains** `sealed_hash`, `barred`, `proposal`, `final_at`, `paused_until` and `notes`.

Storage is unchanged: proposals and notes live under new keys, so no migration is needed. 26 tests. Build: 324,007 bytes, sha256 `bf1c9e1c19d3760c7f773975a0da8c9b15e0b45efe4cbbbbdfe7842f733cb6a9`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

To settle a flagged market as the admin (outcome is the index, or null to void):
```bash
near contract call-function as-transaction odds.kibble.near settle_flagged json-args '{"market_id":"<id>","outcome":0}' prepaid-gas '60 Tgas' attached-deposit '0 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

## Upgrade 5 (24 Oct): your fills on chain, buy exact shares

From docs/ODDS-RESEARCH.md section 11 (a per-account trade history and exact-share orders):
- **Every trade is recorded per account**: time, market, outcome, side, shares, NEAR, fee. `fills_of(account_id, from_index?, limit?)` returns them newest first, and the newest 100 are kept per account. This feeds the trade history and CSV export on Predict and Trade.
- **`buy_shares(market_id, outcome, shares, max_cost)`** (payable) buys exactly that many shares. The cost includes the same fee rule as `buy` (0.04 × (1 − p) on the market maker's cost) and any first-position storage. It refuses if the cost exceeds `max_cost`, and returns the attached change. `quote_buy_shares(market_id, outcome, shares, account_id)` prices it.
- Buys now share one booking path, `apply_buy`, and the books are unchanged.

New storage key only, so no migration is needed. 28 tests. Build: 339,339 bytes, sha256 `764d242ae6225b96ec81c227e43ae89a3bd1bfa7ac94753dbba2e61f28a0dc67`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

## Upgrade 6 (hackathon Phase 1): provable riddle results + back the market

Built 25 Oct on branch `claude/unruffled-noether-a57514` (docs/HACKATHON-PLAN.md, Phase 1). One deploy, with a `migrate` init call.

**1a. Provable riddle results.**
- The referee is `z-ai/glm-5.3-flash` (unchanged). Checked live on 25 Oct: NEAR AI Cloud signs its replies inside the enclave (`signature_kind: provider_tee`), EIP-191 secp256k1 over `"<model>:<sha256 request>:<sha256 response>"`, from `0x3b753b4406613c5e70ae640508632b600424fa0c`, which is the model's address in its attestation report (the same on every call).
- `commit_riddle(market_id, riddle_hash)` (brain): the riddle's salted hash, on chain before anyone trades. Markets opened before the upgrade use their first "Riddle committed: sha256 …" note, if it was posted before the close.
- `set_referee_key(address, model, prompt_sha256)` (admin): the enclave key from the attestation report, the model, and the hash of the riddle-market referee prompt (`content/riddles.json` → `market_referee_prompt`). Binding the prompt stops a server from telling the referee what to say.
- `resolve_riddle_signed(market_id, riddle, request_text, response_text, signature, cracked)` (brain, after the close): the contract hashes both texts, recovers the signer with `ecrecover` + `keccak256`, and refuses unless it is the registered key, the request used the registered model and prompt, named this market (`odds.kibble.near:<id>`), and asked exactly the committed riddle (text, answer, accepted list; the reveal must hash to the commitment), and the reply's `"cracked"` matches. Then it proposes as before (2 h challenge window, flags still work). `verdict_of(market_id)` keeps what was checked.
- `resolve_riddle` now refuses. Duel, Sunday and season markets settle as before.
- A riddle market with no commitment can't settle; it voids a day after the close.
- New referee prompt for riddle markets: one reply, `{"cracked":"yes"|"no"}`. The old duel-style call (pet vs "(no reply)") let the referee hand a wrong answer the win "by default"; the app counted that as cracked.
- What still needs trust, said openly: the admin registers the key after checking the attestation report (anyone can re-check it), and the pet's own answer is not yet proven on chain (the next step: the pet's reply is signed by its own model's enclave too).

**1b. Back the market.**
- `deposit()` (payable, at least 1 NEAR) mints pool shares; `withdraw(shares)` burns them and pays only from the free part of the pool. Backers get the house's half of every fee (it now goes to the pool instead of the treasury); pets keep theirs.
- Pricing is fair to whoever stays: while markets are open a deposit is priced at the pool's best case and a withdrawal at its worst case; with nothing open they are the same. A market with an unflagged proposal is valued at that result, so nobody can deposit ahead of a known gain or withdraw ahead of a known loss during the challenge window.
- Views: `pool_info()` (value, value_low, value_high, free, reserved, max_loss_open, open_markets), `backer(account_id)` (shares, share_ppm, deposited, withdrawn, value_now, value, pnl), `quote_deposit(amount)`, `quote_withdraw(shares)`, `open_market_ids()`.
- `fund()` and `withdraw_pool(amount)` still work for the admin and go through the admin's shares.
- `migrate` turns the house's money (free pool + stakes in open markets, about 10.5 NEAR on 25 Oct) into kibble.near's shares, one per yocto, and indexes the open markets. The main state is untouched; the new state lives under new storage keys. Running it twice changes nothing.

51 tests (38 earlier + 13 new; the riddle tests use two real signed verdicts from the enclave in `contracts/odds/src/fixtures/`). Build: 424,930 bytes, sha256 hex `c0d27da5746fe9ab864a376b12ac9686ccf603802532bf5c98f88bcb3d94128f`, bs58 `DyhSMRchdf82R5fpmT5fJVqhyBJ8peRcSqdxJB37DaQv`. Before the deploy the live code was `AxW8J4qww9u6pTfu2Biw8WW94jeeFnjCajKU3Je8erYM`, which is exactly this branch's parent commit built here. The new code is 66.5 KB bigger: about 0.67 NEAR more locked for storage, leaving roughly 0.67 NEAR of headroom.

Order: deploy, then register the referee, then put the app live (merge the branch). Until the app is live the old app's `resolve_riddle` is refused, so riddle markets wait (and void after a day if it takes that long).

```bash
cd "/Users/isaacessuman/Near Hackathon Project/.claude/worktrees/unruffled-noether-a57514" && shasum -a 256 target/near/kibble_odds/kibble_odds.wasm
```

```bash
cd "/Users/isaacessuman/Near Hackathon Project/.claude/worktrees/unruffled-noether-a57514" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm with-init-call migrate json-args '{}' prepaid-gas '100 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction odds.kibble.near set_referee_key json-args '{"address":"0x3b753b4406613c5e70ae640508632b600424fa0c","model":"z-ai/glm-5.3-flash","prompt_sha256":"322648fbb694e43137bc7b9c690bb943419fbb4a70fa0a97caee1e354c5802c3"}' prepaid-gas '30 Tgas' attached-deposit '0 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

Check afterwards (read-only):
```bash
near contract call-function as-read-only odds.kibble.near pool_info json-args '{}' network-config mainnet now
```
```bash
near contract call-function as-read-only odds.kibble.near referee json-args '{}' network-config mainnet now
```

If NEAR AI Cloud restarts the enclave, its key changes: re-check the attestation report and call `set_referee_key` again with the new address.

## Upgrade 12 (26 Oct): participant safety from the markets review

No new storage, no migration. 127 tests (112 earlier + 15 participant scenarios in `src/qa.rs`: buy and sell back, dust exits, buy exact shares, first-trade charges, claims and voids, extreme prices, wNEAR bets, barred and paused accounts, disputes, very large amounts).

- wNEAR / Intents bets: a barred sender (the pet's owner, the brain, the admin) can no longer bet by naming another account as beneficiary; the amount is returned.
- `quote_buy`, `quote_sell`, `quote_buy_shares`: a bad outcome number gives "No such outcome" instead of an index panic.
- `clarify`: refused in the last ten minutes of trading (a note pauses trading for ten minutes, which would leave holders unable to sell before the bell). Notes after the close are fine.
- `void_stale`: a market left `resolving` by a lost callback can be voided a week after its bell without the admin.
- `positions_of`: when an account passes 200 markets, the oldest finished-and-claimed entry is dropped, never a position still waiting to be claimed.

Build: 580,401 bytes, sha256 hex `bbf298908a9ce4187b12c2683b9300c465a4a850510978870080eb202325b6e1`, bs58 `DefnyDk92QWQ5skcvsmtpkJj8Zs6Z4PdBp4bT2CKuFCC`. Live before: `EyCPFMme8vDE1pnkHJ99gUq2881bxqYDxv1ver2QEL51`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

New odds-brain server key (the old one's 3 NEAR allowance runs out around 8–12 Nov; this one adds `release_bond`, so held flag bonds go back to flaggers after 14 days). The private half is in `.env` as `ODDS_BRAIN_KEY_V2` (never printed):

```bash
near account add-key oddsbrain.kibble.near grant-function-call-access --allowance '10 NEAR' --contract-account-id odds.kibble.near --function-names 'clarify,commit_match,commit_riddle,create_duel_market,create_riddle_market,create_season_market,create_tournament_market,finalize,pay_pet,release_bond,resolve_duel,resolve_riddle_signed,resolve_tournament,seal,void_stale' use-manually-provided-public-key ed25519:84CryRHQcwmBP35dPLGZdVB34RPU3nCjzhcPk7d2ZiTn network-config mainnet sign-with-keychain send
```

## Upgrade 12b (27 Oct): Intents refunds, LP unlock time, signer re-pin

No new storage keys, no migration. 130 tests.

- A refused NEAR Intents bet (closed or paused market, barred beneficiary, price moved past `min_shares`) is unwrapped and paid in NEAR to the beneficiary it names. Before, it went back to the sender inside intents.near, which for a 1Click deposit is the solver's account, not the bettor (intents.near's `ft_resolve_withdraw` credits a refund to whoever withdrew). A slippage miss on that path is now refused without a panic, for the same reason.
- `lp_unlock_at(account_id)`: when the account may next deposit and withdraw. The Earn page shows it.
- The last backer out: any value left with no shares against it becomes the house's shares (one per yocto). In practice a backer can't strand value while markets are open (only the free part can be withdrawn), so this guards rounding only.
- `repin_signers(market_id)` (admin, 1 yocto): moves an unsettled market onto the referee and signers in force now, each of which went through its own day-long time lock. For an enclave that restarted with a new key, so its markets can settle instead of voiding. Never an arbitrary key.

Build: 591,382 bytes, sha256 hex `07530aff58daac338991e84e2ef035e28cbb10700cecb986db3d8e923a89cd24`, bs58 `VbJFnSZtbcLV9u8ARFM23qwKCttmZr4gWYGoywBTtCB`. Live before: `DefnyDk92QWQ5skcvsmtpkJj8Zs6Z4PdBp4bT2CKuFCC`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

## Upgrade 13 (27 Oct): fair opening odds and seeded Sunday brackets

Isaac's question: if everyone knows the strongest pet will win, the market is predictable and the first trader gets the favourite cheap (paid for by the house pool). Two halves:

- **Fair contests (app only):** the riddle of the day matches the pet's brain (easy for small, medium for medium, hard for big); featured duels pair pets with the same brain, closest level first; the Sunday bracket is seeded so the strongest meet late.
- **Fair prices (this upgrade):** every `create_*_market` takes optional `prices` (ppm per outcome, each at least 2%, adding up to 100%). The market opens at those odds through a pricing-only tilt (`Key::Tilt`: micro-shares added to `q` when pricing, never held by anyone and never paid), and reserves its true worst case, `b·ln(1/p_min)`. Liabilities, settlement and refunds still use the traders' shares alone. The app (lib/opening-odds.ts) computes the prices from `content/brain-odds.json`, measured by `scripts/calib/brains.calib.ts` with the market referee, and shrinks `b` so a market's stake stays within 1.5× its even-odds stake.
- `create_tournament_market` also takes `order` (a permutation of the field) for a bracket played on chain: round 1 pairs in that order (`signed::next_slot_in`), and the season table is unaffected (it counts wins). Views: `tilt_of(market_id)`, `bracket_order_of(market_id)`.
- No new state layout: two new storage keys. Markets already open are unchanged. The app passes prices only once `tilt_of` answers, so it is safe before and after the deploy.

133 tests (new: opening odds, true worst case, every share paid on any outcome of a tilted market over random trading, bad prices refused, seeded bracket order). Build: 606,537 bytes, sha256 hex `266c6666c5e63248c76488937272564828699aec57f74bed2909199bd70968d1`, bs58 `3azMzsJC14Gdsxn52yyHZmDYfQQdkLzNWRg42tJwpXTW`. Live before: `VbJFnSZtbcLV9u8ARFM23qwKCttmZr4gWYGoywBTtCB`.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

## Upgrade 17 (31 Oct): duels that can end in a draw

Upgrades 14–16c are recorded in `docs/releases.json` (live: 16c, `9DUXxDLs5H2hfkYPzZVaAAaJDu3t7XmUpcs5QFAzgyXE`, built at `4a9e1ca`). This one builds on 16c.

A duel market can now be opened like a football match: Pet A / Draw / Pet B.

- `create_duel_market(duel_id, pet_a, pet_b, close_at, b, barred, prices, draw)`: the new last argument `draw: Option<bool>`. With `draw: true` the outcomes are `[pet_a, pet_b, "draw"]` (draw is index 2), the question reads "Who wins duel #N: A, B, or is it a draw?", and `prices` (if given) has three entries, each at least 5%, adding up to 100%. Without it (or `false`) the market is two-way as before, and an arena draw still voids it.
- Settling: the arena's `winner: "Draw"` (any case) on a three-outcome market resolves it to index 2 (`"resolved: a draw"`). Every void path is unchanged: no such duel, cancelled, other pets, a riddle other than the sealed one, no seal a day after the bell, settled before the close, a winner that is none of A / B / Draw.
- `"draw"` is accepted only as the third outcome of a duel market; as a pet anywhere else it is refused ("Bad pet id").
- Fees taken on the draw outcome are shared by the duel's two pets (the odd yocto to pet A), since there is no pet called "draw".
- `duel_draw_outcome() -> bool` (view): true. The app checks it before sending `draw`; 16c has no such method, and its `create_duel_market` would reject the extra argument.
- No new storage, no migration. Markets already open are unchanged. Even odds over three outcomes stake `b·ln 3` (two-way: `b·ln 2`), so the app should shrink `b` for draw markets if it wants the same stake.

163 tests (6 new, `u17_*`: a draw market opens and trades on all three outcomes; prices need three entries of 5% or more; "draw" only as a duel's third outcome; an arena draw pays the draw's backers and splits its fees; A and B wins still pay on a draw market; every void path still voids a draw market).

Build of commit `9715be2`: **non-reproducible** (Docker's disk was damaged when the Mac ran out of space on 31 Oct, so `cargo near build reproducible-wasm` could not run): 662,711 bytes, sha256 hex `a1bdf3e87183bc61d80fbb28b8c7c8ecdca60787a83fb75f6927b9dc9b93b5e0`, bs58 `BtNdoZ6exeWmmg38Zzc34ZE9YwyzBkkmciMMEfmiJCtF`. Before deploying, restart Docker Desktop and build reproducibly from a fresh clone, and deploy and record that hash instead:

```bash
git clone "/Users/isaacessuman/Near Hackathon Project" /tmp/kibble-draw && cd /tmp/kibble-draw && git checkout 9715be2b0f4322754477f9822e2c240b05564c00 && cd contracts/odds && cargo near build reproducible-wasm
```

```bash
cd /tmp/kibble-draw && near contract deploy odds.kibble.near use-file target/near/kibble_odds/kibble_odds.wasm without-init-call network-config mainnet sign-with-keychain send
```

Then update `docs/releases.json` (odds: "upgrade 17", the reproducible hash, `build … at 9715be2…`), and check `near contract call-function as-read-only odds.kibble.near duel_draw_outcome json-args {} network-config mainnet now` answers `true`.
