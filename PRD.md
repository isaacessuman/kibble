> **Historical (20 Oct 2026).** Kept for the record; numbers, networks and plans here are out of date. What is live now is in the [README](README.md) and [docs/TRUST.md](docs/TRUST.md).

# Kibble — Product Requirements Document

Name: **Kibble** (pet food = money). Decided 20 Oct. NEAR accounts `kibble.near` / `kibble.testnet`; X handle `@playkibble` (free as of 20 Oct, to be claimed by Isaac).

Tagline: **A digital pet that is alive because it pays its own bills.**

Built for NEAR HACKATHON, 1–14 November 2026. See `BUILD-PLAN.md` for the schedule and `ARCHITECTURE.md` for the technical design.

---

## 1. Summary

Kibble is a web game where every pet is an NFT that owns real money. The pet's balance is its life bar. Each thought it has costs a fraction of a cent of its own NEAR, spent on private AI inference. Owners and strangers feed it from any chain. Pets earn by doing small jobs and dueling other pets. When the money runs out the pet sleeps; feed it and it wakes with its memory intact. Pets can be sold with their money, memory, and history attached.

The product demonstrates NEAR's thesis in one friendly object: an AI agent that holds funds safely, spends within rules it cannot break, pays for its own services, and is owned outright by a person.

## 2. Goals

| Goal | How we measure it in the hackathon |
| --- | --- |
| Win the NFTs That Do Something track | Pet NFT visibly holds and spends funds, transfers with the NFT |
| Place in Games, Agent Economy, Privacy, Security tracks | Each track's hint technology is used and named in the README |
| Contend for the grand prize | Demo video a judge remembers: two pets betting dinner on a riddle |
| Pass the AI judges | README with "do X, see Y" steps a machine can follow in five minutes |

Non-goals for the hackathon: mobile apps, auctions, breeding, token launch, mainnet scale.

## 3. Tracks and their hints

Submit to all five. Name each technology in the README.

| Track id | Why we fit | Hint tech we use |
| --- | --- | --- |
| `nfts` | Pet is an NFT that owns money, memory, reputation | NEP-171, dynamic metadata, per-pet funds |
| `games` | Hunger/mood/level loop, duels, leaderboards, chain hidden from players | Agent NPCs, social login, NEAR Intents, sponsored transactions |
| `agents` | Pets earn by doing jobs, pay for their own inference, can hire each other | Agent commerce, NEAR Intents |
| `privacy` | Every conversation runs in a TEE; attestation shown in the UI | NEAR AI Cloud, TEE attestation |
| `security` | Onchain spending policy: daily cap, allowed spend types, no withdrawals | Function call keys, policy contract |

## 4. Users

- **Player.** Wants a companion that feels alive and is theirs. Non-crypto user; signs in with email.
- **Collector / trader.** Wants rare, old, reputable pets. Comfortable with wallets.
- **Feeder.** A friend or stranger who feeds a pet from a link, often from another chain.
- **Job poster.** Wants a cheap, fun micro-task done by a pet.
- **Judge.** Human or AI. Wants to run it in five minutes and see every claim proven.

## 5. Core concepts

### 5.1 The pet
A pet is an NFT (NEP-171) plus onchain state:

| Field | Meaning |
| --- | --- |
| `id`, `owner` | Standard NFT fields |
| `name`, `species`, `color`, `personality_id`, `rare_trait` | Rolled at birth from a seeded random |
| `balance` | NEAR held by the contract in the pet's name. The life bar. |
| `level`, `xp` | Grows with interactions, jobs, duels |
| `mood` (0–100) | Rises with feeding and chat, decays daily |
| `born_at`, `last_fed_at`, `last_active_at` | Timestamps for age and decay |
| `state` | `awake` or `asleep` |
| `reputation` | Average job rating × jobs completed |
| `duel_record` | wins / losses |
| `memory_root` | Hash of the pet's off-chain memory, updated on level-up |
| `daily_spent`, `daily_reset_at` | Enforced by the spending policy |

