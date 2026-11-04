> **Historical (20 Oct 2026).** Kept for the record; numbers, networks and plans here are out of date. What is live now is in the [README](README.md) and [docs/TRUST.md](docs/TRUST.md).

# Kibble — Research Spikes (20 Oct 2026)

Findings from the pre-hackathon research, with the decision taken for each. Sources are the NEAR agent skills installed in `.agents/skills` (NEAR's own, current docs), live API calls, and the linked pages.

## 1. Social / wallet-less login

**Finding.** There is no official email or social login for NEAR apps today.
- FastAuth (email login from 2023) is not referenced anywhere in current docs or the official skills. Treat it as gone.
- MyNearWallet is being sunset on 31 Oct 2026 (announced by @NEARProtocol). Do not recommend it.
- The official connector is `@hot-labs/near-connect` with the `near-connect-hooks` React package. Wallets: HOT Wallet, Meteor, Nightly, Intear, NEAR Mobile, OKX, WalletConnect. All wallet-based.
- near.com offers passkey accounts ("no email, no KYC"); HOT Wallet onboards through Telegram. Both are still "go get a wallet" from a player's point of view.

**Decision: guest accounts, built by us, plus wallet connect for power users.**
1. Player clicks "Adopt a pet". The browser generates an ed25519 keypair and stores it in `localStorage`.
2. Our relayer (`relayer.kibble.testnet`) creates `<nickname>.kibble.testnet` with that public key as a **function-call key limited to the `pets` and `arena` contracts**, and sponsors the mint. No wallet, no seed phrase, no gas. The player never sees the chain.
3. Later, "Link a wallet" (HOT Connect) lets the player transfer the pet to a real account they control. Until then the guest key is the only key, so the account can only play the game, which is also a fine security story.
4. Wallet users skip step 1–2 and connect directly.

This is honest about custody in the README: a guest pet lives in a game account until the player links a wallet. near-kit supports `createAccount` and `addKey` with function-call restrictions, so this is a few lines.

## 2. NEAR Intents 1-Click: feeding a specific pet from another chain

**Finding.**
- Base URL `https://1click.chaindefuser.com/v0`. Endpoints: `GET /tokens`, `POST /quote`, `POST /deposit/submit`, `GET /status`.
- No testnet. `dry: true` returns a real quote without a deposit address; `dry: false` commits and returns a deposit address valid ~10 minutes.
- No API key needed. Without one, a 0.25% fee; with one, 0.20% (0.01% for stablecoin pairs). Keys from https://partners.near-intents.org/.
- Destination for NEAR is wrapped NEAR: `assetId = nep141:wrap.near` (24 decimals). Live token list has 205 assets across EVM chains, Solana, TON, Stellar, Tron, Bitcoin, NEAR.
- `customRecipientMsg` makes 1-Click deliver via `ft_transfer_call` with a message, so the recipient contract's `ft_on_transfer` receives it. Docs warn funds are lost if the recipient does not implement `ft_on_transfer`.
- `appFees: [{ recipient, fee }]` collects our fee in basis points, split with 1-Click. `referral: "kibble"` tags our volume in their analytics.

**Decision.**
- Quote with `destinationAsset: "nep141:wrap.near"`, `recipient: "<pets contract>"`, `customRecipientMsg: '{"pet_id":"42"}'`, `referral: "kibble"`, `appFees: [{ recipient: "treasury.kibble.near", fee: 200 }]` (the 2% feeding fee).
- The `pets` contract implements `ft_on_transfer`, accepts only `wrap.near` as sender token, parses `pet_id`, credits the pet's ledger, and calls `near_withdraw` on `wrap.near` to unwrap into native NEAR so all pet balances are one unit. The contract must `storage_deposit` on `wrap.near` once at deploy.
- Development and tests use `dry: true` quotes and a mocked settlement. The real cross-chain feed is demonstrated on **mainnet** with a mainnet `pets` deployment and a few cents. Say so in the README.
- Test `customRecipientMsg` first with a $0.10 feed before the demo.
- **21 Oct dry-run attempt:** `POST /v0/quote` validated our full request (all routing fields, `deadline` ISO string, integer `slippageTolerance`, `appFees`, `customRecipientMsg`) but returned `Internal server error` for every variant, including NEAR's own documented example. Looks like an outage on their side. Retry later; the request shape we validated is in `spikes/oneclick-quote.sh`.
- Feeder UI: pick chain + token from `/tokens`, enter amount, show quote (`amountOutFormatted`, `timeEstimate`), commit, show deposit address + QR, poll `/status` until `SUCCESS`, then show the pet eating.

## 3. NEAR AI Cloud: models, privacy tiers, prices

**Finding.** OpenAI-compatible at `https://cloud-api.near.ai/v1`. 59 models in three privacy tiers (from near.ai/models and `GET /v1/models`, 20 Oct 2026):

| Tier | Meaning | Models (USD per 1M tokens, in / out) |
| --- | --- | --- |
| **Private TEE** | Runs in a TEE on NEAR AI's own hardware; full attestation | `Qwen/Qwen3.8-27B` $0.04 / $1.35 · `Qwen/Qwen3.6-35B-A3B-FP8` $0.17 / $1.10 · `z-ai/glm-5.3-flash` $0.08 / $0.50 · `Qwen/Qwen3-VL-30B-A3B-Instruct` (vision) $0.15 / $0.55 · `openai/privacy-filter` (PII redaction) $0.01 / $0 |
| **Private 3P TEE** | Third-party attested enclave | `qwen/qwen3.5-397b-a17b` $0.50 / $3.30 · `deepseek/deepseek-v3.2` $1.10 / $1.10 · `moonshotai/kimi-k2.6` $0.81 / $3.85 · `moonshotai/kimi-k3` $3.30 / $16.50 |
| **Incognito** | Routed through NEAR's TEE gateway but the model runs at OpenAI/Anthropic/Google/xAI; no hardware privacy at the provider | 45 models incl. Claude, GPT, Gemini, Grok |

Attestation: `GET /v1/attestation/report?model=…` (needs API key, free). Every chat response is signed inside the TEE; `GET /v1/signature/{chat_id}` returns it. Working verifier: github.com/near-examples/nearai-cloud-verification-example.

**Decision.**
- Use **only Private TEE and Private 3P TEE models** for pet brains, so the claim "every conversation runs inside a TEE" is literally true. Incognito models are off the table for the pet; they may be used for non-private jobs (e.g. referee) only if clearly labelled.
- Model tier by pet level:
  - Level 1–4: `Qwen/Qwen3.8-27B` (cheapest, fast, fully private)
  - Level 5–9: `Qwen/Qwen3.6-35B-A3B-FP8`
  - Level 10+: `qwen/qwen3.5-397b-a17b` (3P TEE, frontier-class)
  - Referee for duels: `z-ai/glm-5.3-flash` (cheap, private, different model from contestants)
- Cost reality: a typical pet message is ~600 input + 150 output tokens ≈ **$0.0002** on Qwen3.8-27B. We charge the pet **$0.004** per message, which covers inference, gas, and margin, and makes the food bar move visibly. $20 of credit ≈ 100,000 pet messages.
- Show in the UI: model id, tier badge ("Private TEE"), and a link to the attestation and the per-message signature. Verify the signature server-side for the "Verified private" badge rather than re-running full GPU attestation on every call (do that once per session and cache).
- Prompt caching is supported; reuse the personality + memory prefix across turns.

## 4. Meta-transaction relayer (sponsored gas)

**Finding.** NEP-366 meta transactions are built into `near-kit`: the user builds a transaction and calls `.delegate()`, producing a signed delegate action; a relayer account submits it with `.signedDelegateAction(...)` and pays the gas. The contract sees the user as the signer. No third-party relayer service is needed.

**Decision.**
- A Next.js API route `POST /api/relay` holding a function-call key for `relayer.kibble.testnet`. It accepts a signed delegate action, checks that the target is one of our contracts and the method is on an allow-list, rate-limits per IP and per account, then submits.
- Guest account creation does not need delegation at all: the relayer calls `createAccount` + `addKey(functionCall)` + `transfer(0.05 NEAR for storage)` directly.
- Keep the relayer balance topped up; log every sponsored tx with account and method.

## 5. Other things learned

- **Wallet for the prize account:** use Meteor Wallet, HOT Wallet, or a near.com passkey account. Not MyNearWallet (sunset 31 Oct).
- **near-kit** has a sandbox for tests (`near-workspaces` under the hood) and typed contract wrappers; use it for the brain service and tests. `near-api-js` v7 remains the lower-level fallback.
- **NEP-171 enumeration** is needed for marketplaces and our leaderboards; `near-contract-standards` provides it.
- 1-Click also offers `confidentiality: "basic"` for private swaps. Not needed for v1, but it is a one-line flag and a nice mention for the Privacy track.

## Discord notes (21 Oct)

- NEAR team (efiz.near) says an official blog/FAQ answering the rules questions is "coming soon". Watch @NEAR_hckthn and #dev-chat daily.
- Moderator Yuen recommends the NEAR connector (`@hot-labs/near-connect`) for all wallet logins; confirms our choice.
- NEAR devs are more responsive on Telegram: https://t.me/neardev and https://t.me/nearbuilderschat. Use these for technical blockers during the build.
- Unanswered but relevant: are testnet-only projects eligible? Mitigation: we can deploy the whole game to mainnet for the demo for a few dollars if required.

## Open questions remaining

- Whether code may start before 1 Nov (asked in NEAR Discord 20 Oct; organizers say a blog with answers is coming).
- Whether testnet-only deployments are eligible (asked by others 21 Oct; unanswered).
- Whether the grand prize can stack with a track prize, KYC, and the NEAR/USD rate for prizes (asked by others; unanswered).
- Final project name and X handle.
- Art direction and source of the pet art.
- Whether the organizers provide NEAR AI Cloud credits (someone asked in Discord; no answer yet).


## Design assets (21 Oct)

- Design system: https://claude.ai/artifact/4EvwpXYRpfzKXozxrn9P3X (Kibble: tokens.json, README brand book, components Button/KibbleBar/Badge/PetCard/ChatBubble/StatTile/Nav/Strip, cover, assets/Pets).
- Website design canvas: https://claude.ai/artifact/TZM6aF17fvtF1h1XtymHeV (Landing, Adopt, Pet home, Feed sheet, Arena, Jobs, Market, Leaderboard, Public profile, phone view).
- Pet renders: generated with Nano Banana Pro at 2k, reference-locked to the cat for style; 0.25 credits each on Isaac's account. Source PNGs in `design-system/project/assets/Pets/`.
- NEAR brand: the real NEAR wordmark came from docs.near.org's own logo files; the pixel N hackathon mark from nearhackathon.com; NEAR AI logos and the published palette (Black #000000, Off-White #EEEEEB, Blue #0091FD, Sky #83DCFF) from near.ai/brand. No official NEAR Protocol brand-kit page was found; near.org itself uses #000000 and #F2F1E9. Files in `design-system/project/assets/NEAR/`.

## Telegram notes (21 Oct)

Isaac joined NearBuilders Chat (t.me/nearbuilderschat, 573 members). NEAR Dev (t.me/neardev) was read in preview.

- **Building before 1 Nov:** Elliot (group owner): "I believe it's only submissions that open on Nov 1. You can start building now." Madara, relaying yesterday's answer: no rule against pre-building, but "they say significant development during the hackathon." Ridwan: existing products are fine if meaningful NEAR features are added during the period; a wallet integration or an RPC query alone is not meaningful. None of this is the official FAQ, but it is the community consensus from people close to the organizers.
- **Decision:** start the build now. Keep an honest commit history, and say in the README that design and early scaffolding began in October with the bulk of the work in the window. Make sure the big NEAR-specific pieces (contracts, Intents feeding, TEE attestation, duels, jobs, market) land visibly between 1 and 14 Nov.
- **Owen (@ThePiVortex, NEAR engineer) extra idea list** (x.com/thepivortex/status/2112537588687044697), amplified by @NEARProtocol: includes "sell useful services built on NEAR via x402" and "an agent to audit and summarise TEE attestations". KINU already sells an onchain report to agents over x402 for 1 USDC on NEAR. Relevant to us: Kibble's jobs board could expose each pet's job as an x402 endpoint so other AI agents can hire pets and pay per call. That is a P1 feature worth one day if the core is done early; it strengthens the Agent Economy track. See fastnear/x402-facilitator on GitHub.
- **Tooling chatter:** testnet faucet can rate-limit or fail for large amounts; ask for small amounts. web4 + FastFS can host a static site from a NEAR account (not needed, Vercel is fine).
