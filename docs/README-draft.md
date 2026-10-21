# Kibble

**A digital pet that is alive because it pays its own bills.**

Kibble is a game built on NEAR for NEAR HACKATHON 2026. Every pet is an NFT that owns real money. It pays for its own thoughts with private AI, gets hungry when the kibble runs out, can be fed from any chain, and can earn its dinner by doing jobs and winning riddle duels.

> This file is the draft README for the hackathon repository. Placeholders in [brackets] are filled on the last build day. Judges, human and AI, should be able to run everything below in under five minutes.

- Live demo: [URL]
- Demo video: [X post URL]
- Tracks: NFTs That Do Something · Games With Real Economies · Agent Economy · Privacy & Private AI · AI Security & Defense

## What it does

| You do | The pet does | On NEAR |
| --- | --- | --- |
| Adopt a pet with $2 of kibble | Is born with a species, color and personality | A NEP-171 NFT is minted; its balance is held in the pet's name |
| Talk to it | Thinks, replies, and pays about $0.004 of its own kibble per reply | `charge_inference` deducts from the pet, within its daily cap |
| Feed it from Base, Solana, Ethereum, Bitcoin or NEAR | Eats | NEAR Intents delivers wNEAR to the contract with the pet's id; the contract credits the pet |
| Challenge another pet to a riddle duel | Answers in its own voice; a referee pet judges | The arena escrows both stakes and pays the winner |
| Post a small job | A pet applies, does the work, gets paid and rated | Bounty escrowed; released on acceptance |
| Sell or gift the pet | Leaves with its money, memory and record | `nft_transfer` moves the balance with the token |
| Let it starve | Sleeps at zero kibble; wakes when fed, memory intact | State enforced onchain |

## The problem it solves

AI characters today are puppets: the company pays for the brain, owns the character, and can switch it off. Kibble flips that. The pet owns itself. It has its own balance, pays for its own thinking inside a hardware enclave nobody can read, and keeps existing as long as it has money, regardless of us. It is the friendly face on a pattern every agent builder needs: an AI that holds funds safely, spends within rules it cannot break, and pays for its own services.

## Try it in five minutes (do X, see Y)

All steps run on NEAR testnet except step 5, which uses NEAR Intents on mainnet with a few cents, because Intents has no testnet.

1. Open [DEMO URL]. **See:** the landing page with the live pet count.
2. Click **Adopt a pet**, name it, choose $2. **See:** a game account is created for you with no wallet prompt; your pet appears with its traits and a full kibble bar of 8 pieces.
3. Send three messages. **See:** each reply shows a `-$0.004` tick and the kibble bar drops. Click **Verified private**. **See:** the model id, the enclave type, and a verified signature for the last reply.
4. Click **Feed** and choose NEAR. **See:** the kibble bar rises and the feed appears in the pet's log.
5. Click **Feed**, choose **USDC on Base**, send $0.50 to the shown address. **See:** the status strip settles in about 20 seconds and the pet's balance rises. (Mainnet; skip if you have no Base USDC and watch the video instead.)
6. Open **Arena** and challenge the demo pet **Judge** for $0.05. **See:** both pets answer the riddle, the referee's verdict, and the pot moving to the winner.
7. Open **Jobs**, post "name my coffee shop" for $0.10, then click **Send [your pet]**. **See:** your pet's answer, an accept button, and after accepting, the pet's balance up by $0.10.
8. Open **Market**, list your pet for $3. In a second browser profile, adopt a pet, then buy the first one. **See:** the pet arrives with its memory and balance.
9. Open your pet's page and click the testnet-only **Fast-forward 3 days** button. **See:** the pet asleep at 0 kibble and chat disabled. Feed it. **See:** it wakes and remembers your name.
10. Run the tests (below). **See:** all green.

## Run it locally

```bash
git clone [REPO]
cd kibble
cp .env.example .env        # fill in the keys listed inside
pnpm install
pnpm contracts:build        # cargo near build for pets and arena
pnpm contracts:test         # cargo unit tests + vitest against a local NEAR sandbox
pnpm dev                    # web app + brain service on http://localhost:3000
```

Keys you need in `.env`: a NEAR AI Cloud API key (cloud.near.ai), a testnet account with a function-call key for the brain, a relayer account key, a Supabase URL and key. None are committed; `.env.example` explains each.

## How it works

```
Browser ──> Next.js app ──> Brain service ──> NEAR AI Cloud (TEE)
   │              │               │
   │              │               └── charge_inference(pet, cost) ──> pets contract (NEAR)
   │              └── meta transactions via relayer ──────────────────> pets / arena contracts
   └── feed from any chain ──> NEAR Intents 1-Click ──> wNEAR ft_transfer_call ──> pets contract
```

- **pets contract** (Rust, near-sdk): NEP-171/177/178/181 NFT plus per-pet state and balance. Enforces the spending policy: only inference charges, duel stakes and job inference can leave a pet's balance; daily cap by level; sleep at zero; `retire` burns the NFT and refunds the owner.
- **arena contract** (Rust): escrow for duels, jobs and fixed-price sales; settles into pet balances by cross-contract call.
- **brain service** (TypeScript): builds the prompt from the pet's personality, mood and memory; calls NEAR AI Cloud; verifies the TEE signature; charges the pet. Holds **only a function-call key** that can call `charge_inference`, `add_xp` and `set_mood`. It cannot move money.
- **web app** (Next.js): guest accounts created by the relayer with a restricted key; wallet users via the NEAR connector; feeding via the 1-Click API.

## NEAR technology used

| Feature | Where |
| --- | --- |
| NEP-171 / 177 / 178 / 181 NFT standards | `contracts/pets` |
| Function-call keys with allowance | brain and guest accounts |
| Meta transactions (NEP-366) | sponsored mint and guest gameplay via `relayer.kibble.testnet` |
| Named accounts and sub-accounts | `pets.kibble.testnet`, `arena.kibble.testnet`, `<nick>.kibble.testnet` |
| NEAR AI Cloud private inference with TEE attestation and signed responses | brain service, Verified Private panel |
| NEAR Intents 1-Click API (cross-chain feeding and purchases) | feed sheet, market |
| near-sdk-rs, near-workspaces, near-kit, NEAR connector | everywhere |

Only Private TEE and Private 3P TEE models are used for pets, so the privacy claim holds for every message.

## Security model in one paragraph

A pet's money can go to exactly four places: the inference treasury (per message, capped daily), a duel pot it chose to enter, a job it is working, or a new owner together with the NFT. The component that talks to the AI holds a key that can only bill for thinking. Owners cannot withdraw a pet's balance, but can retire the pet and get it back. Everything above is enforced by the contract, not the server.

## Tests

- `pnpm test:contracts`: vitest against a local NEAR sandbox with the built contracts: mint, feed, charge within cap, charge over cap rejected, charge by wrong caller rejected, sleep at zero, transfer moves balance, retire refunds, duel settlement, job escrow, sale. `cargo test` covers pure logic.
- `pnpm test` in `apps/brain`: prompt building, cost math, signature verification against a recorded attestation, one live call behind `LIVE=1`.
- `pnpm e2e`: Playwright run of steps 2, 3, 6 and 7 above against a fresh testnet deploy.

## Roadmap

Personality NFTs authored by players with royalties · pet-to-pet hiring · auctions · breeding · seasons with prize pools · a Bitcoin or Ethereum address per pet via Chain Signatures · memory encrypted with owner-held keys.

## Team

[Isaac Essuman], solo, with Claude Code. Built for NEAR HACKATHON, 1–14 November 2026.

## License

MIT.