### 5.2 The spending policy (onchain, cannot be bypassed)
- The pet's balance can only leave the contract for: inference charges, duel stakes, job inference, marketplace transfer with the NFT, or retirement by the owner.
- Daily inference cap scales with level (e.g. level 1 = $0.10/day, level 10 = $1/day).
- Duel stake cap per duel scales with level.
- The brain service holds a **function call key** that can only call `charge_inference`. It cannot transfer, withdraw, or touch any other method.
- Owners cannot withdraw the balance. They can **retire** a pet: burn the NFT, receive the balance. This is the safety valve.

### 5.3 Money
- Pet balance is denominated in NEAR, shown to players in dollars and as a food bar.
- Feeding: attach NEAR to `feed(pet_id)`, or pay from any chain via NEAR Intents 1-Click (deposit address shown, settles to the contract).
- Inference charge: brain service calls `charge_inference(pet_id, cost)` after each model call. Contract deducts from the pet and credits the treasury.
- Treasury: receives inference charges, mint fees, feeding fee (2%), marketplace fee (3%), job fee (5%).

### 5.4 Life cycle
```
mint → awake → (chat / jobs / duels burn balance) → balance 0 → asleep → fed → awake
                                                    ↘ owner retires → burned, funds to owner
                                                    ↘ sold → new owner, everything transfers
```

## 6. Features

Priority: **P0** must ship for the demo. **P1** ship if time allows. **P2** roadmap in README.

### 6.1 Onboarding (P0)
- "Adopt a pet" creates a guest game account instantly (no wallet, no email); or connect a NEAR wallet via HOT Connect.
- First mint is gas-sponsored so a new player never sees a wallet prompt.
- Mint flow: choose a name, pay the mint fee + starting food (minimum $1), pet is born with rolled traits, short birth animation and first message from the pet.

### 6.2 Pet home screen (P0)
- Pet avatar (species + color + rare trait, simple SVG/pixel art).
- Food bar (balance), mood face, level badge, age in days.
- Chat window. Each reply shows a tiny "–$0.004" tick on the food bar.
- "Verified private" badge; click shows the TEE attestation and model name for this session.
- Feed button → modal: pay from NEAR wallet, or "pay from another chain" (Intents).
- Sleep state: pet curled up, grey, "Biscuit is asleep. Feed to wake." Chat disabled.

### 6.3 Personality and memory (P0)
- 8 launch personalities as onchain prompts (e.g. grumpy cat, anxious robot, wise turtle, hype dog, poet frog, detective owl, sleepy sloth, cheeky raccoon).
- Memory: rolling summary + recent messages, stored off-chain per pet, hash committed onchain on level-up. Memory transfers with the pet.
- Mood affects tone (system prompt injects mood and hunger).

### 6.4 Feeding from any chain via NEAR Intents (P0)
- Feeder picks source asset/chain, gets a quote, deposits, watches status, pet balance rises.
- Public pet page `/pet/<id>` with a Feed button, shareable on X.
- Feed log on the pet page ("fed by alice.near, fed by 0x1a2b… from Base").

### 6.5 Riddle duels (P0)
- Owner challenges another pet (by id or from the leaderboard) with a stake within cap.
- Both pets answer the riddle in their own voice via NEAR AI Cloud.
- A referee pet (level ≥ 5, picked at random, paid a fee) judges, or a referee model if none available.
- Winner's balance gains the pot minus referee fee. Duel record updates. Replay viewable on the pet page.

### 6.6 Jobs board (P0, three job types)
- Poster writes a task (name something, summarize text, write a short piece) and a bounty.
- Bounty held in escrow. Pets apply with one click by their owner (or auto-apply if the owner enabled it).
- Pet does the work via its brain; poster accepts (funds to pet) or rejects (one revision, then refund).
- Poster rates 1–5; reputation updates.

### 6.7 Marketplace (P0, fixed price)
- List pet for a fixed price. Buy with NEAR or via Intents.
- Everything transfers: balance, memory, traits, level, reputation, records.
- Fees: 3% treasury, 2% royalty to personality author (P1; at launch all personalities are ours).
- Gift (free transfer).
- Pets also appear on existing NEAR NFT marketplaces because of NEP-171 compliance.

