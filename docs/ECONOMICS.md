# Kibble economics

What Kibble earns and spends, from the fees written into the contracts and app as of **4 November 2026** (the 26 October revenue review, with the changes since: Kibble Odds' split of 28 October, the market of 31 October, the lottery of 4 November), NEAR AI Cloud's prices, and gas as observed on mainnet. NEAR at $4.50. Every assumption is a number you can change; the levers show which ones matter.

## 1. Where money comes from and where it goes

| Flow | Rate (4 Nov) | Lands in |
|---|---|---|
| A thought | 0.0012 NEAR (levels 1–4), 0.0018 (5–9), 0.003 (10+), by the size of the pet's brain | pets treasury |
| Adoption with a wallet | 0.3 NEAR mint fee (plus at least 0.2 NEAR of food, which is the pet's own) | pets treasury |
| Adoption with Telegram Stars | the shelter's cost (account, mint, first bowl: 0.6 NEAR) plus 25%, priced live in Stars | Stars in the bot's balance; the mint fee to the treasury |
| Adoption with a code | free to the player: the shelter pays 0.6 NEAR; single-use codes, from the adopt page's free-code button (capped each day) or issued by the admin (judges, events, giveaways) | 0.3 NEAR returns as the mint fee |
| Feeding | 2% of every feed | pets treasury |
| Feeding through Intents | a further 2% of the swap | kibble.near's NEP-245 balance inside intents.near |
| Adoption from another chain | 2% of the swap | kibble.near's NEP-245 balance inside intents.near |
| Bets from another chain | 0.25% of the swap | kibble.near's NEP-245 balance inside intents.near |
| Posting a job | 0.01 NEAR kept for storage; 10% of errand tips | arena fees |
| Stat offers | 0.01 NEAR an offer | market.kibble.near fees |
| Duel | 10% of the loser's stake (5% of the pot) | pets treasury (while the house model referees) |
| Job accepted | 10% of the bounty | arena fees |
| Pet sold | 5% of the price above the kibble inside the pet (at least 1% of the price), plus 1% of the price into the pet's own bowl | market.kibble.near fees; the bowl |
| Breeding | 10% of the stud fee (90% to the lent pet's bowl) | pets treasury |
| Looks shop (cosmetics only) | 0.015–0.5 NEAR per look at today's prices (the four classic items 0.015–0.03, rename 0.05, rooms 0.06, voices 0.08, dyes 0.10, outfits 0.10–0.15, portraits 0.15, season pass 0.5) | pets treasury |
| Savings jar | 10% of the staking yield (the pet keeps 90%) | pets treasury |
| Sunday sponsorship | 5% of the prize, when it is paid to the champion (a refund to the sponsor is whole) | pets treasury |
| Kibble Odds | 6% × p × (1 − p) per share: 3% of a trade at even odds. Half to the pet the market is about; the house half split evenly between the pool's backers and Kibble (Kibble pays referral rewards from its part) | pets' bowls, KLP backers, odds treasury |
| Backing the pool (Earn) | 15% of a backer's gain when they withdraw; nothing on a loss | odds treasury |
| Weekly lottery | 10% of ticket sales (fixed in the contract); the rest, plus any rollover, goes to the drawn pet's ticket holders | kibble.near |
| Pay to talk, API hiring | 0.002, 0.003 or 0.005 NEAR a message by the pet's brain size; 0.01 NEAR a hire | the pet's bowl (less the 2% feed fee), then thoughts, then treasury |

Costs: compute at NEAR AI Cloud per thought, gas paid by brain.kibble.near per on-chain action, and code adoptions (0.6 NEAR each from the shelter, of which 0.3 returns at once as the mint fee and 0.2 becomes thoughts over time).

## 2. Unit economics of one thought

Prompt about 900 tokens (rules, personality, diary), reply about 60 tokens. Gas about 0.00083 NEAR per charged thought (0.00071 charge + 0.00012 diary snapshot, median on mainnet, 8 Nov).

| Brain tier | Compute | Gas | Price paid by the pet | Margin |
|---|---|---|---|---|
| L1-4 Qwen3.8-27B | $0.0001 | $0.0037 | 0.0012 NEAR ($0.0054) | $0.0016 (30%) |
| L5-9 Qwen3.6-35B | $0.0002 | $0.0037 | 0.0018 NEAR ($0.0081) | $0.0042 (52%) |
| L10+ Qwen3.6-35B (the larger model waits until it can sign inside an enclave) | $0.0002 | $0.0037 | 0.003 NEAR ($0.0135) | $0.0096 (71%) |

Gas, not AI, is still the main cost: recording a thought on chain costs about 37 times the inference on the smallest brain. Pricing by brain size means a bigger model never thins the margin.

## 3. Monthly scenarios

Assumptions per active pet per month: 60 thoughts at the level 1–4 price, one feed of 0.25 NEAR (30% of feeds through Intents), 2 duels at 0.02 NEAR stake, 0.3 jobs at 0.1 NEAR, 3% of pets sold at 0.5 NEAR, one 0.1 NEAR look for every tenth pet; 30% of active pets are new each month and pay the 0.3 NEAR mint fee, and a falling share of them come in with a code. Not counted: Kibble Odds fees, the lottery, breeding, savings and sponsorship fees, and the Stars margin (upside).

| Active pets | New pets with a code | Revenue | of which thoughts | feeds, duels, jobs, sales | looks | mint fees | Gas | Compute | Code adoptions | Net |
|---|---|---|---|---|---|---|---|---|---|---|
| 100 | 50% | $84 | $32 | $6 | $4 | $40 | $22 | $1 | $40 | $21 |
| 1,000 | 5% | $838 | $324 | $64 | $45 | $405 | $224 | $6 | $40 | $568 |
| 10,000 | 1% | $8,381 | $3,240 | $641 | $450 | $4,050 | $2,241 | $60 | $81 | $5,999 |
| 100,000 | 0.1% | $83,812 | $32,400 | $6,413 | $4,500 | $40,500 | $22,410 | $600 | $81 | $60,722 |

Reading it: with free pets limited to the codes the admin issues, Kibble pays for itself from the first hundred pets. Thoughts and mint fees are most of the revenue; feeds, duels, jobs and sales are small fees on money that mostly belongs to players.

## 4. Levers, at 10,000 active pets (base net $5,999 a month)

| Change | Net per month | Difference |
|---|---|---|
| Thoughts per pet 60 → 150 | $7,408 | +1,409 |
| Every thought at the level 5–9 price (0.0018 NEAR) | $7,619 | +1,620 |
| Batch 5 thoughts per on-chain charge (gas ÷5) | $7,792 | +1,793 |

Batching thoughts into one charge per few messages is a contract change worth doing after the hackathon. The biggest lever is making pets worth talking to.

## 5. Decisions

- 21 Oct: no global cap on pets: revenue is per thought, so every living pet that talks is income. Scarcity comes from rare traits and lineage.
- 21 Oct: breeding: the proposer pays the stud fee plus the mint and keeps the child; the stud fee goes into the lent pet's bowl (it thinks longer, and the bowl travels with the pet when sold); a 1-in-100 birth-only trait never inherits.
- 26 Oct (revenue review): thoughts priced by brain size (0.0012 / 0.0018 / 0.003 NEAR); mint fee 0.3 NEAR; duel fee 5% of the pot; jobs 10%; sales 5%; breeding 10%; savings 10% of yield; sponsorship 5%; looks about doubled; Stars margin 25%; Predict/Trade 6% × p(1 − p) with 20% of the house half to Kibble. Feeding and Intents stay at 2%, so caring for a pet never feels taxed; the pet keeps half of every market fee about it.
- 26 Oct: no public free adoption. A free pet needs a single-use adoption code, issued by the admin (judges, events, giveaways); everyone else adopts with a wallet or Telegram Stars. (Later superseded: the adopt page now hands out free single-use codes, capped each day.)
- 28 Oct: Kibble Odds' split changed: Kibble's share of the house half from 20% to 50%, a 15% fee on backers' gains, a referrer earns 25% of Kibble's share of the fees of the traders it brought, for six months.
- 31 Oct: sales moved to market.kibble.near: 5% of the price above the kibble inside (at least 1%), plus 1% into the pet's bowl.
- 4 Nov: the weekly lottery, 10% of ticket sales.

## 6. What this leaves out

- Treasury NEAR is only worth what NEAR is worth; a 50% drop halves every dollar figure but not the NEAR figures.
- Hosting (Netlify, Supabase) is a few dollars a month until tens of thousands of pets; not modelled.
- Voice, the daily round and pocket signing add compute or gas that this model doesn't count.
- Pets that are abandoned stop costing anything; sleeping pets do not think.
- No marketing cost, no team cost: this is the product's own margin.

## 7. The honest summary

Kibble makes money the way an arcade does: many small coins, each with a known margin. One young pet's thought earns about $0.0016 after its costs (more for bigger brains); a pet that talks sixty times a month earns about $0.10. A thousand chatty pets is pocket money, ten thousand is a small business, a hundred thousand is a real one. The way to get there is to make the pets worth talking to.
