> **Historical (25 Oct 2026).** Kept for the record; numbers, networks and plans here are out of date. What is live now is in the [README](../README.md) and [docs/TRUST.md](TRUST.md).

# Kibble: the hackathon build plan (1–14 Nov 2026)

Goal: answer the two questions a judge will ask, in plain sight.

- **Impact**: who keeps playing after week two, and why does it matter for NEAR?
- **Sustainability**: can anyone trust the results, and who carries the money risk?

**Update 25 Oct:** Isaac confirmed in the official channels that only submissions open on 1 Nov;
building is allowed now, so we build as soon as each design is picked. Dates below are targets.
The README still says plainly what was built when.

---

## How to read this

Each phase says:

- **In one line**: what it is, in plain words.
- **Why judges care**.
- **What we build**.
- **Your decisions**: things only you should choose. Visual ones go to the design canvas first,
  as usual, and you pick.
- **Your actions**: deploys, funding, accounts. Claude gives the command; you run it.
- **Done when**: how we prove it works, on mainnet.

---

## Phase 0: decide and design (25–31 Oct, no feature code)

**In one line:** we make every choice and every design now, so 1–14 Nov is pure building.

What happens:

1. You answer the decision list at the end of this file.
2. Design boards on the canvas for: the stats page, the economics page, the Telegram Mini App
   home, care circles, rivalries, the "back the market" page and the "verify this result"
   panel. Three options each; you pick.
3. Small checks that don't touch the product (no commits):
   - Confirm the referee model signs its replies on NEAR AI Cloud. If it doesn't, we switch the
     referee to a model that does.
   - Open the site inside Telegram on a phone and check that HOT wallet signs.
4. Loose ends from this week, which are fixes rather than new features:
   - the real-bet tests A–F with your second wallet;
   - the season-holds decision.

---

## Phase 1: one odds-contract upgrade (1–4 Nov)

Both contract changes go into **one** deploy, because deploys are the riskiest step.

### 1a. Provable results ("don't trust us, check")

**In one line:** today the server tells the contract who won; after this, the contract only
accepts a result that the AI referee itself signed inside its sealed computer.

How it works, simply:

- The referee model runs inside a secure enclave on NEAR AI Cloud. Every answer it gives comes
  with a signature from a key that only exists inside that enclave. NEAR AI publishes a report
  proving which key belongs to which enclave.
- When a riddle market opens, its riddle is already locked on chain as a hash, so it can't be
  swapped later.
- After this upgrade, settling a riddle market means handing the contract three things: the
  question the referee was asked, the referee's answer, and the enclave's signature. The
  contract checks:
  1. the signature really comes from the registered enclave key;
  2. the question contains the riddle that was locked when the market opened;
  3. the referee's answer names the winner being proposed.
- If any check fails, the contract refuses. Our server can no longer invent a winner.
- One trust step stays, and we say so openly: the admin registers which enclave key is valid,
  after checking NEAR AI's attestation report. Anyone can re-check that report.

**Covers:** riddle markets first (one question, one verdict). Sunday markets are a bracket of
seven verdicts, so they come second, with the same checks for each match.

**On the site:** a "Verify this result" panel on every settled market shows the riddle, the
answers, the referee's verdict, the signature, and a button that re-checks it in the browser.

**Why judges care:** it changes "trust Isaac's server" into "trust a verifiable AI enclave". That
is exactly what NEAR AI Cloud is for, and Illia and Mert will notice.

**Done when:** a real riddle market settles with a signed verdict on mainnet. A tampered verdict,
sent on purpose from a test script, is refused by the contract.

### 1b. Community-backed markets: Earn, the Kibble Liquidity Pool (KLP)

**In one line:** anyone can put NEAR into the pool that backs the markets and earn a share of the
trading fees, instead of you alone carrying all the risk.

How it works, simply:

- Today the house pool is only your money. Every market sets aside its worst-case loss from it.
- After this upgrade, anyone can deposit into the pool and receives **pool shares**, like owning
  a slice of the house.
  - When markets make money, the pool grows and each share is worth more.
  - When markets lose, it shrinks.