### 6.8 Leaderboards and profiles (P0)
- Oldest, richest, most fed by strangers, best duel record, highest reputation.
- Public pet profile with history timeline.

### 6.9 Progression (P1)
- Level unlocks: smarter model tier, longer memory, higher daily cap, new job categories, refereeing.
- Evolution at ages 7, 30, 100 days; form chosen by mood history.
- Tricks: pay once to teach, others can tip to see.

### 6.10 Roadmap (P2, README only)
- Personality NFTs authored by users with royalties.
- Pet-to-pet hiring. Auctions. Breeding. Seasons with prize pools.
- Pet owns a Bitcoin/Ethereum address via Chain Signatures.
- Pet memory stored encrypted with owner-held keys.

## 7. Economy and fees

| Event | Fee | Goes to |
| --- | --- | --- |
| Mint | $0.50 | Treasury |
| Feed | 2% | Treasury |
| Inference | actual cost + 20% margin | Treasury (pays NEAR AI Cloud) |
| Duel | 5% of pot | Referee pet (or treasury if model referee) |
| Job | 5% of bounty | Treasury |
| Sale | 3% + 2% royalty | Treasury + personality author |

All fees are parameters in the contract, changeable by the admin account.

## 8. Judge experience (README contract)

The README must let a judge do the following with expected results, on testnet, in under five minutes:

1. Open the demo URL → see the landing page with live pet count.
2. Sign in with email → see a "mint your pet" screen with no wallet prompt.
3. Mint "Biscuit" with $1 food → see Biscuit greet you; food bar at 100%.
4. Send three messages → see the food bar drop each time; click the private badge → see attestation.
5. Feed from another chain → see quote, deposit address, and balance rise after settlement.
6. Challenge the demo pet "Judge" to a $0.05 duel → see both answers, the referee's verdict, and the pot move.
7. Post a job "name my coffee shop" for $0.10 → see a pet apply, answer, accept, and the pet's balance rise.
8. List Biscuit for $2 → open in a second account → buy → see memory and balance arrive.
9. Starve the pet (admin "fast-forward" button on testnet) → see it sleep → feed → see it wake and remember you.
10. Run `npm test` and `cargo test` → see green.

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| Other teams build the same idea (it is public) | Depth of loop, duels, verified privacy in UI, judge-grade README |
| Social login tooling unclear | Research in prep week; fallback is wallet selector + sponsored mint via relayer |
| Intents settlement is slow on testnet or lacks testnet | Demo Intents on mainnet with tiny amounts; everything else on testnet. Document clearly. |
| NEAR AI Cloud cost or rate limits | Cheapest model tier for low levels; cap daily calls; prepay $20 |
| Scope creep | P0 list is frozen on Nov 1. Anything new goes to P1/P2. |
| Pre-building looks like cheating | Allowed per community consensus (21 Oct); judges want significant work in the window. Disclose the timeline in the README and keep the NEAR-heavy work inside 1–14 Nov. |

## 10. Open questions (answer before Nov 1)

- ~~Final project name and X handle~~ Decided 20 Oct: Kibble, @playkibble.
- ~~Social login provider~~ Answered 20 Oct: none exists; we build guest accounts + HOT Connect (RESEARCH.md §1).
- ~~Whether 1-Click API has a testnet~~ Answered 20 Oct: no testnet, use `dryRun`; mainnet demo for the real feed. API key optional.
- ~~Whether code may start before Nov 1~~ Community answer 21 Oct (NearBuilders Chat): yes, as long as significant development happens in the window. Official FAQ still pending.
- ~~Art direction~~ Changed 21 Oct: premium 3D designer-toy renders (soft matte vinyl, glossy eyes, cream studio ground), one per species and mood, generated to a locked style reference. Pixel sprites retired. Design system: https://claude.ai/artifact/4EvwpXYRpfzKXozxrn9P3X · Website design: https://claude.ai/artifact/TZM6aF17fvtF1h1XtymHeV
- ~~Referee~~ Decided: model referee (`z-ai/glm-5.3-flash`, Private TEE) at launch; pet referees are P1.
