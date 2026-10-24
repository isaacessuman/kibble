# Kibble economics

A first model of what Kibble earns and spends, from the fees written into the contracts, NEAR AI Cloud's prices on 21 October 2026, and gas as observed on mainnet. NEAR at $5.30. Every assumption is a number you can change; the levers at the end show which ones matter.

## 1. Where money comes from and where it goes

| Flow | Rate | Lands in |
|---|---|---|
| A thought | 0.0008 NEAR from the pet's bowl | treasury (pets contract) |
| Adoption with a wallet | 0.1 NEAR mint fee | treasury |
| Feeding | 2% of every feed | treasury |
| Feeding through Intents | a further 2% of the swap | kibble.near's balance inside intents.near |
| Duel | 5% of the loser's stake (2.5% of the pot) | pets treasury (while the house model referees) |
| Job accepted | 5% of the bounty | arena fees |
| Pet sold | 3% of the price | arena fees |
| Pay to talk, API hiring | 0.001 to 0.01 NEAR per message or call | the pet's bowl, then thoughts, then treasury |

Costs: compute at NEAR AI Cloud per thought, gas paid by brain.kibble.near per on-chain action, and sponsorship of guest adoptions (0.4 NEAR each, of which 0.1 returns at once as the mint fee and 0.2 becomes thoughts over time; the only money that leaves for good is the 0.1 NEAR of gas funding for the new account).

## 2. Unit economics of one thought

Prompt about 900 tokens (rules, personality, diary), reply about 60 tokens.

| Brain tier | Compute | Gas | Price paid by the pet | Margin |
|---|---|---|---|---|
| L1-4 Qwen3.8-27B | $0.0001 | $0.0016 | $0.0042 | $0.0025 (60%) |
| L5-9 Qwen3.6-35B | $0.0002 | $0.0016 | $0.0042 | $0.0024 (57%) |
| L10+ qwen3.5-397B | $0.0006 | $0.0016 | $0.0042 | $0.0020 (47%) |

Gas, not AI, is the main cost today: recording a thought on chain costs about 13 times the inference. That is good news, because gas is the easy thing to shrink (see levers). Even at the largest model the thought is profitable.

## 3. Monthly scenarios

Assumptions per active pet per month: 60 thoughts, one feed of 0.25 NEAR (30% of feeds through Intents), 2 duels at 0.02 NEAR stake, 0.3 jobs at 0.1 NEAR, 3% of pets sold at 0.5 NEAR; 30% of active pets are new each month, and the sponsored share of those new pets falls as the product grows. Level 1 to 4 compute.

| Active pets | Sponsored share of new pets | Revenue | of which thoughts | feeds, duels, jobs, sales | mint fees | Gas | Compute | Sponsorship | Net |
|---|---|---|---|---|---|---|---|---|---|
| 100 | 100% | $32 | $25 | $7 | $0 | $10 | $1 | $48 | $-26 |
| 1,000 | 50% | $400 | $254 | $66 | $80 | $95 | $7 | $239 | $59 |
| 10,000 | 20% | $4,476 | $2,544 | $660 | $1,272 | $954 | $70 | $954 | $2,498 |
| 100,000 | 10% | $46,348 | $25,440 | $6,598 | $14,310 | $9,540 | $702 | $4,770 | $31,336 |

Reading it: thoughts are more than half of revenue at every size; feeds, duels, jobs and sales are small fees on money that mostly belongs to players; sponsorship is the only real loss-maker, and it shrinks as a share once wallet adoption exists. The first hundred pets lose about $26 a month, which is the cost of giving every one of them a free start; from about a thousand pets the product pays for itself, and it scales with conversations rather than with speculation.

## 4. Levers, at 10,000 active pets (base net $2,498 a month)

| Change | Net per month | Difference |
|---|---|---|
| Thought price 0.0008 → 0.0015 NEAR | $4,724 | +2,226 |
| Meta transactions: gas 0.0003 → 0.00025 NEAR and no 0.1 account funding | $2,975 | +477 |
| Batch 5 thoughts per on-chain charge (gas ÷5) | $3,261 | +763 |
| Sponsor 0% (wallet adoption only) | $3,770 | +1,272 |
| Thoughts per pet 60 → 150 | $4,777 | +2,280 |

The first two shipped on 22 October (wallet-paid adoption and meta transactions through the relayer). Batching thoughts into one charge per few messages is a contract change worth doing after the hackathon. Raising the thought price is the blunt tool; 0.0015 NEAR is still under a cent.

## 5. Decisions taken on 21 October

- No global cap on pets: revenue is per thought, so every living pet that talks is income. Scarcity comes from rare traits and lineage.
- Breeding: the proposer pays the stud fee plus the 0.3 NEAR mint and keeps the child; the stud fee goes into the lent pet's bowl (it thinks longer, and the bowl travels with the pet when sold) with 5% to the pets treasury; a 1-in-100 birth-only trait never inherits; a child always costs more than the bowl it is born with.
- Sponsorship stays a promotion lever: forty free pets for the hackathon, wallet adoption as the main door afterwards.
- Gas is cut twice: meta transactions for guests (November), batched charges after the hackathon; together they lift the thought margin from about 60% to about 80%.
- The thought price stays at 0.0008 NEAR until a thousand chatty pets show whether 0.0015 is felt at the bowl.

## 6. What this leaves out

- Treasury NEAR is only worth what NEAR is worth; a 50% drop halves every dollar figure but not the NEAR figures.
- Hosting (Netlify, Supabase) is a few dollars a month until tens of thousands of pets; not modelled.
- Voice, autonomous actions and Chain Signatures each add compute or gas per pet; price them as they land.
- Pets that are abandoned stop costing anything; sleeping pets do not think.
- No marketing cost, no team cost: this is the product's own margin.

## 7. The honest summary

Kibble makes money the way an arcade does: many small coins, each with a known margin. One thought earns about $0.0025 after its costs; a pet that talks sixty times a month earns about $0.15. A thousand chatty pets is pocket money, ten thousand is a small business, a hundred thousand is a real one. The way to get there is to make the pets worth talking to, which is what the November list is for.
