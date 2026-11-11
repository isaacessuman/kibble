# Kibble Odds review: Predict, Trade, Earn (28 Oct 2026)

> **Status on 11 Nov 2026.** This report is a snapshot of its day. Of its open items: riddles are now drawn on chain after the close from pools committed at the open (1e5ca4a, `set_pools_only` from 8 Nov), and what remains, the server choosing the pool, is stated in README "Limits"; backer-pool pricing is fixed (6c82c4c); duels are enclave-signed (05aaa55); featured duels were unstuck (995ee9c, 1fa342a). Still open by design and stated: admin powers (TRUST.md "Admin powers"), no withdrawal queue (TRUST.md "Known limits, by design") and second accounts (the Rules page). Still open: the buy fee priced before the trade, and charts drawn from the last 60 trades (both small, now in TRUST.md "Known limits, by design"). Whether W44 (#14) was voided and reopened, the mid-season level effect and trading without a wallet were not traced.

Four reviews ran side by side:
- a design review of market making, fees, resolution, disputes, voids, the backer pool and insider controls;
- a forensic pass on each of Predict, Trade and Earn.

Everything was read-only on chain. Findings were checked against the code and live state before anything was changed.

**Bottom line:** nobody can take money they're not owed.
- Every price, share count, fee and payout the app shows matches the contract's own quotes, checked live against `quote_buy`, `quote_buy_shares` and `quote_sell`.
- No one can get stuck unable to sell.
- Claims never expire.

The problems were about presentation, fairness and trust: numbers or rules that told users something untrue, and a few rules a user or insider could game.

## Kibble's design, area by area

| Area | Kibble | Assessment |
|---|---|---|
| Market making | One LMSR per market, always quoting, slippage limits, impact warnings | Right for thin markets: no order book to fill |
| Fees | 0.06·p(1−p); half to the pet, half to the house (80% backers, 20% Kibble) | Highest at even odds, shrinking toward certainty |
| Resolution | Riddle and Sunday: an enclave-signed pet answer and referee verdict, checked byte for byte by the contract. Duels: written by Kibble's brain | Strong for signed markets, weaker for duels |
| Disputes | Bond 0.1–1 NEAR, 2 h (a day for big results), admin rules | Cheap to dispute; one adjudicator |
| Void | Cost-basis refunds, pro rata (can't be farmed); anyone can void a stale market | Strong |
| LP / house pool | Deposits at best case, withdrawals at worst case, caps 40% per market and 90% total | Conservative pricing; no exit queue |
| Insider controls | Contract bars owners, brain and admin; pinned model so owners can't throw signed markets | Strong on outcome steering; operator foresight disclosed |
| Admin powers | Full-access key, pause, void, settle disputes | Weak point; disclosed on Rules and Earn |
| Responsible gambling | Notice only | Fine for a hackathon, not for a public launch |

**Strengths:**
- contract-checked AI verdicts, with a seal before trading and a check in the browser;
- owners can't throw signed markets;
- the house's worst case is capped per market;
- backers can't be sniped;
- voids can't be farmed;
- disputing is cheap;
- signer changes are time-locked.

## Fixed in the app (live, commit 5eae396)

| Finding | Fix |
|---|---|
| "Max profit" chip suggested buys that lose about 87% of the stake at the market's own odds | Removed |
| Earn's KLP price and APR rose from deposit/withdraw pricing alone (+13% while the only backer was down 0.04 NEAR) | APR removed; "Value per share" says it isn't a return figure |
| "Max exposure" showed 1.07 NEAR while 66% (up to 90%) of the pool can be lost | "At risk" shows both, plus the 40%/90% caps |
| Earn didn't mention admin powers or lock-ups | Trust and lock-up text added |
| Riddle copy said brain size and level matter; on signed markets they don't | Copy follows the signed path |
| Sunday rules left out that a drawn match goes to the higher level, then to the first of the pair (about half of matches are draws) | Stated on every Sunday market |
| Duel copy said "nobody types the result in"; the brain writes it | Says so, and that duel verdicts aren't enclave-signed |
| Rules gave the worst case as b·ln n; tilted markets are b·ln(1/p) | Corrected |
| Dispute consequences and the admin void weren't stated | Stated |
| Verify card showed "00:00 UTC"; riddles with quotes failed the check | Fixed |
| Pet 9 (Crumb) plays in S1 and W44 but its hold was released | Holds are re-checked every 6 hours and re-placed |
| Cross-chain bets allowed a 15% price move | 5% |
| Cross-chain refund copy said "back to the sender" | Says your NEAR account |
| Trade: "Avg" wrong after sells; "Price" column included fees and storage | "Net cost a share"; "Per share, all in" |
| Ladder offered sells against the opening tilt nobody holds | Capped at held shares |
| 24h stats wrong once the 60-trade log is full | Hidden ("not enough history") |
| Market and trade log could disagree for 4 s | Cached together |
| Older Sundays dropped out of the season table's chain lookup | Looked up by id |
| A retired pet voided a signed riddle market that could still settle | Settles on the pinned model |

## Fixed in the odds contract (built, waiting on deploy)

- **Season markets pause on Sundays.** They don't trade from 10:00 UTC to midnight while the tournament is played, so nobody can buy on a match result before the price moves.
- **Untraded markets don't trigger the long dispute window.** A market nobody traded adds no stake to the "day-long dispute window" trigger. Before this, results waited 24 h instead of 2 h on markets with zero trades.
- **Failed dispute bonds go to the backers**, not to Kibble's treasury.
- **Verified results stand when a dispute goes unanswered.** If the admin never answers a dispute, a result the contract verified itself (a signed riddle verdict, a Sunday of signed matches, a season table) stands, and the bond goes to the backers. Unverified results still void.
- **Long markets have a cap.** Markets running past two weeks may reserve at most a quarter of the pool together.
- **Tests:** odds 141 pass.

## Open, needs a decision or a bigger change

1. **W44 (#14, Sunday 1 Nov) opened at an even 8% each.** By Kibble's own measured model Judge is about 41% and four pets are under 1%. It has 0 trades, so voiding it costs nobody anything; the server then reopens it at measured odds. Admin action.
2. **The operator can know signed results early.** Riddles are drawn and stored by Kibble's server, and the model answers at temperature 0. This is disclosed on the Rules page. A full fix commits a riddle list before the open and picks with on-chain randomness after the close.
3. **Backer-pool pricing can be pushed for an hour.** Fixed 28 Oct (evening): deposits and withdrawals now price at the worse of now and the bounds averaged over about an hour, so a momentary push costs a withdrawing backer almost nothing (test: −4.7% before, under 0.2% after). Needs the odds deploy.
4. **No withdrawal queue or rounds** (backers can't be made to wait until open markets end).
5. **Duels aren't enclave-signed** like riddles. Disclosed.
6. **Admin powers** (pause, void, settle disputes, upgrade key). Kept by decision and disclosed.
7. **Smaller items:**
   - the buy fee uses the pre-trade price;
   - the pet's fee share can be recycled by its owner through a second account;
   - charts come from a 60-trade log (an indexer would be better);
   - a pet fed past level 5 mid-season answers non-signed duels with a bigger brain (signed Sundays aren't affected);
   - guests and Telegram-only users can't trade without a wallet;
   - featured duels haven't opened since 26 Oct.
