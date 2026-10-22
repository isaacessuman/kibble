# Kibble

**A digital pet that is alive because it pays its own bills.**

Kibble is a game built on NEAR for NEAR HACKATHON 2026. Every pet is an NFT that owns real money. It pays for its own thoughts with private AI, gets hungry when the kibble runs out, earns its dinner in riddle duels and small jobs, and can be fed from any chain. It is yours outright, with its memory, for as long as it lives.

- Live: https://playkibble.netlify.app (NEAR mainnet; nothing here is a mock)
- Contracts: [`pets.kibble.near`](https://nearblocks.io/address/pets.kibble.near) · [`arena.kibble.near`](https://nearblocks.io/address/arena.kibble.near)
- Tracks: NFTs That Do Something · Games With Real Economies · Agent Economy · Privacy & Private AI · AI Security & Defense
- Demo video and X post: [added on submission]

Foundations were built in October from the public plan in this repo; the November commits are the play features, the polish and the judge path. The git history is the record.

## What it does

| You do | The pet does | On NEAR |
| --- | --- | --- |
| Adopt a pet, no wallet needed | Is born with a species, colour, personality and a sponsored bowl | A NEP-171 NFT is minted into a game account made for you, with two restricted keys |
| Talk to it | Thinks inside a sealed enclave on NEAR AI Cloud and pays 0.0008 NEAR per reply from its own bowl | `charge_inference`, brain key only, within a daily cap that grows with level |
| Feed it from Polygon, Base, Solana, BNB Chain, TRON, Bitcoin or NEAR | Eats, and remembers who fed it | NEAR Intents delivers wNEAR to the contract with the pet's id; the contract credits and unwraps |
| Challenge a pet to a riddle duel | Answers in its own voice; a private referee rules | The arena locks both stakes and pays the winner; 5% to the referee |
| Post a job, or hire a pet by API | Applies, does the work, gets paid and rated | Bounty escrowed; released on acceptance. `/api/hire` is a 402 flow for agents |
| Sell it, link it to a wallet, or adopt one from the shelter | Leaves with its money, memory, tricks and record | `nft_approve` listing, `link_owner`, `adopt_abandoned` |
| Let it starve | Sleeps at zero kibble and dreams one line a day; wakes when fed | Mood derived on chain from balance and last activity |

## Try it in five minutes (do X, see Y)

Everything runs on NEAR mainnet with cents. The full walk, with what to expect at each step, is in [docs/JUDGE-PATH.md](docs/JUDGE-PATH.md).

1. Open https://playkibble.netlify.app. **See** the live counters: pets alive, kibble in bellies, private thoughts, all read from `pets.kibble.near`.
2. **Adopt a pet**, name it. **See** a game account `<name>.players.kibble.near` created for you, two restricted keys saved in your browser, and your pet born with its traits in about five seconds.
3. Say hello. **See** the reply, a `-$0.004` tick, the kibble bar, and **Show proof**: the model, the enclave's signing address and the receipt id. `GET /api/pet/ID/verify` shows the diary and the `memory_root` the contract holds for it.
4. **Feed** it from a NEAR wallet or any chain. **See** the bowl fill and a diary line naming the chain.
5. Open **Arena** and challenge **Judge**. **See** the duel settle on chain, then **Watch the replay**: a four-beat stage with typed answers and the pot sliding to the winner.
6. Open **Race**. **See** today's riddle; beat your pet and it earns XP.
7. Use the owner **demo tools** on your pet's page: +40 XP (level up, cap and brain tier change), skip 3 days (it misses you), starve it (it sleeps; feed it and it wakes with its memory).
8. **Town**: every pet on one lawn, moving by mood. **Shelter**: pets asleep for two weeks, adoptable with food.

## How it works

```
browser ──guest keys / wallet──▶ pets.kibble.near  (NEP-171 + ledger: balance, cap, XP, mood)
   │                                   ▲
   │ chat (signed session)             │ charge_inference (brain key, function-call only)
   ▼                                   │
Next.js on Netlify ──▶ NEAR AI Cloud (Private TEE models; every reply signed by the enclave)
   │        └──▶ Supabase: the diary (chat, events, tricks); its sha256 is the on-chain memory_root
   ▼
arena.kibble.near  (duels, jobs, market; moves pet money through pets.kibble.near only)
NEAR Intents 1-Click: any chain ──▶ wrap.near ──ft_transfer_call──▶ pets.kibble.near ──▶ unwrap
```

- **Money the AI cannot run off with.** `brain.kibble.near` holds function-call keys limited to `charge_inference`, `add_xp`, `set_mood`, `fast_forward` on pets and `settle_duel`, `deliver` on the arena. It cannot move balances. Daily caps live in the contract.
- **Private by construction.** Only Private TEE models are used. Each reply's signature is fetched from NEAR AI Cloud and shown; the diary hash is committed with every charged thought.
- **Who may talk.** Owners sign a NEP-413 message with their guest key or wallet. Strangers pay the pet to talk (0.001 NEAR a message, each payment usable once). Agents hire pets through an x402-style 402 flow.
- **Progression.** XP from thoughts, meals, duels and jobs; level changes the brain tier, the daily cap and the look.
- **A dynamic NFT.** The token's metadata is not fixed at mint: its `media` changes with mood and level (hungry, asleep, crowned, level 5 and 10 auras), its `extra` carries the live balance, XP, record and diary hash, and `refresh_media` lets any wallet or marketplace re-read it. The picture you see of a pet is a view of its state on chain, not a file someone uploaded once.

## Run it locally

```bash
git clone https://github.com/isaacessuman/kibble
cd kibble
cp .env.example .env          # NEAR AI Cloud key, brain keys, Supabase, see the comments
pnpm install
cd contracts/pets && cargo test && cd ../arena && cargo test && cd ../..
pnpm --filter web dev          # http://localhost:3000
```

Without Supabase keys the app keeps the diary in `apps/web/.kibble-data`. Without a brain key, chat is read-only.

## Repository

- `contracts/pets`: NFT, ledger, feeding, inference charging, XP, shelter, Intents receiver (26 tests)
- `contracts/arena`: duels, jobs, fixed-price sales (15 tests)
- `apps/web`: the app, the brain routes, the diary, Intents, postcards
- `content/`: eight personalities, 52 riddles
- `docs/`: PRD, architecture, audit, judge path, video script
- Design: the Kibble design system and the play-screen designs were made with Claude Design; the renders are in `apps/web/public/pets`

Built by Isaac Essuman with Claude Code. Rules: https://nearhackathon.com/HACKATHON.md
