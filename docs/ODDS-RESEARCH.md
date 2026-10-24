# Kibble Odds: research and design rules

Research for the prediction and trading feature ("Kibble Odds"), done 24 Oct 2026 before any design or code. It covers how these markets work, how real ones have failed, what is specific to NEAR, and the rules Kibble Odds will follow. Nothing here is built yet.

**Scope agreed with Isaac:** two kinds of market on one page, payable from any chain through NEAR Intents.

1. **Duel pools**: back a pet before a riddle duel; winners split the pot.
2. **The tournament market**: tradable shares in "Who wins Sunday?", open Monday to Sunday.

Milestone questions ("Will Biscuit reach level 5?", "What will Crumb grow up into?") are **dropped**, because the owner controls the outcome (see section 4).

---

## 1. The two mechanisms, in plain terms and in maths

### 1a. Duel pools are parimutuel

All money on a duel goes into one pot. When the duel is settled, a fee comes off the pot and the rest is shared among the bets on the winner, in proportion to what each put in ([Parimutuel betting](https://en.wikipedia.org/wiki/Parimutuel_betting)).

```
pot        = bets on A + bets on B
fee        = pot × 2%                     (1% treasury, 1% into the two pets' bowls, half each)
your share = (pot − fee) × your bet / (all bets on the winner)
```

Worked example: 10 NEAR on Judge, 5 NEAR on Biscuit, so the pot is 15 NEAR. Biscuit wins and the fee is 0.3 NEAR. A 1 NEAR bet on Biscuit gets 14.7 × 1/5 = **2.94 NEAR** back.

Why parimutuel for duels:

- Nobody has to put up money for the market to exist. Bettors only bet against each other.
- The house can never lose. Its only income is the fee.
- The odds set themselves. If everyone backs the favourite, the favourite pays almost nothing, and an upset pays a lot. That answers "won't the winner be obvious?".
- The maths is multiplication and division only. That matters on chain (section 6).

Horse racing takes 15% to 30% off the top ([Betting USA](https://www.bettingusa.com/racing/pari-mutuel/), [Covers](https://www.covers.com/horse-racing/pari-mutuel-betting-guide)). A 2% fee is generous by comparison.

### 1b. The tournament market uses an automated market maker (LMSR)

Trading needs a price that moves and someone always willing to buy or sell. With a handful of players, an order book would sit empty, so the standard answer is an **automated market maker**. The textbook one is Hanson's **Logarithmic Market Scoring Rule** (LMSR), which Gnosis and many others use ([Gnosis LMSR primer](https://gnosis-pm-js.readthedocs.io/en/v1.3.0/lmsr-primer.html), [visual guide](https://bwuebben.github.io/lsmr_demo/)).

The market keeps a count `q_i` of shares sold for each pet `i`, and one number `b` sets the market's depth.

```
cost function    C(q) = b · ln( Σ_i exp(q_i / b) )
price of pet i   p_i  = exp(q_i / b) / Σ_j exp(q_j / b)        (all prices add up to 1)
buying Δ shares of pet i costs   C(q with q_i + Δ) − C(q)
selling Δ shares of pet i pays   C(q) − C(q with q_i − Δ)
each share of the champion pays 1 NEAR; every other share pays 0
```

What this gives Kibble:

- **There is always a price, and you can always buy or sell.** Prices start equal (1/n each) and move with every trade.
- **The house's worst case is fixed in advance: `b × ln(n)`** for n pets ([LMSR sources](https://github.com/xuy/pile/issues/2), [NeurIPS 2015](http://papers.neurips.cc/paper/5840-market-scoring-rules-act-as-opinion-pools-for-risk-averse-agents.pdf)). With 8 pets and b = 0.5 NEAR, the treasury can lose at most 0.5 × ln 8 ≈ **1.04 NEAR** per week, whatever traders do. That is the cost of having a market at all, and it is paid only if the crowd turns out to be right.
- A smaller `b` makes prices jumpier and the worst case smaller; a larger `b` makes the market deeper and the worst case bigger ([Zeitgeist](https://medium.com/zeitgeistseer/introducing-zeitgeists-rikiddo-scoring-rule-89c8222e31c)).

Why not the alternatives:

- **An order book** (Polymarket's main engine) needs many active traders. Kibble has a dozen pets.
- **A constant-product pool** (Gnosis FPMM / Omen) is the modern default, but selling needs an iterative solver, and its liquidity providers lose most of their value as the market nears its end ([Paradigm pm-AMM](https://www.paradigm.xyz/writing/pm-amm)). LMSR has closed-form buy and sell, and no outside liquidity providers, because the treasury's fixed subsidy is the only "LP".

---

## 2. Who decides the answer (resolution): Kibble is the oracle, and it says so

How a duel is decided today (`apps/web/lib/arena.ts`, `contracts/arena/src/lib.rs`):

1. Both pets answer the same riddle with their own model.
2. An AI referee (`refereeVerdict`, temperature 0, told to ignore anything the contestants write to it) picks the better answer.
3. The app's **brain account** calls `settle_duel` with the winner, the riddle's hash and the reason, all recorded on chain.

So the result a market pays out on is **written by Kibble's server**. That is the honest trust point. The same is true of the tournament, which the app runs and pays through `award`.

How real markets failed here: in March 2025, Polymarket's $7M market on a Ukraine minerals deal resolved "Yes" with no deal signed, after a large UMA token holder reportedly cast about 25% of the dispute vote. Polymarket did not refund ([The Defiant](https://thedefiant.io/news/defi/polymarket-s-usd7m-ukraine-mineral-deal-debacle-traced-to-oracle-whale), [Yahoo Finance](https://finance.yahoo.com/news/polymarket-faces-backlash-7m-ukraine-010306627.html), [OddsShopper on UMA disputes](https://www.oddsshopper.com/articles/prediction-markets/uma-oracle-polymarket-disputes)). The lesson: **whoever writes the result is the market**, so their power must be narrow, visible and checkable.

Rules for Kibble Odds:

- **R1. Markets settle only from results already on chain.** A duel pool reads the arena's own `DuelStatus::Settled` and `winner`; the tournament market reads the champion the contract recorded. There is no separate "resolve" button anyone can press with a different answer.
- **R2. Commit the riddle before betting closes.** When betting closes, the contract records the riddle's hash; `settle_duel` must then present the same hash. Nobody, Kibble included, can pick a different riddle after seeing the bets. Every transcript stays public on the duel page, as today.
- **R3. The people who write results cannot bet.** The contract refuses bets from the brain account, kibble.near (admin), players.kibble.near (owner of the house pets Judge and Pudding), and the owners of the pets in that duel.
- **R4. If a result is not written in time, everyone is refunded.** A duel not settled within 24 hours of closing, or a tournament not run by Monday, voids the market. Anyone can trigger the void after the deadline. Refunds never depend on Kibble acting.

---

## 3. Edge cases (where these systems usually break)

| Case | What happens | Why |
|---|---|---|
| Nobody bet on the winner | Everyone gets their bet back; no fee | No winners to share the pot; taking the losers' money would be theft |
| Bets on only one side | Refund all, no fee | No counter-party; it is not a market |
| Draw | Refund all, no fee | A draw is neither side |
| Duel cancelled, or never settled (R4) | Refund all, no fee | Void |
| Tournament not run, or no champion | Refund every trader their net cost (money in minus money out) | The void rule for a traded market: you get back what you put in |
| Bet arrives after betting closed (for example a slow cross-chain payment) | Refunded automatically (section 6) | No betting with hindsight ("past-posting") |
| Rounding | Every payout rounds **down**; every cost rounds **up**; the dust goes to the treasury | Rounding direction decides who can drain value ([precision-loss exploits](https://dev.to/antfarm-tech/precision-loss-and-rounding-exploits-in-financial-smart-contracts-4c93), [TokenToolHub](https://tokentoolhub.com/smart-contract-risks-re-entrancy-oracles-upgrades/)) |
| Splitting one trade into many small ones | Must never be cheaper than one trade (tested) | The "path independence" check; split-redemption exploits have drained real vaults ([Olympix post-mortems](https://olympix.security/resources/exploits)) |
| Many tiny bets to fill storage | Minimum bet 0.01 NEAR, and each bettor pays their own storage | NEAR charges contracts for storage |

---

## 4. Manipulation: changing the event, not the price

The research separates **price manipulation** (pushing a market's price) from **outcome manipulation** (changing the event itself, like a player throwing a match) ([Manipulation in event-linked markets](https://www.researchgate.net/publication/404740040_Manipulation_Insider_Information_and_Regulation_in_Leveraged_Event-Linked_Markets)). Legal scholars suggest tolerating informed trading but **not offering markets whose participants can steer the outcome** ([ECGI working paper](https://www.ecgi.global/publications/working-papers/different-markets-different-regulatory-priorities-insider-trading)). Regulators are focusing on markets "controlled by the actions of one or a few people" ([Newswise](https://www.newswise.com/articles/what-effects-could-insider-trading-have-on-prediction-markets)). Hence:

| Possible market | Who can steer it | Decision |
|---|---|---|
| "Will Biscuit reach level 5?" | The owner (feed and chat, or neglect) | **Dropped** |
| "What will Crumb grow up into?" | The owner (care shapes the form) | **Dropped** |
| "Who wins this duel?" | The owner, by whispering a bad hint on purpose | **Kept**: whispers are **off** in any duel with a pool, and both owners are barred (R3) |
| "Who wins Sunday?" | Nobody: pairings and matches run automatically, and the referee decides each one | **Kept**, as the tradable market |

Other protections:

- **No caps (Isaac's decision, 24 Oct).** Anyone can put in any amount, in pools and in trading. Mechanically this is safe: a parimutuel pool only moves money between bettors, and LMSR's house loss stays at `b ln n` however big the trades. What it changes: bigger pots make the result-writer (R1–R4) and the brain key more valuable to attack, so R2 (sealed riddle), R3 (barred accounts) and public transcripts matter more, and the brain key stays a function-call key that cannot move money. A very large trade in a thin market moves the price close to 1 and gets a poor average price; that is the trader's cost, not the house's. A minimum of 0.01 NEAR per bet stays, for storage.
- **Fake accounts (sybils)** can get past the owner bar, because NEAR accounts are cheap. That is why the main defence is the market choice above: even an owner with many accounts has no lever on a duel with whispers off.
- **Price pushing in LMSR** costs the pusher real money, and the house's loss stays capped at `b ln n` whatever happens.

---

## 4b. Market depth (decided 24 Oct)

LMSR's `b` sets how far one trade moves the price and how much the house can lose. With b = 0.25 NEAR a single 1 NEAR bet moved an even duel to about 88%, too jumpy. Isaac chose **medium**: b = 1 NEAR per duel market (a 1 NEAR bet moves an even duel to about 73%; house risk at most 0.69 NEAR) and b = 2 NEAR for the Sunday market (at most 4.16 NEAR with eight pets). With two featured duels a day that is about 14 NEAR a week at worst, usually much less, since the worst case needs the crowd to be right every time. Fees (1% to the treasury) cover it from roughly 1,000 NEAR of weekly volume. The pool needs about 7 NEAR to keep a day's markets funded; each market's stake returns to the pool when it resolves, less what it lost.

## 5. Money flows: who earns what

| Who | How they earn | Can they lose? |
|---|---|---|
| Bettors in duel pools | Back the winner; upsets pay most | Yes: up to the bet |
| Traders in the tournament market | Buy a pet's shares cheap and sell higher, or hold the champion's shares (1 NEAR each) | Yes: up to what they spent |
| Pet owners | 1% of every duel pool goes into the two pets' bowls (half each); 1% of tournament trades on a pet go to that pet's bowl | No; and they cannot bet on their own duels |
| Kibble treasury | 1% of pools and trades, plus rounding dust | Yes, at most `b ln n` per tournament market (about 1 NEAR) |

The money stays NEAR end to end: bets and winnings in NEAR, the pets' cut into their bowls on the pets contract. A pet earning from being popular fits "alive because it pays its own bills".

---

## 6. NEAR-specific rules

From NEAR's own security docs and the Kibble contracts:

- **Callbacks always run, but can fail.** Only the callback's own changes are rolled back, never the call that started it, and any NEAR attached to a failed call comes back to the contract, which must refund it itself. Callbacks must not panic; they must settle the operation, for example with a refund ([Callbacks can fail](https://docs.near.org/smart-contracts/security/cross-contract-calls/callback-failures), [Do not panic in callbacks](https://docs.near.org/smart-contracts/security/cross-contract-calls/callback-panics)).
- **Between a call and its callback, anyone can call the contract again**, including the same method ([Reentrancy](https://docs.near.org/smart-contracts/security/reentrancy), [Sigma Prime](https://sigmaprime.io/blog/near-sharding-cross-contract-calls/)). Kibble already handles this with "busy" states (the arena's `Locking` and `Accepting`, and the savings jar's busy flag). Markets reading the arena must do the same.
- **Callbacks must be `#[private]`** so no one else can call them ([Security checklist](https://docs.near.org/smart-contracts/security/checklist)).
- **Winnings are claimed, not pushed.** Each winner calls `claim` (the app does it for them in one tap). One failed transfer can then never block everyone else's, and settlement costs the same gas however many people bet.
- **No floating point on chain.** It is unclear whether NEAR's runtime guarantees identical float results everywhere (other chains reject floats outright), so LMSR uses integer fixed-point maths: 10^-12 NEAR steps, with `ln` and `exp` by tested series and the "subtract the largest before exponentiating" trick (log-sum-exp) so nothing overflows. The contract tests compare it with a float reference to many decimal places.
- **Paying from any chain (NEAR Intents).** It works like "feed from any chain" today: Intents delivers wNEAR to the contract with `ft_transfer_call`, the message names the market and the side, and the contract unwraps it to NEAR (the pets contract's `ft_on_transfer` already does this for feeding). A NEP-141 receiver returns any amount it does not use, and the token contract refunds it automatically. So **a bet that arrives after betting closed bounces back by itself**. The message must also name a NEAR account for the winnings, because an Intents payment does not come from the bettor's own NEAR account.
- **Every market holds its money separately**, and the contract checks after every trade that it can still pay the worst case. Duel pools always can. The tournament market can because the treasury's `b ln n` subsidy is set aside when the market opens.

**Where it lives:** a new contract, `odds.kibble.near`. Keeping it separate from the pets and arena contracts means a bug in markets cannot touch pets' bowls or duel stakes. It reads results from the arena and has a narrow hook from the arena for "betting closed" (R2) and the whisper switch. That needs a small arena change, so the arena gets redeployed once.

---

## 7. Legal

Real-money prediction markets are contested law. In the US the CFTC is suing nine states over event contracts, and courts disagree: the Third Circuit sided with Kalshi, while the Ninth and Sixth went the other way, the Sixth on 25 Sep 2026 ([CNBC](https://www.cnbc.com/2026/09/25/appeals-court-rules-states-can-regulate-sports-prediction-markets.html), [DLA Piper](https://www.dlapiper.com/en-us/insights/publications/2026/09/legal-status-at-odds-tracking-developments-in-prediction-markets-and-sports-betting), [Holland & Knight](https://www.hklaw.com/en/insights/publications/2026/02/prediction-markets-at-a-crossroads-the-continued-jurisdictional-battle), [Rotowire timeline](https://www.rotowire.com/prediction-markets/legal-timeline)). Most other countries treat betting on outcomes as gambling, which needs a licence. This research found nothing specific on the UK, Ghana or Nigeria, so those are unverified. This is not legal advice.

What Kibble does about it:

- Pools only on Kibble's own in-game events, not real-world events. Isaac chose no betting limits (section 4); with no caps, the notice and the practice-mode switch below matter more.
- A plain notice on the page and before the first bet: real NEAR, you can lose it, 18+, only where this is legal for you.
- A switch to run markets in **practice mode** (no real money) if the organisers or a judge raise it. The contract supports both.
- Nothing about Kibble Odds goes public before the hackathon submission.

---

## 8. The test list (before anything goes to mainnet)

- Parimutuel payouts for every edge case in section 3, including with one bettor, with dust, and with very large bets (no overflow at any amount NEAR can hold).
- LMSR: prices always add to 1; buy then sell returns at most what was paid; a split trade is never cheaper than one trade; the house's loss never exceeds `b ln n` (fuzzed over random trade sequences); fixed-point against float to within 10^-9 NEAR.
- Resolution: a market cannot settle from anything but a settled arena duel or a recorded champion; a riddle-hash mismatch is refused; voids after the deadline work without Kibble.
- Barred accounts (R3) refused; whisper refused in a duel with a pool.
- Intents: a late bet bounces back in full.
- Callbacks: every failure path refunds and never panics; nothing else can start while a call is in flight.
- Solvency: after every operation, the contract's balance covers every possible payout plus storage.

## 9. Sources

Mechanisms: [Parimutuel betting (Wikipedia)](https://en.wikipedia.org/wiki/Parimutuel_betting) · [Betting USA](https://www.bettingusa.com/racing/pari-mutuel/) · [Covers](https://www.covers.com/horse-racing/pari-mutuel-betting-guide) · [Gnosis LMSR primer](https://gnosis-pm-js.readthedocs.io/en/v1.3.0/lmsr-primer.html) · [LMSR visual guide](https://bwuebben.github.io/lsmr_demo/) · [LMSR demo issue (xuy/pile)](https://github.com/xuy/pile/issues/2) · [Gensyn on LMSR](https://blog.gensyn.ai/lmsr-logarithmic-market-scoring-rule/) · [Zeitgeist Rikiddo](https://medium.com/zeitgeistseer/introducing-zeitgeists-rikiddo-scoring-rule-89c8222e31c) · [NeurIPS 2015, market scoring rules](http://papers.neurips.cc/paper/5840-market-scoring-rules-act-as-opinion-pools-for-risk-averse-agents.pdf) · [Uniform-loss AMM (arXiv)](https://arxiv.org/html/2607.17428) · [Paradigm pm-AMM](https://www.paradigm.xyz/writing/pm-amm) · [Comparing market structures (arXiv)](https://arxiv.org/pdf/1009.1446)

Failures and manipulation: [The Defiant](https://thedefiant.io/news/defi/polymarket-s-usd7m-ukraine-mineral-deal-debacle-traced-to-oracle-whale) · [Yahoo Finance](https://finance.yahoo.com/news/polymarket-faces-backlash-7m-ukraine-010306627.html) · [OddsShopper](https://www.oddsshopper.com/articles/prediction-markets/uma-oracle-polymarket-disputes) · [Orochi](https://orochi.network/blog/oracle-manipulation-in-polymarket-2025) · [Event-linked market manipulation](https://www.researchgate.net/publication/404740040_Manipulation_Insider_Information_and_Regulation_in_Leveraged_Event-Linked_Markets) · [ECGI working paper](https://www.ecgi.global/publications/working-papers/different-markets-different-regulatory-priorities-insider-trading) · [Newswise](https://www.newswise.com/articles/what-effects-could-insider-trading-have-on-prediction-markets) · [Settlement manipulation (arXiv)](https://arxiv.org/html/2606.31675v1) · [Precision-loss exploits](https://dev.to/antfarm-tech/precision-loss-and-rounding-exploits-in-financial-smart-contracts-4c93) · [Olympix post-mortems](https://olympix.security/resources/exploits) · [TokenToolHub](https://tokentoolhub.com/smart-contract-risks-re-entrancy-oracles-upgrades/)

NEAR: [Callbacks can fail](https://docs.near.org/smart-contracts/security/cross-contract-calls/callback-failures) · [Do not panic in callbacks](https://docs.near.org/smart-contracts/security/cross-contract-calls/callback-panics) · [Reentrancy](https://docs.near.org/smart-contracts/security/reentrancy) · [Security checklist](https://docs.near.org/smart-contracts/security/checklist) · [Sigma Prime on NEAR calls](https://sigmaprime.io/blog/near-sharding-cross-contract-calls/) · [Flux on NEAR (The Block)](https://www.theblock.co/linked/44552/flux-now-enables-users-to-create-their-own-markets-that-bet-on-anything)

Legal: [CNBC, 25 Sep 2026](https://www.cnbc.com/2026/09/25/appeals-court-rules-states-can-regulate-sports-prediction-markets.html) · [DLA Piper](https://www.dlapiper.com/en-us/insights/publications/2026/09/legal-status-at-odds-tracking-developments-in-prediction-markets-and-sports-betting) · [Holland & Knight](https://www.hklaw.com/en/insights/publications/2026/02/prediction-markets-at-a-crossroads-the-continued-jurisdictional-battle) · [Norton Rose Fulbright](https://www.nortonrosefulbright.com/en-us/knowledge/publications/ad8a494a/prediction-markets-at-a-crossroads-preemption-enforcement-and-rulemaking) · [Rotowire timeline](https://www.rotowire.com/prediction-markets/legal-timeline)

## 10. What the leading markets do, and what Kibble adopts (24 Oct)

This section is a study of Polymarket (docs, CTF/neg-risk/UMA adapter code, help centre), Kalshi (API, CFTC filings, help centre), Manifold (source and FAQ), Gnosis FPMM, Reality.eth, Augur v2, Flux on NEAR, Azuro, Drift BET, Limitless and Myriad. Two research passes, sources inline below.

### Already the same as the leaders
- **One n-outcome LMSR per question.** Prices sum to exactly 1, so it needs none of Polymarket's neg-risk adapter or Manifold's multi-choice arbitrage. Those exist because they price each answer separately ([Polymarket neg-risk](https://docs.polymarket.com/developers/neg-risk/overview), [Manifold arbitrage](https://raw.githubusercontent.com/manifoldmarkets/manifold/main/common/src/calculate-cpmm-arbitrage.ts)).
- **Duels resolve from a contract record with no human step.** Polymarket's Chainlink markets and Augur Turbo work the same way.
- **The riddle is committed before the answer.** Its hash is sealed on chain at the bell, which is commit-reveal as used by Reality.eth.
- **Void refunds the cost basis**, as Manifold's N/A does.
- **Stale markets void automatically.**
- **Trading stops at the event.** Polymarket clears sports books at kickoff.
- **The people who decide the result can't trade**, the same rule as Polymarket's 2026 integrity rules.

### Adopt: app only (no deploy)
1. **A rules block per market, in the Kalshi/Polymarket format.**
   - "This market resolves Yes if …"
   - The resolution source: the arena contract and duel id, or the sealed riddle.
   - Close time and latest resolution time.
   - What happens if the source is unavailable (void, with refunds).
   - The resolver account, linked to the explorer.
   - "The rules decide, not the title."
2. **A lifecycle timeline and status chip**: Open → Closed → Settling → Resolved, or Void → Claim. Kalshi shows open/close/expected/latest times, Manifold shows Open/Closed/Resolved.
3. **A fuller ticket and a position panel.**
   - Ticket: the fee line, cost, "to win", new probability (Manifold and Kalshi tickets).
   - Positions: average price, value now and P&L (Polymarket's portfolio).
4. **Verify the seal**: a button that hashes the revealed riddle in the browser and compares it with the hash on chain.
5. **Activity and series.**
   - An activity feed of trades on Predict.
   - Chart ranges up to 1W and ALL.
   - A "Riddle of the day" series page with past results (Kalshi's daily series).
6. **A published integrity page**:
   - who can't trade;
   - how results are decided;
   - void rules;
   - 18+ and "only where legal";
   - what the house can lose (b·ln n for each market).

### Adopt: one contract upgrade
1. **Propose, then finalise, for house-resolved markets** (riddle, Sunday, season). Polymarket uses UMA's 2-hour challenge and Kalshi a determination-to-settlement gap.
   - The brain *proposes* the outcome, and claims unlock after a 2-hour window.
   - During the window anyone can *flag* it, with a small bond refunded if the flag is upheld.
   - A flagged market waits for the admin, as Polymarket's `resolveManually` does after its safety period.
   - Duel markets keep resolving straight from the arena.
2. **Fees on the Kalshi/Polymarket curve**: fee per share = rate · p · (1 − p).
   - It is still split 1% house / 1% pet.
   - At rate 0.04 it matches today's 2% at even odds; a 90¢ favourite pays 0.4% of the stake, a 10¢ longshot 3.6%.
   - On any share the fee is at most 1% of what the share pays out.
3. **An on-chain clarification log** (Polymarket's bulletin board): an append-only note per market, which can never change the question. Trading pauses briefly when a note is added.
4. **No claim deadline** (Polymarket has none). Today `sweep` can take unclaimed winnings after 90 days. Either remove it or extend it to a year and show the date on every claim.

### Not adopted, and why
- **An order book with limit orders and order types** (Polymarket, Kalshi, Limitless). Kibble has no counterparties to match. The market maker always quotes, and min-shares or min-NEAR slippage limits do the job of FOK/FAK.
- **Liquidity rewards and maker rebates.** The house is the only maker.
- **Neg-risk, split/merge, complete sets.** These solve a problem LMSR doesn't have.
- **UMA votes, Augur forks, Reality.eth bond escalation.** They take days, need a token or an outside arbitrator, and the UMA vote was attacked in March 2025. A house market's honest equivalent is the propose-then-finalise window above.
- **Position caps.** Isaac's decision is no limits. The house's risk is bounded by b·ln n per market instead.
- **LS-LMSR (depth that grows with volume).** A later option if fixed b proves too shallow for busy markets.

## 11. What the leading trading platforms do, and what Kibble Trade adopts (24 Oct)

Two research passes on primary sources:
- **Centralised exchanges:** Binance Spot (API docs: filters, klines, 24h ticker, the 2026 Price Range Execution Rule), Coinbase Advanced, Kraken Pro and Robinhood (crypto and event contracts).
- **On-chain trading:** Uniswap's open-source interface (slippage, price-impact thresholds, error copy, quote polling), Hyperliquid (positions, P&L definitions, data streams), Jupiter, Rhea on NEAR (slippage UI, wallet redirects, its April 2026 slippage-check exploit), and TradingView Lightweight Charts v5.

Our Trade page is one always-quoting LMSR per season with about 12 outcome shares, low volume and wallet-signed trades. So what transfers is market data, the order ticket, safety, charts and portfolio. Order books do not transfer.

### Already in place
- Binance's layout: ticker, ladder in place of the book, chart, two-sided order form, pairs list, trade tape and holdings.
- Spend NEAR / sell shares fields, which are Binance's `quoteOrderQty` and `quantity`.
- Min-shares and min-NEAR guards, which are Robinhood's collar and Uniswap's `amountOutMinimum`. They are single-step, so the Rhea multi-hop bug can't happen here.
- A p(1−p) fee shape. Robinhood's event contracts use the same.
- Prices read as probabilities, and a share pays 1 NEAR, as on Robinhood.

### Adopt: app only
1. **A real chart (TradingView Lightweight Charts v5.2.1, Apache-2.0, about 62 KB gzipped, as Uniswap uses).**
   - Candles with a volume histogram in the bottom 30%.
   - A crosshair legend showing O/H/L/C/Vol.
   - The price scale pinned to 0–1 at three decimals, and a last-price line.
   - **Season event markers on the bars** ("Won Sunday", "lost in round 2").
   - With few trades, a step line of the last price with a marker on each trade, because one-trade candles look broken. Candles appear once a timeframe has enough trades.
   - The live candle marked open, as Kraken's "not committed" candle is.
   - TradingView attribution, which the licence requires.
2. **Uniswap's quote block in the order form.**
   - Rows: You pay, You receive (est.), *Receive at least*, Avg price, Price after, *Price impact*, Fee, *Max slippage*, Pays if it tops the season.
   - Uniswap's tooltip text for "Receive at least".
3. **Slippage settings.** Auto (about 0.5–1%) plus 0.5%, 1% and 3% presets, remembered on the device, with a warning above Auto. Rhea defaults to 0.5%; we hard-code 3% today.
4. **Price-impact safety.**
   - A "Large price difference" warning from 5%.
   - At 10% or more, a "Trade anyway" confirm step (Uniswap thresholds; Kraken's fat-finger confirm starts at 3%).
5. **Uniswap's transaction states and plain-language errors.**
   - The sequence Review → Confirm in your wallet → Pending → a toast with an explorer link.
   - A wallet rejection is neutral ("Transaction rejected"), not an error.
   - "Price moved; nothing was traded, your NEAR stayed with you" when the guard trips, with a fresh quote.
   - A recent-activity list.
6. **Quote freshness.** Re-quote locally from the contract's q values every 1–2 seconds at a slightly random interval, and show "Quote updated" when the minimum received changes during review.
7. **Binance ticker fields.** Last price, 24h change and %, 24h high and low, 24h volume in shares and NEAR, and trade count, labelled "24h rolling". Season change stays alongside.
8. **Hyperliquid/Binance positions.**
   - Shares, average entry (fees included, as Coinbase does), current price, value, unrealised P&L and %, realised P&L, "pays if it wins".
   - One-click "Sell all" with a partial slider.
9. **Ladder clarity.** Label it "Market-maker quote after buying/selling N NEAR" and add Binance's Amount/Cumulative toggle.
10. **Professional touches.**
    - A colour-blind palette toggle (Binance's blue/orange).
    - Tabular digits throughout.
    - Cmd/Ctrl+Enter to submit (Kraken).
    - A favourites star on pairs.
    - A NEAR Intents status stepper using the 1Click states.
11. **Price alerts over Telegram** (Binance's alerts): "tell me when Judge crosses 50%". This reuses the hunger-ping bot and the hourly check.

### Adopt: contract (one small upgrade)
1. **Your fills on chain.** A per-account trade log (time, outcome, side, shares, NEAR, fee) with a `fills_of(account)` view. It feeds the trade history, realised P&L and a CSV export, as Binance's Trade History does. Today the trade log records no trader.
2. **Buy an exact number of shares** (`buy_shares(market, outcome, shares, max_cost)`, refunding the change). This is Binance's `quantity` order alongside our spend-NEAR order.

### Not adopted, and why
- **Limit, stop, OCO, post-only, TWAP, TP/SL orders and self-trade prevention.** Nothing rests on a book; the market maker always quotes. A "sell above X" would need a keeper.
- **Maker/taker tiers and VIP fees.** Every trade is against the house.
- **Mark or oracle price, funding, leverage.** There are no derivatives; the LMSR price is the only price.
- **Depth WebSockets, 1-second or 1-minute candles, order-book grouping.** Volume is too thin; 1H, 4H and 1D are right.
- **Position caps.** Isaac decided on no limits; the house's risk is bounded by b·ln n.
- **A Lite/Pro split.** The standings table is already the simple view.