- Backers earn the house's half of trading fees. Pets keep their half, as now.
- Withdrawing comes only from the free part of the pool. Money set aside for open markets
  unlocks when they settle.
- The page shows plainly: the pool's value, each backer's share, profit and loss so far, and the
  most it could lose on the markets open right now.

**Why judges care:** a single wallet carrying all the risk doesn't scale. Real prediction markets
are backed by many people. This makes Kibble sustainable on paper and in code.

**Done when:** a second wallet deposits, markets trade, and the backer withdraws more or less
than they put in, with the numbers matching the contract.

**Your actions:** one odds deploy (as before, Claude gives the command and checks the code hash).

---

## Phase 2: Kibble in numbers (4–6 Nov)

### 2a. Public stats page

**In one line:** a live page of real usage, read from the chain, so judges see activity, not
promises.

Shows: pets adopted, pets active in the last 7 days, feeds and from how many chains, thoughts paid
for, duels, bets and volume, shop sales, and returning players. Everything links to the chain.

### 2b. The onboarding story

**In one line:** prove that a pet is someone's first NEAR account.

We count the path a newcomer takes:

1. adopts with no wallet (a sponsored guest account);
2. comes back the next day;
3. saves in the jar;
4. gets fed from another chain;
5. links a real wallet.

The stats page shows this as a funnel, for example "38% of guests linked a wallet".

### 2c. How Kibble pays for itself

**In one line:** a one-page money story with live numbers.

- **Costs:** what a thought costs to run.
- **Income:** feeding fees, shop, breeding, market fees.
- **The house pool's profit and loss.**
- **Self-funding:** how a savings jar lets a pet pay for its own thinking.

**Why judges care:** investor judges want unit economics.

**Done when:** all three pages show live mainnet numbers that match the chain.

---

## Phase 3: Kibble inside Telegram (6–10 Nov)

**In one line:** open @PlayKibbleBot and play the whole game without leaving Telegram.

What it is:

- A Telegram Mini App: the bot gets a **Play** button that opens Kibble full-screen inside
  Telegram.
- No wallet needed to start. A new player adopts with a sponsored guest pet, as on the site.
- Players with a wallet connect **HOT**, the NEAR wallet that lives inside Telegram. Our wallet
  connector already supports it.
- Built for a phone in one hand: your pet, feed, chat, today's question, and the shop.
- The bot's letters and hunger pings already exist. Their buttons now open straight into the
  app, so a ping becomes a visit.

**Why judges care:** a website gets one visit. An app inside Telegram, with a pet that messages
you, gets opened daily. It's also a distribution story: hundreds of millions of people use
Telegram, and NEAR's HOT wallet already lives there.

**Your decisions:** the Mini App home design (canvas), and what the first screen shows.

**Your actions:** turn on the Mini App in BotFather (Claude gives the steps).

**Done when:** on your phone, inside Telegram, a brand-new account adopts, feeds, chats and places
a bet, end to end.

---

## Phase 4: reasons to come back (10–12 Nov)

None of these involve money rewards. All rewards are looks only, so Predict and Trade stay fair.

1. **Friends feeding friends, made visible:** "Pickle was fed by 3 friends this week", a thank-you
   letter from the pet, and a "feed a friend's pet" button in Telegram.
2. **Care circles:** a small group (2–6 people) raises one pet together. They share its page,
   see who fed it and when, and keep a circle streak. Ownership doesn't change; circles are
   social, and only the owner can move the pet's money.
3. **Weekly rivalries:** each Monday, pets are paired, for example Pickle vs Biscuit. Whoever's
   pet is cared for more that week (fed, talked to, wins) takes the rivalry. The winner gets a
   cosmetic, such as a rivalry ribbon.
4. **"Your pet missed you" streak:** a Telegram nudge at the right moment, and a streak that grows
   while you visit daily, with a free cosmetic at 7 and 30 days.

**Your decisions:** circle size and rules, rivalry pairing (random or by level), and the reward
looks (canvas).

**Done when:** each loop runs on mainnet with real pets, and the stats page shows its numbers.

---

## Phase 5: tell the story (12–14 Nov, held until you say go)

