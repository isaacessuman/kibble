> **Historical (30 Oct 2026).** The plan; what shipped is market v1 (README, docs/TRUST.md). What is live now is in the [README](../README.md) and [docs/TRUST.md](TRUST.md).

# The Kibble market: plan (30 Oct 2026)

Based on research into OpenSea, Blur, Magic Eden, Tensor, the NEAR markets (Paras, Mintbase/Bitte, TradePort),
Axie, Sorare, DraftKings Reignmakers and Pudgy Party, as of Oct 2026. Sources are in the research notes in this
session; fee numbers marked unverified there stay unverified.

## What the industry taught us

1. **Trading fees alone don't pay.**
   - NFT volume fell about 37% in 2025.
   - Blur (0% fees, paid in points) closes its website on 12 Nov 2026.
   - Magic Eden quit Bitcoin and EVM because 80% of its costs earned 20% of its revenue.
   - OpenSea's token is delayed.
2. **Points and airdrops create fake volume.** Studies flagged 25–30% of OpenSea and Blur volume, and 94% on
   LooksRare, as wash trading. Kibble should never reward trading volume.
3. **Every big market prices NFTs on hype**, because a JPEG holds nothing. A Kibble pet holds real money (its
   bowl, its savings jar, its Base pocket) and a provable record (level, wins, earnings, age). Nobody else can
   price on that.
4. **Selling yield as an investment is the legal trap.** DraftKings closed its player-card market, and NBA Top
   Shot paid $4M to settle, over claims that the cards were securities. We show stats as game facts, never as
   returns.
5. **NEAR has no strong NFT market today.** There is little competition, and few buyers to borrow either.

## The idea: a market where every pet has a floor

A Kibble pet's **book value** is the NEAR inside it: bowl + savings (+ its Base pocket). No other NFT market can
show a floor that is real money. Everything below builds on that.

### Before 14 November (one new contract, `market.kibble.near`, plus pages)

1. **Book value everywhere.** Each pet shows its book value and its price as "1.4× book".
   - A pet listed below book value is visibly a bargain, so it sells fast.
2. **Offers on any pet, listed or not.**
   - The buyer's NEAR is locked in the contract when the offer is made, so every offer is real money.
   - The owner accepts in one step: the pet and its money go to the buyer and the owner is paid in the same
     transaction.
   - Offers expire (default 7 days) and the buyer can withdraw before then. There is a minimum offer to stop spam.
3. **Buyer protection built in.** Every listing and offer records the pet's book value. If the seller drains the
   bowl or savings before the sale settles, the sale fails and the buyer keeps their NEAR. This closes the gaps
   in docs/TRANSFER-THREAT-MODEL.md.
4. **Stat offers, the new thing.**
   - Example: "I'll pay 3 NEAR for any pup at level 8 or above with at least 10 duel wins."
   - Any owner whose pet matches can accept it. The contract checks the stats on chain at the moment of sale.
   - These are like OpenSea's trait offers, but on live, provable stats instead of pictures.
5. **Fair fees, charged on the premium.**
   - No fee on the money already inside the pet: 5% of (price − book value), with a minimum of 1% of the price.
   - 1% of every sale goes into the pet's own bowl, so pets get richer each time they change hands.
   - Kibble keeps the rest.
6. **The all-pets directory.**
   - Search by name, and filter by species, level, for sale, and below book value.
   - Sort by book value, price ÷ book, wins and earnings.
   - Every pet links to its ledger.
7. **Agents can trade.**
   - `kibble-mcp` gets list, offer, stat-offer and accept tools, so an AI agent can run a buying rule like "any
     pet below 0.9× book, budget 20 NEAR".
   - The agent signs with a key that is limited in what it can call and capped in what it can spend.

### After the hackathon

- **Sell-to-book instant exit:** a pool always bids book value minus 3%, so every pet always has a buyer.
- **Duel rentals:** lend a pet for N duels and split the winnings. The record shows which duels were played while
  rented.
- **Loans against a pet:** up to 50% of book value.
- **Earn-out offers:** "+2 NEAR if it wins 5 of its next 10 duels".
- **Pools by tier**, bundles and free AI appraisal.
- **Cross-chain checkout:** buy with USDC on Base or Solana through NEAR Intents.

## Revenue

| Source | Rate | Note |
|---|---|---|
| Sales and accepted offers | 5% of the premium over book value (min 1% of price) | Plus 1% of the price into the pet's own bowl, paid from the seller's side |
| Stat-offer setup | 0.01 NEAR flat | Also stops spam |
| Later: sell-to-book exits | 3% | Liquidity that always exists |
| Later: rentals, loans | 10% of rental fees / interest | Doesn't depend on hype |

Trading fees stay modest, as the research warns. The money that compounds comes from the things that make pets
useful: duels, breeding, looks, staking, and later rentals and loans.

## What we avoid

- Points or tokens for trading volume.
- Words like "yield", "returns" or "investment". We say "earnings in duels" and "book value".
- Royalty fights with outside markets.
