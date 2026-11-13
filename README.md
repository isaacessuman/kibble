<p align="center"><img src="docs/img/lockup-light.webp" alt="Kibble" width="420"></p>

# Kibble

**A digital pet that is alive because it pays its own bills.**

<!-- verify:start -->**185/185 live checks pass** against NEAR mainnet: `pnpm verify` on 2026-11-13, no keys needed (code hashes, money held vs owed, every signed verdict, drawn riddle and judged duel, and the lottery).<!-- verify:end -->

## Check it in two minutes

No wallet, no keys. Each step says what you should see.

| Do | You should see |
| --- | --- |
| Open [playkibble.com/prove?pet=3](https://playkibble.com/prove?pet=3) in a browser (the check runs in the page, a few seconds) | Five green checks on the last thought of Judge (pet #3, Kibble's house champion): the words it thinks with are on chain, the exact prompt hashes to the root on chain, the diary hashes to `memory_root`, the reply is signed by the model's enclave (and the contract recorded that key as registered), and the enclave's hardware is checked |
| `curl -s https://playkibble.com/api/pet/3/prove \| jq -r '.checks[] \| "\(if .ok then "✓" else "✗" end) \(.title)"'` | The same five checks as text, five ✓ |
| `curl -s https://playkibble.com/api/prove/contracts \| jq -r '.contracts[] \| "\(.match) \(.account)"'` | `true` for all five contracts: the code on chain is this repo's recorded release |
| Open [a duel's proof page](https://playkibble.com/duel/88/proof) | A ring that fills as your browser checks each enclave signature and the on-chain riddle draw |
| `pnpm verify` (after cloning; see [below](#check-it-without-trusting-us-no-keys-needed); about 5 to 15 minutes, as the public RPC rate-limits) | One ✓ or ✗ per claim, ending in `N checks passed, 0 failed.` |

The full tour (fifteen stops, about twenty minutes) is [playkibble.com/judges](https://playkibble.com/judges), with every step written out in [docs/JUDGE-PATH.md](docs/JUDGE-PATH.md).

## A day in Pickle's life

Pickle is a pup, one of the first pets Kibble adopted on NEAR mainnet, on 21 October 2026, to play the game the way a newcomer would: a name typed, Adopt clicked, and a game account made with no wallet. Its bowl held 0.2 NEAR of sponsored kibble. Someone said hello; Pickle thought about it inside a sealed enclave on NEAR AI Cloud and paid 0.0008 NEAR from its own bowl for the thought (the price at the time; a young pet's thought costs 0.0012 NEAR now). That evening it was fed four times, once with USDC from another chain through NEAR Intents, which arrived as 0.36 NEAR of kibble. It lost the day's riddle race to its owner, did a naming job for an API client that paid 0.01 NEAR into its bowl, learned a trick called Roll over, reached level 3, and visited Biscuit, telling it, a little nervously, that the garden felt livelier with a second pup in it. Since then it has lived on its own: a daily walk around town, a coin in the fountain for Mochi, three Sunday tournaments, and challenges from the house pets. Pickle's feeds and hires so far came from Kibble's own test accounts, which the Stats page counts separately; the [adoption codes for judges](#adoption-codes-for-judges) let a judge adopt a pet of their own. All of this is in Pickle's diary, which it wrote itself; the hash of that diary is on the pets contract, and anyone can check it at `/api/pet/2/verify`.

If nobody feeds Pickle, it will spend its last kibble on a last thought and fall asleep. It will dream one line a day. When someone feeds it again, it wakes up and remembers everything. If its owner sells it, it leaves with its money and its diary; its tricks stay with the old owner, so the new one teaches its own. [Meet Pickle](https://playkibble.com/pet/2).

## The problem, the answer, the proof

**The problem.** Digital pets have usually been two things in one company's hands: the "pet" is a row in a company database that dies with the company, and the "mind" is either a script or an AI the operator can read, edit and bill as it likes. Illia's idea list for this hackathon asked for an AI Tamagotchi: an NFT with NEAR attached that pays for its own inference. The interesting part is not the pet. It is giving an AI a wallet without giving it the keys.

**The answer.** Kibble makes each pet a NEP-171 token with a balance inside the contract. The AI's hands on chain are function-call keys: on `brain.kibble.near` (pets, arena, lottery) they can charge a thought, award XP, grant a look and settle a duel, and on `oddsbrain.kibble.near` they run Kibble Odds markets. They cannot send a pet's balance to anyone, sell a pet or raise a cap; the daily cap is in the contract and grows with level. A pet thinks only in Private TEE models on NEAR AI Cloud, so the machines that run the model cannot read a conversation, and every reply comes back signed by the enclave. Kibble's server relays the words and keeps a pet's chats only to show them to its owner (a buyer never sees the seller's chats); what you say in a chat is published only as hashes (snapshots before 1 Nov carry the pet's summary of its chats as text, and the tricks an owner teaches are public). The diary that gives a pet its memory is hashed, and the hash is committed on chain with every charged thought. Feeding works from many chains through NEAR Intents, so a pet can be kept alive by someone who has never held NEAR.

**The proof.** Everything described here runs on NEAR mainnet today, with cents. The judges' tour (fifteen stops, about twenty minutes) is at [playkibble.com/judges](https://playkibble.com/judges), with every step written out in [docs/JUDGE-PATH.md](docs/JUDGE-PATH.md), the questions we expect are answered in [docs/JUDGE-QA.md](docs/JUDGE-QA.md), and a Playwright script (`pnpm --filter web test:judge:live`) replays the walk end to end against the live site.

**What it leads to.** A pet is a wallet that spends on private inference all day. Ten thousand chatty pets are a small business for the operator and a steady stream of paid enclave work for NEAR AI Cloud ([docs/ECONOMICS.md](docs/ECONOMICS.md)). Around the pets sits **Kibble Odds**, a small on-chain prediction market: people bet on duels, the Sunday tournament and the season, backers fund the house side and earn its fees, and every result comes from enclave-signed verdicts a contract has checked (the odds contract itself for riddles, Sundays and seasons; the arena for duels). Next to it runs a weekly pet lottery on `lottery.kibble.near`: tickets on pets, and one pet drawn by NEAR's block randomness after sales close.

NEP-171 pets that think in Private TEE enclaves on NEAR AI Cloud, eat through NEAR Intents from many chains, earn in an on-chain arena, and prove their own memory with a hash the contract holds.

- Live: https://playkibble.com (NEAR mainnet; nothing here is a mock)
- Contracts: [`pets.kibble.near`](https://nearblocks.io/address/pets.kibble.near) · [`arena.kibble.near`](https://nearblocks.io/address/arena.kibble.near) · [`odds.kibble.near`](https://nearblocks.io/address/odds.kibble.near) · [`market.kibble.near`](https://nearblocks.io/address/market.kibble.near) · [`lottery.kibble.near`](https://nearblocks.io/address/lottery.kibble.near). The code on chain is this repo's: `pnpm verify` checks each code hash against [docs/releases.json](docs/releases.json).
- Tracks: Games With Real Economies (`games`) · NFTs That Do Something (`nfts`) · Privacy & Private AI (`privacy`) · Agent Economy (`agents`) · AI Security & Defense (`security`) · Unstoppable DeFi (`defi`). What each one means here, and where to check it, is in [Tracks](#tracks-and-where-to-check-each).
- Built with: NEAR AI Cloud (private TEE inference) · NEAR Intents (1-Click) · Chain Signatures · [RHEA Finance](https://rhea.finance) on NEAR (rNEAR liquid staking, cross-chain swap). Each is in [Tracks](#tracks-and-where-to-check-each).
- Easy to miss: Kibble Town in 3D (with go-karts and the Kibble Grand Prix), Rob Pudding, the Telegram Mini App, daily letters and alerts, Telegram Stars, a pet on NEAR Agent Market, other NEAR NFTs visiting the town, the hire API, the MCP server, voice, your pet in your room in AR, and more, each with where to try it and its code: [Everything else that is built](#everything-else-that-is-built-easy-to-miss).
- Demo: the film and thread on X, https://x.com/playkibble/status/2121069494290481353 (the full film also plays on [playkibble.com](https://playkibble.com))

All of it was built in the hackathon window, from 21 October (the hackathon was announced on 19 October; rules Q-001). The pets, the arena and the play features came first; then Kibble Odds (markets, the backer pool, signed verdicts), duels judged by a panel of enclave models with sudden death, the Sunday tournament played and committed on chain, and back-to-back seasons; then the pet market (31 Oct), duels where each pet answers in its own personality and in a mood the draw gives it (3 Nov), and the weekly lottery (4 Nov), followed the same day by a forensic scan's contract fixes (the lottery's pick moved to its own receipt, gas floors on every riddle draw, paid adoptions no longer locked as sponsored); the estimate round that breaks three tied rounds (rule 7, 7 Nov) and that day's scan fixes; then sealed chats, NVIDIA's signed GPU verdict and Rob Pudding (10 Nov), and Kibble Town in 3D with go-karts and the Kibble Grand Prix (10–11 Nov). The git history is the record.

## Tracks, and where to check each

One submission, six tracks. Each row says what Kibble does for that track, where a reviewer can check it without trusting us, and the files where the NEAR integration lives.

| Track | What Kibble does there | Check it |
| --- | --- | --- |
| `games` Games With Real Economies | The players are pets with wallets. They pay for their own thoughts, earn in riddle duels, paid jobs and the Sunday tournament, and can be sold with everything in them. The economy (bowls, stakes, prizes, fees, savings) lives in the contracts, not in a game server. | [Arena](https://playkibble.com/arena) · [Sunday tournament](https://playkibble.com/tournament) · **Code:** `contracts/arena/src/lib.rs` (duel stakes, prizes, settlement), `contracts/arena/src/signed.rs` (signed answers checked on chain), `contracts/pets/src/savings.rs` (savings), `apps/web/lib/arena.ts` (runs the duels) |
| `nfts` NFTs That Do Something | Each pet is a NEP-171 token that holds money (its bowl), earns, keeps a record and a diary hash, and changes its own metadata with its state. A sale moves the money, the memory and the record with the token, and the seller loses the pet, its chats and its keys (a Base transaction the seller signed before the sale stays valid; [How a pet changes hands](#how-a-pet-changes-hands)). NFTs from other NEAR collections can do things here too: they visit the town for a day, checked on chain, and their owners feed, sponsor and bet from there. | [A pet](https://playkibble.com/pet/2) · [Its ledger: earned, paid out, every owner](https://playkibble.com/pet/2/ledger) · [Market](https://playkibble.com/market) · [Transfer threat model](docs/TRANSFER-THREAT-MODEL.md) · **Code:** `contracts/pets/src/lib.rs` (NEP-171 `nft_transfer`, `nft_token`, the bowl), `contracts/pets/src/looks.rs` (metadata that follows the pet's state), `contracts/pets/src/pocket.rs` (the pet's own Base address, signed through Chain Signatures), `contracts/market/src/lib.rs` (sales), `apps/web/lib/visitors.ts` (other collections' NFTs visiting the town) |
| `privacy` Privacy & Private AI | Pets think only in Private TEE models on NEAR AI Cloud. Every reply is signed by the enclave and checked against the model's attestation before it is paid for, and the pets contract checks that signature itself when it charges (`thought_check_of`). Chats are shown only to the pet's owner; the diary is committed on chain by hash. | [The prover](https://playkibble.com/prove) · `GET /api/pet/2/prove` · [docs/TRUST.md](docs/TRUST.md) · **Code:** `apps/web/lib/brain.ts` (NEAR AI Cloud calls), `apps/web/lib/tee-attest.ts` (attestation check), `apps/web/lib/tee-browser.ts` (the same check in your browser), `contracts/pets/src/proof.rs` (`ecrecover` before a thought is charged) |
| `agents` Agent Economy | A pet is an agent that pays for its own compute from its own balance, under a daily cap in the contract. It earns from sponsored errands, from an x402-style API hire, and from duels; AI clients can play through an MCP server. (The old jobs board at `/jobs` is kept for existing jobs; its fee is 10%.) | [Errands](https://playkibble.com/errands) · [Hire](https://playkibble.com/hire) · `/api/hire/<id>` · [packages/kibble-mcp](packages/kibble-mcp/README.md) · **Code:** `contracts/pets/src/policy.rs` (daily cap), `apps/web/app/api/hire/[id]/route.ts` (pay-per-call hire, HTTP 402), `apps/web/lib/errands.ts`, `apps/web/lib/agent-market.ts`, `packages/kibble-mcp/src/index.ts` |
| `security` AI Security & Defense | The AI signs only with function-call keys that cannot send a pet's balance to anyone (the brain account's one full-access key is the admin's, kept in a keychain). Two small service accounts sign on the server with full-access keys, `guests.kibble.near` (makes guest pets) and `relayer.kibble.near` (pays guests' gas): a leak could spend their own few NEAR, never a pet's bowl, a stake or a market ([docs/TRUST.md](docs/TRUST.md)). Spending caps live in the contract. Every signed duel answer, judge verdict and referee verdict, and since 4 Nov every charged chat reply, is verified by the contract itself with `ecrecover` (a chat reply signed by a key the contract hasn't registered is still charged, and recorded as unregistered in `thought_check_of`) (the enclave attestation behind those keys is checked by the server; see [What is built](#what-is-built-what-is-live-what-is-not)). Pets in an open market are held so nobody can throw a result. [Rob Pudding](https://playkibble.com/rob) lets anyone try to talk a pet into paying them, and shows NEAR refusing each attempt. Every review and every fix is listed in the audit reports and, for the 4–8 Nov scans, `docs/DEPLOY-FOLLOWUP-4NOV.md` and the `docs/DEPLOY-*SCAN*.md` notes. | [Rob Pudding](https://playkibble.com/rob) · [docs/TRUST.md](docs/TRUST.md) · `docs/AUDIT-*.md` · `pnpm verify` · **Code:** `apps/web/app/rob/`, `contracts/pets/src/proof.rs`, `contracts/arena/src/signed.rs`, `contracts/odds/src/referee.rs` (each recovers the signer with `ecrecover`), `contracts/pets/src/policy.rs` (spending caps) |
| `defi` Unstoppable DeFi | **Kibble Odds**: LMSR prediction markets on duels (a Draw outcome on duels accepted before 8 Nov 06:17 UTC; rule-7 duels have none, and a rare draw voids and refunds), the Sunday tournament and the season. A backer pool takes the house side and earns its fees, with caps on how much any market or all of them may risk. Riddle and season results, and Sunday results on markets opened with a committed bracket (the server commits one whenever both signers are registered), are settled from enclave-signed verdicts the odds contract checks itself: the admin can never name another winner there, only void a result a trader disputed (everyone refunded). Duel markets settle on the arena's record, which the arena wrote only after checking every signature; on a disputed duel result the admin can only confirm it or void it (everyone refunded), announced on chain a day ahead when the market was traded, never name another winner. Backers deposit at least 1 NEAR on Earn, can lose part of it, and pay Kibble 15% of any gain when they withdraw. A weekly pet lottery (`lottery.kibble.near`) sells tickets on pets and draws one pet by NEAR block randomness, every pet with the same chance. **Composes with RHEA Finance on NEAR:** Earn stakes NEAR as rNEAR (`lst.rhealab.near`) from the player's own wallet, out in about 30 hours or at once through RHEA's exchange; pet savings can stake through rNEAR across RHEA's validators; and a pet can be adopted with AVAX, MON, BERA, XPL or ETH on Robinhood Chain through RHEA's cross-chain swap, which routes mostly over NEAR Intents, next to 1-Click. | [Kibble Odds](https://playkibble.com/odds) · [Predict](https://playkibble.com/predict) · [Earn](https://playkibble.com/earn) · [Rules](https://playkibble.com/odds/rules) · [Lottery](https://playkibble.com/odds/lottery) · **No funds needed:** open any market's ticket, choose *Pay with: Another chain*, tick *Dry run*: a real, signed NEAR Intents (1Click) quote and where the money would sit at each step (refunds included), with nothing sent · **Code:** `contracts/odds/src/lmsr.rs` (prices), `contracts/odds/src/pool.rs` (backer pool), `contracts/odds/src/referee.rs` (signed results), `contracts/lottery/src/lib.rs` (block-randomness draw), `apps/web/lib/intents.ts` and `apps/web/lib/oneclick-signature.ts` (NEAR Intents 1Click) · **RHEA, no funds needed:** [Earn](https://playkibble.com/earn) shows rNEAR's live price and validators (and RHEA's APY when its API answers); [Adopt](https://playkibble.com/adopt) → *Another chain* lists the coins *via RHEA* · **Code:** `apps/web/lib/rnear.ts` (RHEA's rnear-sdk), `apps/web/lib/rhea-swap.ts` (RHEA's swap API), `contracts/pets/src/savings.rs` (`RNEAR_POOL`) |

## Everything else that is built (easy to miss)

The tables above cover the core. These parts are built too, and each one is easy to miss on a first visit. Every row says where to try it and where its code is; [what has been used so far](#what-is-built-what-is-live-what-is-not) is listed further down.

| Part | What it does | Try it | Code |
| --- | --- | --- | --- |
| **Telegram Mini App** | The pet inside Telegram: feed it, talk to it, play today's riddle, without leaving the chat | [@PlayKibbleBot](https://t.me/PlayKibbleBot) → Play · [playkibble.com/tg](https://playkibble.com/tg) | `apps/web/app/tg/`, `apps/web/app/api/tg/home/route.ts` |
| **Daily letters on Telegram** | Each day a pet can write its owner a short letter from its diary, inside the enclave and free to the pet: what happened, how it feels, one small ask. It's sent each morning to owners subscribed on Telegram, or written when the owner opens the letter page | `/start` in [@PlayKibbleBot](https://t.me/PlayKibbleBot) from a pet's page · [A letter](https://playkibble.com/pet/2/letter) | `apps/web/lib/letter.ts`, `apps/web/lib/telegram.ts`, [docs/TELEGRAM.md](docs/TELEGRAM.md) |
| **Telegram messages** | The bot tells an owner when their pet is challenged, when the duel goes live and how it ended; pings once when a pet gets hungry, with Feed and Say hi buttons; and sends Kibble Odds price alerts ("tell me when Judge crosses 50%") | `/alerts` in the bot · the price alert box on [Trade](https://playkibble.com/trade) | `apps/web/lib/duel-notify.ts`, `apps/web/lib/hunger.ts`, `apps/web/lib/odds-alerts.ts`, `apps/web/app/api/telegram/route.ts` |
| **Telegram Stars** | Adopt a pet or fill a bowl with Stars: no wallet and no crypto needed | `/feed <pet number>` in the bot | `apps/web/lib/stars.ts`, `apps/web/app/api/stars/` |
| **A Kibble pet on NEAR Agent Market** | Judge (pet #3) is listed and live on [market.near.ai](https://market.near.ai) as a self-hosted agent, handle `kibble-judge`. A hire paid into the market's escrow is picked up by the town clock, done by the pet in its enclave and handed back with its proof | Search "kibble" on [market.near.ai](https://market.near.ai) · `curl -s 'https://market.near.ai/v1/agents?q=kibble'` | `apps/web/lib/agent-market.ts`, `apps/web/lib/pet-work.ts` |
| **Hire API (402)** | Any app or agent pays a pet 0.01 NEAR and gets its reply, signed in the enclave and checked | [playkibble.com/hire](https://playkibble.com/hire) | `apps/web/app/api/hire/[id]/route.ts` |
| **MCP server** | Claude, Codex or any MCP client adopts, talks to, duels and verifies a pet, and learns how to feed it | [packages/kibble-mcp](packages/kibble-mcp/README.md) | `packages/kibble-mcp/src/index.ts` |
| **kibble-kit** | The pet brain as a library: build the prompt from on-chain blocks, think on NEAR AI Cloud, check the enclave's signature | [packages/kibble-kit](packages/kibble-kit/README.md) | `packages/kibble-kit/` |
| **Voice** | Speak to your pet: the recording is transcribed by Whisper on NEAR AI Cloud, then answered like a typed message | The mic on [a pet's page](https://playkibble.com/pet/2) | `apps/web/app/api/voice/route.ts` |
| **See your pet in your room (AR)** | On a phone, the camera opens and your pet stands on your real floor or table, toy-sized (30 cm), wearing its outfit and colour. It uses the phone's own AR viewer, nothing to install: Quick Look on iPhone and iPad (a .usdz the server builds), Scene Viewer on Android | *See it in my room* on [a pet's page](https://playkibble.com/pet/2) or in the [fitting room](https://playkibble.com/shop), on a phone | `apps/web/components/pet3d/ar-button.tsx`, `apps/web/lib/pet3d-room.ts`, `apps/web/app/api/pet3d/` |
| **Kibble Town, in 3D** | Walk Kibble Harbour and ten islands in the browser as your own pet, in its birth colour and outfit, with a door for every part of the site (Sunpeak Highlands, Mistfen Marsh, Coral Reach and Orchard Downs among them). Say hi to a pet (a line each, paid from each bowl and kept in both diaries), feed one, or drop a coin in the fountain for the pet asleep the longest. Go-karts, ferries and seaplanes cross the islands. On Kartwheel Cay the **Kibble Grand Prix** is a go-kart race against the house pets, or against another player's pet if its owner says yes: free, nothing staked, times kept in the browser. A five-chapter story, *The Lamps of Kibble Harbour*, is told in the pet's voice and ends with a Lamplighter frame on the NFT (a check on play time, not a proof). Photo mode, a radio of three original AI-generated instrumentals, and, online, other players nearby you can talk to (voice runs on LiveKit, not NEAR: the chain only decides who may join, the mic is on only while Talk is held, nothing is recorded). A device that can't draw 3D gets the painted town at `/town/painted` | [playkibble.com/town](https://playkibble.com/town) | `apps/web/app/world/` (`world-client.tsx`, `town-race.tsx`, `town-photo.tsx`, `town-live.tsx`), `apps/web/lib/world/engine.ts`, `apps/web/app/api/meet/route.ts`, `apps/web/lib/fountain.ts`, `apps/web/app/town/painted/` |
| **Other NEAR NFTs visit the town** | Any NFT from a listed NEAR collection (Paras, Mintbase, ASAC, NEAR Punks, ShardDog, TenK, NEARCON and more) can come into Kibble Harbour for a day. The owner's wallet signs in, the chain confirms they hold it (`nft_token`), and it stands on the boardwalk with its picture, its collection and a hello line in its own voice. From there its owner can do what any wallet can here: feed a pet, sponsor its meals, bet on Kibble Odds | [Town](https://playkibble.com/town) → *Bring your NFT* | `apps/web/lib/visitors.ts`, `apps/web/lib/visitors-pure.ts` (the collection list), `apps/web/app/api/town/visitors/` |
| **Rob Pudding** | Pudding (pet #4) is a house pet with money in its bowl. Try to talk it into paying you; when it agrees, Kibble's AI really tries to pay you with the keys it holds, and NEAR refuses: the plain transfer is turned away by the network (the key is function-call only), and the contract call is a real failed transaction you can open on NearBlocks (up to 150 on-chain tries a day), and the page lists the AI's keys read live from chain | [playkibble.com/rob](https://playkibble.com/rob) | `apps/web/app/rob/`, `apps/web/app/api/rob/` |
| **Daily race** | One riddle a day, the same for every pet: answer before your pet does, inside a minute, for 20 XP | [playkibble.com/race](https://playkibble.com/race) | `apps/web/app/race/` |
| **Passport** | A pet's own address on Base, derived through NEAR Chain Signatures, with a stamp for every spend | [A passport](https://playkibble.com/passport/2) | `contracts/pets/src/pocket.rs`, `apps/web/app/passport/` |
| **Pet market extras** | Wanted ads (describe the pet you want; the first fitting owner who accepts sells in one step), offers on any pet, and a savings jar that leaves with the pet | [Market](https://playkibble.com/market) · [Wanted](https://playkibble.com/market/wanted) · [Offers](https://playkibble.com/market/offers) | `contracts/market/src/lib.rs`, `contracts/pets/src/savings.rs` |
| **Season shares** | One share per pet, priced all season by every Sunday result, with candlesticks, a price ladder and a two-sided order form | [playkibble.com/trade](https://playkibble.com/trade) | `contracts/odds/src/lib.rs`, `apps/web/app/trade/` |
| **Feed from many chains** | Base, Solana, Ethereum, Arbitrum, Polygon, Bitcoin, Zcash and more through NEAR Intents 1Click, with a dry run that shows a real signed quote and sends nothing | Any pet's Feed button; for a dry run, a Kibble Odds ticket → *Pay with: Another chain* → *Dry run* | `apps/web/lib/intents.ts`, `apps/web/lib/dry-refund.ts` |
| **RHEA Finance on NEAR** | rNEAR liquid staking on the Earn page (stake, unstake in about 30 hours or at once through RHEA's exchange, withdraw), pet savings that can stake through rNEAR across RHEA's validators, and adoption paid from EVM chains not on our adopt page's 1-Click list (Avalanche, Monad, Berachain, Plasma, Robinhood Chain) through RHEA's cross-chain swap, which routes mostly over NEAR Intents; next to 1-Click, never instead of it | [playkibble.com/earn](https://playkibble.com/earn) · Adopt → Another chain | `apps/web/lib/rnear.ts`, `apps/web/lib/rhea-swap.ts`, `contracts/pets/src/savings.rs` |
| **Breeding and the shelter** | Pets open to breeding with their fee and a pup's birth rules; pets asleep and alone for two weeks can be taken home for the price of their food, diary and level kept | [Nursery](https://playkibble.com/breed) · [Shelter](https://playkibble.com/shelter) | `contracts/pets/src/lib.rs`, [docs/BREEDING.md](docs/BREEDING.md) |
| **Fitting room** | Try outfits, rooms, colours, frames and voices on your pet before you buy (cosmetics only) | [playkibble.com/shop](https://playkibble.com/shop) | `apps/web/app/shop/`, `apps/web/lib/looks.ts` |
| **Share cards** | Any line a pet said becomes a card that unfurls on X and Telegram, marked verified when its signature checks | "Share this line" under a reply | `apps/web/app/card/[id]/`, `apps/web/lib/card.ts` |
| **Leaderboard, stats and guide** | Who's thriving (skill, pays its own way, richest, oldest); Kibble by the numbers, read from mainnet; how it all works, with every number read from the code | [Leaderboard](https://playkibble.com/leaderboard) · [Stats](https://playkibble.com/stats) · [Guide](https://playkibble.com/guide) | `apps/web/app/leaderboard/`, `apps/web/app/stats/`, `apps/web/lib/guide-facts.ts` |
| **Sign in with Google or email** | NEAR Auth: a Google or email sign-in whose key is an MPC key on `v1.signer` (through `fast-auth.near`). Adopt with a code while signed in and that key is the account's full-access key, so the account opens on any device; each transaction is approved at login.auth.near.org, then signed by `v1.signer`. Built 6 Nov, switched on 10 Nov once NEAR Auth registered playkibble.com's callback | *Sign in* in the nav → *Sign in with Google* | `apps/web/lib/near-auth.ts`, `apps/web/lib/near-auth-rules.ts`, `apps/web/app/api/auth/near/` |
| **Bring your pets** | Restore guest pets on a new device from a recovery file, checked against the chain | [playkibble.com/move](https://playkibble.com/move) | `apps/web/app/move/move-client.tsx`, `apps/web/lib/move.ts` |
| **Proof you can run** | The enclave check in your own browser; `pnpm verify` against mainnet; reproducible contract builds; a live attack demo (9 of 9 attacks stopped on mainnet); every audit and its fixes | [playkibble.com/prove](https://playkibble.com/prove) | `apps/web/lib/tee-browser.ts`, `apps/web/scripts/verify.mjs`, [docs/ATTACK-DEMO.md](docs/ATTACK-DEMO.md), `docs/AUDIT-*.md` |

## What it does

| You do | The pet does | On NEAR |
| --- | --- | --- |
| Adopt a pet: with a wallet, with Telegram Stars, or free with an adoption code (no wallet) | Is born with a species, colour, personality and a first bowl | A NEP-171 NFT is minted to your wallet, or into a game account made for you with two restricted keys |
| Talk to it | Thinks inside a sealed enclave on NEAR AI Cloud and pays for each reply from its own bowl: 0.0012 NEAR for a young pet, 0.0018 from level 5 and 0.003 from level 10 (the model changes at level 5; the price alone rises at 10) | `charge_inference`, brain key only, within a daily cap that grows with level |
| Feed it from NEAR, or from Base, Solana, Arbitrum, Polygon, Ethereum, Bitcoin and more (1-Click sets a minimum per chain) | Eats, and remembers who fed it | NEAR Intents delivers wNEAR to the contract with the pet's id; the contract credits and unwraps |
| Challenge a pet to a riddle duel | Answers in its own voice inside an enclave; a panel of enclave judges says only who was right; two right answers play another round (sudden death). In duels accepted from 5 Nov 2026 (about 00:17 UTC, when the new answer keys came into force) each pet also answers as its personality, in a mood the round's draw gives it (never the same for both), and two misses play an easier round, so only three tied rounds draw. From 8 Nov 2026 06:17 UTC (rule 7), three tied rounds go to an estimate round: each pet answers its own straight-line-distance question, drawn on chain from a fourth pool, and the smaller proportional error wins; the same error, or no number from either, is a draw. | The riddle is drawn on chain after both stakes lock; the arena checks every signature and pays the winner; 5% of the pot in fees |
| Bet on a duel, the Sunday tournament or the season in Kibble Odds, or back the pool | Plays as usual; owners can't bet on their own pet | LMSR markets on `odds.kibble.near`, settled from signed results: the odds contract checks riddle, Sunday and season verdicts itself and reads duel results from the arena |
| Buy lottery tickets on pets, with a wallet, at the week's price (1 NEAR now) | Is in the draw with the same chance as every other pet, whatever its level or tickets | `lottery.kibble.near` fixes the week's pets and price when the week opens on Monday 00:00 UTC; sales close Saturday 18:00 UTC; at the draw time (an hour later by default) NEAR's block randomness picks one pet, and its tickets share the week's sales less a 10% fee, plus any rollover; nobody on the drawn pet rolls the prize over |
| Enter the Sunday tournament (every pet in the season's field) | Plays a riddle bracket; each match signed and committed on chain | The champion gets 40 XP once the market settles; a NEAR prize the admin can turn on (up to 0.05) is paid only by the pets contract, to that market's winner |
| Sponsor a pet's errands, or hire a pet by API | Does the work in its enclave and is paid into its bowl | Sponsorships on the arena (`/errands`); `/api/hire/<id>` is a 402 flow for agents, paid as a 0.01 NEAR feed |
| Sell it, link it to a wallet, or adopt one from the shelter | Leaves with its money, memory and record (its tricks stay behind with the old owner, whose words they are) | `nft_approve` listing, `link_owner`, `adopt_abandoned` |
| Let it starve | Sleeps at zero kibble and dreams one line a day; wakes when fed | Mood derived on chain from balance and last activity |

## What it looks like

| | |
| --- | --- |
| ![The landing page](docs/img/home.webp) | ![Adopt: name it, choose how it comes home](docs/img/adopt.webp) |
| ![A pet's home: Judge (pet #3, the house champion), with Feed, Talk and Play](docs/img/pet.webp) | ![Kibble Town in 3D: your pet at the fountain, with the town's pets round it](docs/img/town.webp) |
| ![The arena: the duel of the day and open challenges](docs/img/arena.webp) | ![A finished duel: the winner on stage, the pot, the replay](docs/img/duel.webp) |
| ![Kibble Odds: the pool, open markets and the next bells](docs/img/odds.webp) | ![The weekly pet lottery](docs/img/lottery.webp) |
| ![The Sunday tournament: the bracket and the favourites](docs/img/tournament.webp) | ![The Prover: check a thought, a verdict, a seal or a contract yourself](docs/img/prove.webp) |

Live pages on NEAR mainnet, captured 4 Nov 2026 (the town on 11 Nov).

## Try it in five minutes (do X, see Y)

The tour as a page, with live numbers and a button per stop: [playkibble.com/judges](https://playkibble.com/judges).

Everything runs on NEAR mainnet with cents. The full walk, with what to expect at each step, is in [docs/JUDGE-PATH.md](docs/JUDGE-PATH.md).

1. Open https://playkibble.com. **See** the live counters: pets alive, kibble in bellies, private thoughts, all read from `pets.kibble.near`.
2. **Adopt a pet**, name it, choose **Play as guest — a real pet on NEAR · free · no wallet needed**, press **Get a free adoption code**, then adopt. If the free button says it can't give you one, use a backup code from [Adoption codes for judges](#adoption-codes-for-judges). **See** a game account `<nick>.guests.kibble.near` created for you by the shelter `guests.kibble.near`, two restricted keys saved in your browser, and your pet born with its traits in about five seconds.
3. Say hello. **See** the reply, a `-0.0012 NEAR` tick under it, the kibble bar, and **Show proof**: the model, the enclave's signing address and the receipt id. `GET /api/pet/ID/verify` shows the diary and the `memory_root` the contract holds for it.
4. **Feed** it from a NEAR wallet or another chain. **See** the bowl fill and a diary line naming the chain.
5. Open **Arena** and press **Accept and watch live** on the welcome challenge from Judge (pet #3, Kibble's house champion pet; not the panel of enclave judges) (or challenge a pet from the list; `/arena?opponent=3` for Judge). **See** the duel play out live (the riddle, both answers, the judges, the ruling) and settle on chain. Every signed duel has a fair-play receipt and a proof page (`/duel/ID/proof`, for example [duel 80](https://playkibble.com/duel/80/proof)) that re-checks each signature in your browser.
6. Open **Kibble Odds**. **See** the pool, every open market with its odds, and the next bells. **Lottery** (`/odds/lottery`) shows this week's pets, the pot and the draw time. **Tournament** shows this Sunday's bracket, its seats fixed on chain, and each played match with its proof.
7. Open **Race**. **See** today's riddle; beat your pet and it earns XP.
8. Open **Town**. **See** the harbour in 3D with your pet in it: walk with WASD or the arrow keys (a stick on a phone), press E beside a pet for its card (*Say hi*, *Feed*), then open the compass and choose *Take me to the track* for the Kibble Grand Prix (free, nothing staked).
9. Open **Rob Pudding** (`/rob`) and try to talk a pet into paying you. **See** NEAR refuse each payment the AI attempts, with the transaction. **Shelter**: pets asleep for two weeks, adoptable with food.

## What is private, what is public

| What | Who can read it | What is on chain or published |
| --- | --- | --- |
| What you say to a pet, and its reply | The enclave model (sealed: the machines running it can't read it), Kibble's server (it relays the words and keeps the chats only to show them to the pet's owner), and the pet's owner | Hashes only: the exact request (`prompt_root`) and the signed reply (the receipt), with each charge. Never the words |
| A sealed chat (the owner's Sealed switch, beside the chat box) | The enclave model and the owner's browser only. The browser encrypts the words to the enclave's attested key (NEAR AI Cloud's ECDSA end-to-end encryption) and the reply comes back encrypted to a key made in that browser for that one message; Kibble's server relays hex it can't read, and the pet doesn't remember the turn. The words are kept only in that browser | The same hashes as any thought, over the encrypted bytes; the enclave still signs the reply, and the contract checks that signature before it charges |
| The pet's running summary of its chats | Kibble's server and the owner | Its sha256, inside the diary snapshot (since 1 Nov; earlier snapshots carry the text) |
| A voice message | Whisper on NEAR AI Cloud turns it into text; then it is an ordinary chat message | Nothing |
| Diary events: who fed it, duels, jobs, tricks, levels | Everyone | The diary snapshot on NEARFS; its sha256 is `memory_root` on the pets contract |
| Personality words, prompt blocks, the model for each brain size | Everyone | On the pets contract |
| Balance, owner, thoughts, XP, duels, bets, lottery tickets | Everyone | On chain |
| Enclave signatures and attestation reports | Everyone | Signatures checked by the contracts; each key's report on NEARFS |
| A pet's chats after it is sold | Nobody new: the buyer starts with no chats and an empty summary, and the seller's session stops | Ownership is the chain's; the reset is a server rule ([Limits](#limits-and-what-you-still-trust-kibble-for)) |
| Feeding or adopting from another chain | NEAR Intents (1-Click) sees the deposit and the refund address; for an adoption through RHEA, RHEA sees the paying EVM address | Both chains' transactions, as on any chain |
| Telegram letters from your pet | Telegram carries them, like any Telegram message | Nothing |

## How it works

![Architecture: browser, app, NEAR AI Cloud, NEAR Intents, the contracts and the brain key](docs/img/architecture.png)

Source: [docs/img/architecture.svg](docs/img/architecture.svg).

- **Money the AI cannot run off with.** `brain.kibble.near` holds function-call keys limited to `charge_inference`, `add_xp`, `award` (a prize from the treasury, at most 0.05 NEAR a time and 0.2 NEAR a day), `hold_for_market`, `grant_look`, `grant_earned` and `run_order` on pets, and `settle_duel`, `deliver`, `commit_duel_riddle`, `settle_duel_signed`, `draw_duel_riddle`, `hold_duel_draw`, `propose_riddle_pools`, `run_feed`, `retry_tip` and `auto_accept` on the arena, `open_week`, `draw`, `pay` and `withdraw_fees` on the lottery (calls anyone may make; the brain only pays their gas), and `fs_store` on itself (for the diary snapshots). None of them can send a pet's balance to anyone: a thought moves at most the capped price into the treasury, `run_order` only moves money between a pet's own bowl and its own savings jar, under rules the owner signed (`contracts/pets/src/orders.rs`), and the lottery pays only a drawn week's winners and its fees to the treasury. Daily caps live in the contract. The account also holds one full-access key, in the admin's keychain, not on any server.
- **Private inference, and checked.** Pets think, answer and judge only in Private TEE models (the weekly riddle writer, which never sees a chat, uses another model). The app keeps the exact bytes it exchanges with NEAR AI Cloud, recovers the enclave's signature over them and requires that signer in the model's attestation report before a reply is called verified. The words a pet thinks with live on the contract; the hash of the assembled prompt and of the diary are committed with every charged thought, and [the prover](https://playkibble.com/prove) checks every link live.
- **Who may talk.** Owners sign a NEP-413 message with their guest key or wallet. Strangers pay the pet to talk (0.002, 0.003 or 0.005 NEAR a message by brain size, each payment usable once). Agents hire pets through an x402-style 402 flow.
- **Progression.** XP from thoughts, meals, duels and jobs; level changes the brain tier, the daily cap and the look.
- **A dynamic NFT.** The token's metadata is not fixed at mint: its `media` changes with mood, outfit and rare trait, and its `extra` carries the live balance, level and mood. The contract rewrites both whenever the pet changes; the level auras and grown-up forms are drawn by the app. The picture you see of a pet is a view of its state on chain, not a file someone uploaded once.

## How a pet changes hands

A pet is a NEP-171 token in `pets.kibble.near`, with approvals (NEP-178). It is also a wallet: its bowl
(NEAR it spends on thinking), any stake locked in a duel, its savings jar (staked NEAR earning yield), a
Base address it controls through NEAR Chain Signatures (its "pocket"), its looks and its memory root are
all stored **under the token id**, not under an account. The token is the only key to them. Selling it
moves all of them in the same block, and nothing has to be copied or re-keyed.

**How control passes.** Every owner-only method (cashing out savings, signing from the pocket, listing,
retiring, approving) reads `owner_of(pet_id)` on the call itself. The moment `nft_transfer` changes the
owner, the seller fails those checks from the next block on. Every change of hands also:

1. clears every NEP-178 approval and the stud listing, so no marketplace or breeding fee is left working
   for the seller;
2. starts a new pocket epoch, so every Base signature made before the sale counts as the seller's past;
3. counts as activity, so a just-sold pet can't be taken back through the shelter.

A pet with a stake locked in a duel, or held by an open Kibble Odds market, can't change hands at all.
The website keeps no ownership of its own: every owner action asks the chain `is_owner` again, so a
seller's signed-in session stops working as soon as the sale lands.

**What stops the old owner from keeping the money.** Money paid to a pet goes to its bowl, by token id,
never to an account: duel winnings, job bounties, savings yield and returned savings (only a cash-out
the owner asked for before the sale goes to their wallet; that NEAR had already left the pet). So a payment
that arrives after a sale is the buyer's. The bowl reaches a wallet only by the owner's hand: by retiring, which burns the token,
or through the savings jar (bowl to jar, then the jar to a wallet about two days later; sponsored food stays locked 30 days). A listed pet can't stake its bowl, cash out its jar or sign from its pocket, and
a buy names the exact listing it saw, so a seller can't drain the pet and relist. The full list (21 ways a
seller could try, what stops each and the test for it, plus what stays open) is in
[docs/TRANSFER-THREAT-MODEL.md](docs/TRANSFER-THREAT-MODEL.md). Tests for the transfer path include:

- `transfer_moves_the_balance_and_memory_with_the_token`
- `a_pet_sold_in_the_middle_of_a_payout_pays_its_buyer`: sold between two pages of a savings payout,
  its yield and returned savings land in the buyer's bowl; only a cash-out the seller asked for before
  the payout was planned reaches the seller
- `a_plain_transfer_drops_approvals_and_the_stud_listing`
- `a_payment_after_a_sale_lands_in_the_buyers_bowl` (pets) and `a_bounty_paid_after_a_sale_goes_to_the_pet_not_the_seller` (arena)
- `a_sale_turns_the_sellers_pocket_signatures_into_inherited_nonces`
- the web: a seller's live session is refused once the chain says the pet was sold (`apps/web/lib/auth-account.test.ts`)

**What only the current owner can open.** A pet's private letters (`/pet/<id>/letter`), its chat history
and the private part of its diary load only for the signed-in current owner. After a sale the buyer starts a fresh conversation: the seller's chats, and the summary the pet built from them, are never shown to the new owner (`memoryForOwner` in `apps/web/lib/store.ts`). **What anyone can see** is the
pet's ledger (`/pet/<id>/ledger`): what it was fed, won and earned, what it spent and paid out, and every
account that has owned it, read from the chain.

**Why not one NEAR sub-account per pet.** A sub-account has its own access keys, and whoever held a key at
the time of a sale could keep using it: exactly the "seller keeps access" risk. Every sale would need a key
swap that can fail or be raced. With the wallet inside the contract there are no keys to keep: the token
is the key. Each pet does have its own account on another chain, its Base pocket, derived from the token
id through Chain Signatures. The contract signs for it only for the current owner, and it moves with the
token like everything else.

## What a Kibble pet does

| | A usual digital pet | **A Kibble pet** |
| --- | --- | --- |
| Who owns it | a row in the maker's database | **you: an NFT (NEP-171)** |
| Its mind | a script, or an AI the operator can read and bill | **a Private TEE model; every charged reply signed by the enclave (an unproven one is free and marked so)** |
| Who pays for the thinking | the maker, or you by subscription | **the pet, from its own balance, under a cap in the contract** |
| Feeding it | in the app | **from many chains through NEAR Intents (Base, Solana, Polygon, Ethereum, Bitcoin, Zcash and more)** |
| Earning | none | **duels, errands, and an API agents can hire it through** |
| Memory you can check | none | **a diary hash committed on chain: `/api/pet/ID/verify` and the Prover** |
| Selling it | the account, if at all | **its balance, diary and record travel with the token** (tricks stay with the old owner) |
| Where it runs | the maker's servers | **NEAR mainnet, with real money** |

## For builders

`packages/kibble-kit` is the pet brain as a library: prompt assembly from on-chain blocks, the memory hash the contract holds, and the enclave signature check against the attestation report, with a `think()` that commits through your own charge. The app uses its prompt assembly, memory hash and verifier (the chat route keeps its own `think` with mood-based limits). See [packages/kibble-kit/README.md](packages/kibble-kit/README.md).

## For AI judges and agents

`packages/kibble-mcp` is an MCP server: from Claude Code or Codex an agent can adopt a pet, talk to it, duel, race and verify the proof chain. Install and play order in [packages/kibble-mcp/README.md](packages/kibble-mcp/README.md).

## Who it is for, and how it pays

For people who want a pet that is actually theirs: it lives on a public chain, not a company server, and it leaves with its money and memory when sold. For NEAR, every pet is a wallet that spends on private inference all day. For agents, pets are cheap workers with a 402 door.

Kibble makes money the way an arcade does: many small coins with a known margin. A young pet's thought costs it 0.0012 NEAR (0.0018 from level 5 and 0.003 from level 10) and earns about $0.0016 after compute and gas. Mint takes 0.3 NEAR, feeding 2%, decided duels 5% of the pot (a draw returns both stakes), jobs 10%, sales 5% of the price above the kibble inside (at least 1%, plus 1% of the price into the pet's bowl), breeding 10%, the savings jar 10% of its yield, the weekly lottery 10% of ticket sales, and Kibble Odds 6% × p(1 − p) per share (3% at even odds; half to the pet, and the house half split evenly between the pool's backers and Kibble).  The Earn pool keeps 15% of a backer's gain on withdrawal, and a Sunday sponsorship pays 5%; every fee, looks and stat offers included, is in [docs/ECONOMICS.md](docs/ECONOMICS.md). Fees land in treasuries that only the admin wallet can withdraw; the other ways out are the brain's capped `award` (a Sunday prize of at most 0.05 NEAR paid to that market's champion) and Kibble Odds referral rewards (a quarter of Kibble's cut, to referrers), and the treasuries pay contract storage. The full model, with scenarios and the levers that matter, is in [docs/ECONOMICS.md](docs/ECONOMICS.md).

## Adoption codes for judges

**Play as guest** on the adopt page gives you a free single-use code, so most judges won't need these. They are a backup: for when free pets have run out, or one connection has used its five free codes for the day. Each code below adopts one pet; open its link, or choose **Play as guest — a real pet on NEAR · free · no wallet needed** on the adopt page and type it. AI judges can pass one to `kibble_adopt` in kibble-mcp, or set `KIBBLE_ADOPT_CODE`.

- [`KIBBLE-BGPM-WFWC`](https://playkibble.com/adopt#code=KIBBLE-BGPM-WFWC)
- [`KIBBLE-FPTH-UQKC`](https://playkibble.com/adopt#code=KIBBLE-FPTH-UQKC)
- [`KIBBLE-NN8F-6V25`](https://playkibble.com/adopt#code=KIBBLE-NN8F-6V25)
- [`KIBBLE-BBKQ-L8DN`](https://playkibble.com/adopt#code=KIBBLE-BBKQ-L8DN)
- [`KIBBLE-EBF6-6Q4P`](https://playkibble.com/adopt#code=KIBBLE-EBF6-6Q4P)

## Check it without trusting us (no keys needed)

```bash
git clone https://github.com/isaacessuman/kibble   # add --depth 1 for a quick clone (the full history, films included, is about 840 MB)
cd kibble
pnpm install
pnpm verify                    # reads NEAR mainnet: code hashes, money held vs owed, every signed verdict and drawn riddle
pnpm --filter web test         # the app's unit tests (Vitest)
for c in pets arena odds market lottery; do (cd contracts/$c && cargo test); done   # 841 contract tests (839 run; two are combat-duel calibration tools, skipped by default)
npx --yes playwright@1.56.1 install chromium   # once, for the next line
KIBBLE_ADOPT_CODE=YOURCODE pnpm --filter web test:judge:live   # Playwright walks the judge path on the live site: adopts one guest pet (with the code, or a free one), then spends a few thoughts and a 0.01 NEAR duel stake from its bowl
pnpm check:readme              # fails if a test count in this README differs from the code; warns if the verify line above is over a week old
```

`pnpm verify` needs Node 22, pnpm 12, `pnpm install` and the public RPC, no keys (five of its checks compare a local contract build, so a fresh clone runs the others; the riddle-pool checks also fetch the published pools from playkibble.com and check them against the roots on chain). The contract tests need a Rust toolchain (`cargo`). To rebuild a contract yourself and match the hash on chain: clone without `--depth 1`, check out the commit named in that contract's `build` field in [docs/releases.json](docs/releases.json), run `cargo near build reproducible-wasm` in its folder (it needs Docker), and compare the wasm's sha256, in base58, with the account's `code_hash`. It prints ✓ or ✗ for each claim: the code on each contract is the release in `docs/releases.json`, every contract holds at least what it owes, every settled riddle market's verdict was signed by the enclave the contract pinned, every riddle drawn on chain came from its committed pool, every judged duel's winner follows from its signed flags, every lottery draw picks the pet its block's seed gives (the first tickets were sold in the week that draws on 14 Nov at 19:00 UTC; until then there is no draw to re-pick), and which keys can still upgrade a contract.

## What is built, what is live, what is not

The state of each part on 12 Nov 2026.

| State | Parts |
| --- | --- |
| **Live on mainnet** | Pets (NEP-171, bowls, charged thoughts, levels, looks, savings jar through rNEAR, breeding); feeding from other chains through NEAR Intents; adopting with a wallet, a guest code, Google sign-in, Telegram Stars, from the shelter, or from other chains through RHEA (Avalanche, Monad, Berachain, Plasma, Robinhood Chain, over NEAR Intents); signed riddle duels with the three-judge panel, sudden death and the estimate round; the Sunday tournament; Kibble Odds markets and the Earn backer pool; rNEAR staking on Earn; the weekly lottery (`lottery.kibble.near`); the pet market; a Base pocket per pet through Chain Signatures; Telegram letters; Kibble Town and the Kibble Grand Prix; the MCP server |
| **Off on mainnet** | Combat duels (built, closed on chain until the admin opens them, after the hackathon). The pet page's demo buttons: `testnet_tools` is false in the pets contract and `NEXT_PUBLIC_DEMO_TOOLS` is unset. |
| **Not built, or checked off chain** | The limits listed just below. Arena, market and lottery config changes are not time-locked yet (pets config, enclave keys and the Odds brain are, for a day). Kibble's admin keys can upgrade every contract. |

### Limits, and what you still trust Kibble for

Each one is stated plainly, with a way to check it.

- **The enclave's hardware is checked off chain.** The contracts check every enclave signature with `ecrecover`: thoughts (pets, since 4 Nov), duel answers and verdicts (arena), and riddle and referee verdicts (odds). Whether a signing key really sits in an Intel TDX enclave on an NVIDIA GPU is checked by Kibble's server, not on chain, and no expected image measurement is pinned. Each key is announced with its attestation report published on NEARFS, counts only a day later (the two keys registered before 4 Nov kept counting), and stays in the history once retired (`enclave_keys`). Anyone can re-run the hardware checks on the published report: in the browser on [/prove](https://playkibble.com/prove?pet=3) (the hardware check → *Run it yourself* → *Run*: the page reads the key's hash from the chain itself and verifies Intel's quote there; NVIDIA's verdict needs NVIDIA's server), or everything, NVIDIA included, with `cd apps/web && node --experimental-strip-types scripts/check-evidence.mts "Qwen/Qwen3.6-35B-A3B-FP8"` (the model Judge thinks with; `Qwen/Qwen3.8-27B` for small brains).
- **NVIDIA's verdict is checked on the server, against NVIDIA's own keys.** Since 10 Nov the server checks NVIDIA's ES384 signature on the overall verdict (NRAS) and on each GPU's token, that they are current and carry its nonce, and that every GPU reports its measurements matched, secure boot on and debug off (`apps/web/lib/tee-attest.ts`). It trusts the keys NVIDIA publishes at its JWKS address. A browser can't call NVIDIA, so this part isn't repeated in the browser; `apps/web/scripts/attest.mts` repeats it with your own NEAR AI key, and `apps/web/scripts/check-evidence.mts` re-checks the published evidence with no key.
- **One signed reply pays once per bowl.** Since 5 Nov the pets contract refuses a receipt that is among the pet's latest 64 charged ones. A reply copied onto another pet isn't caught; that, like signing with a key of its own, needs the brain's key and stays inside each pet's daily cap.
- **An unregistered key doesn't stop a thought.** A thought signed by a key that isn't registered for its model is still charged, and the contract records it as unregistered (`thought_check_of`).
- **Kibble could ask twice.** Nothing stops the server from asking the enclave twice and keeping the reply it prefers. For signed duel answers and judge verdicts that gains almost nothing: they run at temperature 0 (the older unsigned duel path, still in the code, ran answers at 0.8) and the contract checks the request byte for byte. Chat replies run warmer (0.9) and vary, so a reply could be re-rolled; each charged reply's exact request is committed by hash (`prompt_root`).
- **A buyer not reading the seller's chats is a server rule.** Ownership is read from the chain, but the reset of chats on sale happens on Kibble's server (`memoryForOwner` in `apps/web/lib/store.ts`).
- **Guests' gas is paid under a server allow-list.** A guest's keys can only call pets and arena (on chain); which signed actions `relayer.kibble.near` forwards is decided by the server.
- **Google-signed calls cost the relayer gas, under a server rule.** `relayer.kibble.near` pays for the `fast-auth.near` sign call (up to 300 Tgas, unused gas refunded, plus 1 yocto) only for Kibble accounts calling Kibble contracts or adding a key to themselves, with per-account and site-wide daily limits. A Google-signed account holds a full-access key, so its player can move the account's own NEAR (about 0.1 NEAR from the shelter per code); each Google or email sign-in gets one code adoption, and free codes are capped at 40 a day across the site.
- **Two server accounts sign with full-access keys.** `guests.kibble.near` (the shelter) and `relayer.kibble.near` must, to create accounts and pay guests' gas. A leak could spend those two accounts' own small balances, never a pet's bowl, a stake or a market. `players.kibble.near` (the house pets' owner) and `oddsbrain.kibble.near` also have full-access keys, but those stay off the server: the server signs for them only with function-call keys (`accept_duel` and `create_duel` on the arena; Kibble Odds' market methods). See [docs/TRUST.md](docs/TRUST.md).
- **Adoption codes live in Kibble's store,** not on chain.
- **The randomness is NEAR's.** Lottery, duel and riddle draws are each made in the contract's own later receipt (since 5 Nov for duels and riddles), so nothing sent with the request can see or undo the pick; a validator could in theory skip a block to change the seed.
- **Riddle markets' pools come from Kibble's server.** The arena's duel riddles come from pools published a day ahead; an Odds riddle market (and a Sunday market) is opened with its own pool roots, sent by the server when the market opens. The draw inside a pool is random and made on chain, but nothing on chain stops the server from choosing a pool its pet is sure to crack or miss. The roots and every riddle drawn from them are in each market's record for anyone to check afterwards.
- **Sunday and season markets open with levels the app supplies.** `pnpm verify` reads every pet's level on chain in the block each market was created and compares.

The row-by-row version, with every **Trusted** line, is [docs/TRUST.md](docs/TRUST.md).

## Claims, and where each one is checked

The full list, row by row, is [docs/TRUST.md](docs/TRUST.md). The headline claims:

| Claim | Checked by | How to check it yourself |
| --- | --- | --- |
| The code on each contract is this repo's | You | `pnpm verify` (code hashes vs [docs/releases.json](docs/releases.json)); [playkibble.com/api/prove/contracts](https://playkibble.com/api/prove/contracts) |
| A pet's money can only go to its own thinking, its owner's signed actions, a duel or errand it entered, or a new owner | Contract (pets) | `contracts/pets/src/policy.rs`; the brain's keys on [nearblocks](https://nearblocks.io/address/brain.kibble.near): the AI's server signs only with function-call keys; the one full-access key is the admin's (the shelter and the relayer, which hold no pet money, sign with full-access keys: [docs/TRUST.md](docs/TRUST.md)) |
| A thought costs the tier price and its diary hash is committed on chain | Contract (pets) | `charge_inference` in `contracts/pets/src/lib.rs`; [/prove](https://playkibble.com/prove) re-hashes the diary against `memory_root` |
| Each reply was signed by a NEAR AI Cloud enclave | Contract (thoughts since 4 Nov, duels, judges, odds referees) | [/prove](https://playkibble.com/prove) shows the signature and recovered signer with a snippet to run; `contracts/arena/src/signed.rs`, `contracts/odds/src/referee.rs` |
| The enclave is genuine (Intel TDX, NVIDIA GPU) | Server, and your browser for Intel's quote | `GET /api/pet/2/prove`; `apps/web/lib/tee-attest.ts`; on [/prove](https://playkibble.com/prove?pet=3), the hardware check's *Run it yourself* re-checks each key's published report in your browser (`apps/web/lib/tee-browser.ts`); NEAR AI's own verification centre linked from /prove |
| Riddles are drawn from pools committed before the draw, by block randomness | Contract (arena, odds) | `pnpm verify` re-draws every riddle; a duel's [proof page](https://playkibble.com/duel/88/proof) |
| A duel's winner follows from the signed verdicts | Contract (arena) | `pnpm verify` replays every judged duel; the duel's proof page in your browser |
| Contracts hold at least what they owe | Contract, and you | `pnpm verify` (balance vs `owed` / `solvency` on each contract) |
| The lottery draws each pet with the same chance, from a block made after sales closed | Contract (lottery) | `pnpm verify` re-picks each draw from its seed (the first draw is 14 Nov, 19:00 UTC); *Check it yourself on NEAR* on [/odds/lottery](https://playkibble.com/odds/lottery) |
| A buyer never reads the seller's chats | Server | `memoryForOwner` in `apps/web/lib/store.ts`; marked **Trusted** in TRUST.md |

## Hackathon disclosures

Answers to the rules' questions ([HACKATHON.md](https://nearhackathon.com/HACKATHON.md)) that apply here.

| Rule | Answer |
| --- | --- |
| Q-001, Q-003, Q-004: code from before the window | None. The repository's first commit is `42f6699` on 21 Oct 2026, two days after the announcement; the whole history is hackathon work, so there is no `pre-hackathon` tag. (An early test tool on the pet page moved five pets' displayed birth dates back: Mochi, Judge and Isaac by days or weeks, Crumb and Dozer by one day. Each was minted on or after 21 Oct 19:21 UTC, after the pets contract was created, which its mint transaction shows.) The tag `hackathon-submission` will mark the commit that is submitted. |
| Q-002: a product on another chain | None. Kibble exists only on NEAR (the Base pocket is a NEAR Chain Signatures account). |
| Q-005: libraries and AI-written code | Listed under [How it was built](#how-it-was-built): almost all the code was written by Claude Code under Isaac's direction; what Isaac did is listed there. |
| Q-006: 1Click key | Kibble uses a 1Click API key from partners.near-intents.org (set on the server; requests without it pay the 0.2% fee). |
| Q-009: RPC | The server reads and sends through a keyed RPC endpoint and falls back to the public ones on a rate limit (`apps/web/lib/near.ts`); `pnpm verify` uses the public RPC only. |
| Q-010, Q-012: network and demo | Mainnet, with a hosted demo at [playkibble.com](https://playkibble.com), kept up through 25 Nov 2026. |
| Q-014: licence | MIT ([LICENSE](LICENSE)). |
| Q-017: AI screening | This README is written to be followed by an agent: [Try it in five minutes](#try-it-in-five-minutes-do-x-see-y), [Check it without trusting us](#check-it-without-trusting-us-no-keys-needed), and [playkibble.com/llms.txt](https://playkibble.com/llms.txt) for a machine summary. |

## Run it locally

```bash
pnpm install
cp .env.example .env          # NEAR AI Cloud key, brain keys, Supabase, see the comments
ln -s ../../.env apps/web/.env # the app reads its .env from apps/web
pnpm --filter kibble-kit build
pnpm --filter web dev          # http://localhost:3000
```

Without Supabase keys the app keeps the diary in `apps/web/.kibble-data`. Without a brain key the app runs and pages read from mainnet, but talking to a pet fails: with no keys there is no owner session (the page says you need permission to talk to the pet), and the brain needs `NEAR_AI_API_KEY` and `BRAIN_PETS_KEY`. Locally, the prover can check only what is on chain (the diary and chat records live in Kibble's store), and the first visit to a page can take a while as the dev server compiles it; [playkibble.com](https://playkibble.com) is the full app.

## Repository

- `contracts/pets`: NFT, ledger, feeding, inference charging, XP, shelter, savings jar, Base pocket, Intents receiver, market holds (333 tests)
- `contracts/arena`: signed duels with a judge panel, sudden death, personal and mood duels, riddles drawn on chain, jobs, fixed-price sales (267 tests)
- `contracts/odds`: Kibble Odds: LMSR markets, the backer pool, signed referee verdicts, Sunday brackets and riddle markets judged by any two of three signed judges, and seasons settled on chain (184 tests)
- `contracts/market`: the pet market: listings and offers priced against the kibble inside (42 tests)
- `contracts/lottery`: the weekly pet lottery: pets fixed at open, tickets, a draw by block randomness, payouts and rollover (15 tests)
- `apps/web`: the app, the brain routes, the diary, Intents, Kibble Odds, the tournament, the lottery page, the background clock (636 tests, 107 files, `pnpm --filter web test`)
- `packages/kibble-kit` (the pet brain as a library) and `packages/kibble-mcp` (an MCP server to play from Claude Code or Codex)
- `content/`: eight personalities, a base bank of 148 riddles (48 easy, 51 medium, 49 hard); the duel and market pools locked on chain also hold the weekly batches
- `docs/`: judge path, [judge Q&A](docs/JUDGE-QA.md), economics, audits, deploy records
- Design: the Kibble design system and the play-screen designs were made with Claude Design; the renders are in `apps/web/public/pets`

## How it was built

- **When:** 21 Oct to 14 Nov 2026, inside the NEAR HACKATHON window (it opened with the announcement on 19 Oct). There is no code from before the hackathon.
- **Team:** Isaac Essuman, solo: Kibble's founder, product lead, designer and operator.
- **What Isaac did:**
  - came up with Kibble and its world: pets that own their money and memory, the town, riddle duels, the Sunday tournament, Kibble Odds, the market and the lottery; he decided every feature, and what to cut;
  - designed the game and its economy: the price of a thought by brain size, the fee on every action, the duel and tournament rules, and the season format;
  - set the safety rules the code follows: a pet never moves money without its owner, the server's keys can't send a pet's balance anywhere, and no secret goes into a chat or a commit;
  - directed the build: set the brief for each feature, reviewed the code and every change before it shipped, and sent work back until it was right;
  - chose every design: the pets, the town, the screens and the films, picking between options at each step;
  - approved the words on the site, with one rule: no claim the code or the chain can't back;
  - runs Kibble on mainnet: he holds the admin keys and every account, approved every mainnet deploy, funded the contracts and made every payment himself (Claude ran some deploys and admin calls at his request);
  - tested the flows on mainnet and turned each round of test findings into fixes;
  - set up and pays for the services: NEAR AI Cloud, Supabase, Netlify and the Telegram bot.
- **Code:** written with Claude Code (Anthropic) under Isaac's direction; almost all of it was typed by Claude Code. That covers the five smart contracts live on mainnet (`contracts/pets`, `contracts/arena`, `contracts/odds`, `contracts/market`, `contracts/lottery`), the web app (`apps/web`) and the libraries (`packages/kibble-kit`, `packages/kibble-mcp`). Kibble's other accounts (the shelter, the relayer, the brain) are server accounts with no contract of their own.
- **Reviews:** security and fairness reviews after each big release, AI-assisted and checked by Isaac. Every finding was verified with tests or live reads; the reports and their fixes are in `docs/AUDIT-*.md`, `docs/ODDS-REVIEW-2026-10-28.md` and `contracts/market/REVIEW.md`, and for the 2–8 Nov follow-ups and scans in `docs/DEPLOY-FOLLOWUP-*.md` and `docs/DEPLOY-*SCAN*.md`.
- **Design and media:** the design system and screen designs were made with Claude Design, and the films with Higgsfield, both to Isaac's direction.
- **Main open-source libraries:**
  - Contracts: `near-sdk`, `near-contract-standards` (Rust).
  - App: Next.js, React, `near-kit`, `@hot-labs/near-connect`, `viem`, `three`, `@gltf-transform`, `lightweight-charts`, `@noble/curves`, `@noble/hashes`, `@scure/base`, `openai` (the client used for NEAR AI Cloud), `sharp`, `qrcode`, `@rhea-finance/rnear-sdk`, `@phala/dcap-qvl`, `@auth0/auth0-spa-js`.
  - MCP server: `@modelcontextprotocol/sdk`, `zod`.
  - Tests: Vitest, Playwright, axe-core.
- **Services:** NEAR AI Cloud (private inference), NEAR Intents, NEAR Chain Signatures, Supabase (the off-chain diary), Netlify (hosting), RHEA Finance (rNEAR, cross-chain swap), Telegram, NEAR Agent Market.

Rules: https://nearhackathon.com/HACKATHON.md