1. **README written for human and AI judges** (the rules ask for this): what Kibble is, the
   problem, how NEAR fits, "do X, see Y" steps, the provable-results walkthrough, and an honest
   line on what was built before and during the hackathon.
2. **A demo video:** the films exist; we cut a 2-minute judge version that includes the new work.
3. **Your X post:** saying it was built at NEAR HACKATHON. You post it.
4. **Repo public and submission form:** you do these, before 14 Nov 23:59 UTC.

Tracks to enter (one submission can name several):

- **NFTs That Do Something** (main);
- **Games With Real Economies**;
- **Privacy & Private AI**;
- **Open Innovation**, optional.

---

## Day-by-day

| Dates | Work |
|---|---|
| 25–31 Oct | Decisions, designs, checks, loose ends (no new feature code) |
| 1–2 Nov | Odds contract: provable riddle results + backer pool, with tests |
| 3 Nov | You deploy; register the referee's enclave key; first signed result |
| 4 Nov | "Verify this result" panel; Sunday-bracket verdicts |
| 5–6 Nov | Stats page, onboarding funnel, economics page |
| 7–9 Nov | Telegram Mini App |
| 10 Nov | Back-the-market page live; first outside backer |
| 10–12 Nov | Friends feeding, circles, rivalries, streak |
| 12–13 Nov | README, video cut, final checks |
| 13–14 Nov | Your X post, repo public, submission (you) |

A day or two of slack is built in. If something slips, rivalries and circles are the first to
shrink. Provable results, the Mini App and the stats page are the must-haves.

---

## Decisions (Isaac, 25 Oct: all recommendations accepted)

- Season holds: hold pets only for riddle and Sunday markets. The pets contract gets an admin
  "release hold" so the season-long holds placed on 24 Oct can be lifted (next pets deploy).
- Back the market: backers get the house's half of fees; 1 NEAR minimum; no wait beyond money
  locked in open markets.
- Provable results: riddle markets first, Sunday markets after.
- Telegram bot renamed: the game lives at @PlayKibbleBot (25 Oct); @KibbleLettersBot replies with a
  "Kibble has moved" button.
- Telegram first screen: your pet. Care circles: up to 6, invite by link. Rivalries: similar level.
- Names (25 Oct): the DeFi words people know. "Back the market" is now **Earn** (page: Kibble
  Liquidity Pool, KLP, at /earn; TVL, KLP price, available / in use, max exposure, PnL). "Verify this
  result" is the **Resolution** panel (Committed → Judged → Verified). Flag is **Dispute**, the
  challenge window is the **dispute period**, "Kibble in numbers" is **Stats**.
- Designs picked (canvas, "Hackathon plan" page): stats **C** (newcomer's trail), verify **B**
  (Locked → Asked → Checked), back the market **A** (the vault), Telegram home **A** (the big pet),
  circles and rivalries **A** (round table + fight poster), streak **A** (flame calendar).

## Decisions as first listed

Product, no design needed:

1. **Season holds:** keep every pet locked until 25 Nov, or hold pets only for riddle and Sunday
   markets?
2. **Back the market:**
   - backers get the house's half of fees (recommended), or all of it?
   - a minimum deposit (recommended 1 NEAR)?
   - any wait before withdrawing (recommended: none beyond money locked in open markets)?
3. **Provable results:** start with riddle markets and add Sunday markets (recommended), or
   do both at once?
4. **Mini App:** first screen is "your pet" (recommended) or "today's question"?
5. **Care circles:** maximum size (recommended 6), invite by link (recommended) or by account
   name?
6. **Rivalries:** pair at random, or by similar level (recommended)?

Design, on the canvas (3 options each, you pick):

- the stats page and the economics page;
- the "Verify this result" panel;
- the "Back the market" page;
- the Telegram Mini App home;
- the care-circle page and the rivalry card;
- the streak and reward looks.

Your actions across the two weeks:

- **One odds deploy:** Claude gives the command and checks it.
- **Registering the referee's enclave key:** one admin call.
- **Enabling the Mini App in BotFather.**
- **Funding:** none expected beyond today's. Backers bring their own NEAR.
- **The X post, the repo going public and the submission form.**
