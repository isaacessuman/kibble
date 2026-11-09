# Kibble — Architecture and Tech Plan

> **Historical (20 Oct).** This is the plan written before the build. What was built differs: Netlify instead of Vercel, mainnet only, guests as `<nick>.guests.kibble.near` created by the sponsor `guests.kibble.near`, Supabase `docs` table, Next 16, the brain key list in the README. Fees, keys, accounts, pages and contracts below are also out of date. For the current design read the README's "How it works" and `docs/JUDGE-QA.md`.

Companion to `PRD.md`. This is the design we will implement starting 1 November 2026. Verify every endpoint, SDK version, and contract address against the live docs before use; the NEAR agent skills (`npx skills add near/agent-skills`) keep those current.

## 1. System overview

```
┌──────────────┐    chat / feed / duel / jobs / market     ┌──────────────────┐
│  Web app     │ ───────────────────────────────────────▶ │  Brain service   │
│  Next.js     │ ◀─────────────────────────────────────── │  Node/TS worker  │
│  (Vercel)    │                                           │  (Vercel/Fly)    │
└──────┬───────┘                                           └───┬──────────┬───┘
       │ wallet / relayer                                      │          │
       ▼                                                       ▼          ▼
┌──────────────────────────────┐                     ┌────────────────┐ ┌──────────────┐
│  NEAR contracts              │  charge_inference   │ NEAR AI Cloud  │ │ Postgres     │
│  kibble.testnet              │ ◀────────────────── │ (TEE inference)│ │ (Supabase)   │
│   • pets   (NFT + policy)    │  function-call key  └────────────────┘ │ memory, logs │
│   • arena  (duels, jobs,     │                                        └──────────────┘
│     market escrow)           │
└──────────────┬───────────────┘
               │ deposits settle here
               ▼
      ┌──────────────────┐
      │ NEAR Intents     │  ◀── feeder pays from Base / Solana / ETH / BTC …
      │ 1-Click API      │
      └──────────────────┘
```

Three trust boundaries, each with a plain-English guarantee:

1. **The contract** holds every pet's money and enforces the spending policy. Nothing off-chain can move funds outside the rules.
2. **The brain service** can only do one thing to money: charge a pet for inference it actually performed, within the pet's daily cap. Its key cannot do anything else.
3. **NEAR AI Cloud** runs the model inside a TEE. The brain service verifies the attestation and we show it to the user.

## 2. Smart contracts (Rust, near-sdk-rs)

### 2.1 `pets` contract
Implements NEP-171 (core), NEP-177 (metadata), NEP-178 (approvals), NEP-181 (enumeration) via `near-contract-standards`, plus:

```rust
// Minting and life
pub fn mint(&mut self, name: String) -> Pet;                 // payable: mint fee + starting food
pub fn feed(&mut self, pet_id: PetId);                        // payable: adds to pet.balance minus fee
pub fn retire(&mut self, pet_id: PetId);                      // owner only: burn NFT, refund balance
pub fn fast_forward(&mut self, pet_id: PetId, days: u32);     // admin, testnet only: simulate decay
pub fn ft_on_transfer(&mut self, sender_id: AccountId, amount: U128, msg: String) -> PromiseOrValue<U128>; // wNEAR from 1-Click, msg = {"pet_id":..}; unwraps via wrap.near

// Spending policy — only callable by the brain key
pub fn charge_inference(&mut self, pet_id: PetId, cost: U128, memory_root: Option<Base64VecU8>);

// Progression — brain key
pub fn add_xp(&mut self, pet_id: PetId, xp: u32);
pub fn set_mood(&mut self, pet_id: PetId, mood: u8);

// Arena hooks — only callable by the arena contract. Pet money never leaves this contract:
pub fn lock_stake_for(&mut self, pet_id: PetId, amount: U128, owner: AccountId) -> bool; // checks owner
pub fn unlock(&mut self, pet_id: PetId, amount: U128);                                    // draw / cancel
pub fn pay_from_locked(&mut self, from_pet: PetId, amount: U128, to: PayTo);              // to a pet or the treasury
pub fn credit(&mut self, pet_id: PetId, reason: String);                                  // payable: job pay, sale
pub fn record(&mut self, pet_id: PetId, event: String, rating: Option<u8>);
pub fn is_owner(&self, pet_id: PetId, account_id: AccountId) -> bool;

// Views
pub fn get_pet(&self, pet_id: PetId) -> PetView;             // includes computed hunger, state, age
pub fn get_policy(&self, pet_id: PetId) -> PolicyView;       // daily cap, spent today, stake cap
pub fn leaderboard(&self, kind: String, limit: u32) -> Vec<PetView>;
```

State per pet as in PRD §5.1. Balances are internal ledger entries; the contract account holds the sum. `nft_transfer` moves the ledger entry with the token. Metadata `media` points to a deterministic avatar URL from traits; `extra` carries level, mood, state so external marketplaces show them.

Policy rules in `charge_inference`:
- caller must be the brain account (predecessor check); the brain account's key is a function-call key restricted to this method.
- `cost <= pet.balance`, else set `state = asleep` and charge what remains.
- `daily_spent + cost <= daily_cap(level)`, else reject.
- Credit `cost` to `treasury_balance`; admin can withdraw treasury.

### 2.2 `arena` contract
Escrow for duels, jobs, and fixed-price sales. Cross-contract calls into `pets` for stakes and settlement.

```rust
// Duels (stakes are locked on the pets contract; the arena never holds pet money)
pub fn create_duel(&mut self, pet_a: PetId, pet_b: PetId, stake: U128) -> Promise;  // locks A's stake, owner-checked
pub fn accept_duel(&mut self, duel_id: DuelId) -> Promise;                           // locks B's stake
pub fn cancel_duel(&mut self, duel_id: DuelId) -> Promise;                           // challenger, open duels only
pub fn settle_duel(&mut self, duel_id, riddle_hash, referee: Option<PetId>, winner: Winner, reason) // brain key
// Jobs (bounties are escrowed in the arena account)
pub fn post_job(&mut self, kind: String, brief_hash: String) -> Job;   // payable: bounty; kinds naming|summary|writing
pub fn apply(&mut self, job_id: JobId, pet_id: PetId) -> Promise;      // ownership checked via pets.is_owner
pub fn assign(&mut self, job_id: JobId, pet_id: PetId);                // poster
pub fn deliver(&mut self, job_id: JobId, output_hash: String);         // brain key
pub fn accept(&mut self, job_id: JobId, rating: u8) -> Promise;        // poster: pays the pet via pets.credit, 5% fee
pub fn reject(&mut self, job_id: JobId) -> Option<Promise>;            // first: one revision; second: refund
pub fn cancel_job(&mut self, job_id: JobId) -> Promise;                // poster, open jobs only
// Market (standard NEP-178 flow: owner approves the arena with {"price":".."}, that is the listing)
pub fn nft_on_approve(&mut self, token_id, owner_id, approval_id, msg);
pub fn unlist(&mut self, pet_id: PetId);
pub fn buy(&mut self, pet_id: PetId) -> Promise;                       // payable; transfers first, pays seller on success, 3% fee
```

Duel and job text lives off-chain (Postgres) with hashes onchain, to keep storage cheap. Replays are served from the DB and verifiable against the hash.

### 2.3 Accounts and keys (mainnet, deployed 21 Oct 2026)
| Account | Role | Keys |
| --- | --- | --- |
| `kibble.near` | admin, deploys contracts, treasury withdrawals, prize payout | full-access key in Isaac's Meteor wallet and in the macOS keychain of his Mac for the CLI |
| `pets.kibble.near` | pets contract (tx GbAosi58…) | funded 4.5 NEAR for storage |
| `arena.kibble.near` | arena contract (tx 7z9QNhww…) | funded 3 NEAR for storage |
| `brain.kibble.near` | brain service | **function-call keys** on `pets` (`charge_inference`, `add_xp`, `set_mood`) and `arena` (`settle_duel`, `deliver`) with a gas allowance. No full-access key on the server. |
| `relayer.kibble.near` | creates guest accounts, sponsors mints and guest gameplay via NEP-366 | funded 1.5 NEAR; key on the server; balance monitored |
| `<nick>.kibble.near` | guest player accounts | one function-call key (browser-held) limited to `pets` and `arena`; replaced by a real wallet on "Link a wallet" |

This is the AI Security story: the component that talks to the AI has a key that can only bill for thinking.

## 3. Brain service (TypeScript)

Responsibilities:
- `POST /chat` → load pet + memory → build system prompt (personality, mood, hunger, memory summary) → call NEAR AI Cloud → verify attestation → compute cost → `charge_inference` → store messages → return reply, cost, attestation summary.
- Duel runner: generate riddle, get both answers, referee verdict, `submit_answers`.
- Job runner: produce deliverable for the pet's applied job, `deliver`.
- Daily cron: mood decay, `set_mood`; memory summarization and `memory_root` update on level-up.
- Model tier by level (decided 20 Oct, see RESEARCH.md §3), **Private TEE / 3P TEE models only**: L1–4 `Qwen/Qwen3.8-27B`, L5–9 `Qwen/Qwen3.6-35B-A3B-FP8`, L10+ `qwen/qwen3.5-397b-a17b`; duel referee `z-ai/glm-5.3-flash`. Real cost ≈ $0.0002/message; pet is charged $0.004. Tiers and prices are config.

NEAR AI Cloud: OpenAI-compatible API at `https://cloud-api.near.ai/v1`; use the official OpenAI SDK with `baseURL` set. Fetch `GET /v1/attestation/report?model=…` once per session and cache it; fetch `GET /v1/signature/{chat_id}` per message and verify the signer matches the attested `signing_address`. Surface model id, tier badge, and verification result in the UI. Enable prompt caching on the personality + memory prefix.

Memory model: last 20 messages verbatim + a rolling summary regenerated every 20 messages. The summary's hash is the `memory_root`. Memory rows are keyed by `pet_id`, not owner, so they transfer with the NFT.

## 4. Web app (Next.js 15, React, Tailwind, TypeScript)

Pages: `/` landing, `/mint`, `/pet/[id]` (home for owner, public profile for others), `/arena`, `/jobs`, `/market`, `/leaderboard`.

Chain access: `near-kit` for reads, writes, and tests; `@hot-labs/near-connect` + `near-connect-hooks` for wallet users (HOT, Meteor, Nightly, WalletConnect).

Login (decided 20 Oct, see RESEARCH.md §1): **guest accounts**. The browser generates a keypair; `POST /api/guest` has the relayer create `<nick>.kibble.testnet` with that key as a function-call key limited to `pets` and `arena`, funds storage, and sponsors the first mint. No wallet, no gas, no seed phrase. "Link a wallet" later transfers the pet to a HOT-Connect account. Gameplay transactions from guest accounts are meta transactions (NEP-366) signed with the guest key and relayed by `relayer.kibble.testnet` through `POST /api/relay` (allow-listed contracts and methods, rate-limited).

Feeding from another chain (decided 20 Oct, see RESEARCH.md §2): `GET /v0/tokens` → `POST /v0/quote` with `destinationAsset: "nep141:wrap.near"`, `recipient: <pets contract>`, `customRecipientMsg: '{"pet_id":"42"}'`, `referral: "kibble"`, `appFees: [{recipient: treasury, fee: 200}]` → show deposit address + QR → `POST /v0/deposit/submit` when the feeder reports the tx → poll `GET /v0/status` until `SUCCESS`. 1-Click delivers wNEAR by `ft_transfer_call`; the `pets` contract's `ft_on_transfer` (sender token must be `wrap.near`) credits the pet's ledger and unwraps via `near_withdraw` so every pet balance is native NEAR. The contract needs a one-time `storage_deposit` on `wrap.near`. 1-Click has **no testnet** (confirmed by a NEAR team member in Discord, 20 Oct); use the `dryRun` quote parameter in development and tests, and demo the real feed on mainnet with a mainnet copy of the `pets` contract and cents of value, saying so in the README. An API key is optional and only lowers fees.

Art: 6 species × 6 colors as layered SVG, plus 4 rare trait overlays. Avatar URL is `/api/avatar/[id].svg`, deterministic from traits, so NEP-177 `media` works everywhere.

## 5. Data (Postgres via Supabase)

Tables: `messages(pet_id, role, content, cost, created_at)`, `memory(pet_id, summary, root_hash, updated_at)`, `duels(id, riddle, answer_a, answer_b, verdict, …)`, `jobs(id, brief, output, …)`, `feeds(pet_id, from_account, chain, amount, tx)`. The chain is the source of truth for money and ownership; Postgres is for text and speed.

## 6. Testing

- `cargo test` with `near-workspaces` sandbox: mint, feed, charge within cap, charge over cap rejected, charge by non-brain rejected, sleep at zero, transfer moves balance, retire refunds, duel settlement, job escrow, sale.
- `vitest` for the brain service with a mocked model; one live test against NEAR AI Cloud.
- Playwright smoke test for the judge path (mint → chat → feed → duel).

## 7. Deployment

- Contracts: testnet via `cargo near deploy`. Mainnet copy of `pets` only if needed for the Intents demo.
- Web + brain: Vercel. Cron via Vercel Cron.
- DB: Supabase free tier.
- Secrets: `.env` only. The brain's function-call key, NEAR AI Cloud key, 1-Click JWT, Supabase key. Never committed.

## 8. Technology named in the README (for the judges)

NEP-171/177/178/181 NFT standards · function call keys with allowances · meta transactions (sponsored first mint) · NEAR AI Cloud private inference with TEE attestation · NEAR Intents 1-Click API (cross-chain feeding and purchases) · named accounts and sub-accounts for service roles · near-sdk-rs, near-workspaces, near-kit/near-api-js, wallet-selector.


## 9. Pinned stack (looked up 21 Oct 2026)

Versions current on crates.io and npm on 21 Oct. Pin these in `Cargo.toml` and `package.json` on day 1; bump only if something breaks.

| Layer | Package | Version | Notes |
| --- | --- | --- | --- |
| Contracts | `near-sdk` | 5.29.1 | `#[near(contract_state)]` macro style, `near_sdk::store` collections |
| Contracts | `near-contract-standards` | 5.29.1 | NEP-171/177/178/181 implementations; released in lockstep with near-sdk, so it is the safe choice. `near-sdk-contract-tools` 4.0.0 (Apr 2026) is NEAR's newer recommendation but is six months behind the SDK; try it only if the standards crate fights us. |
| Contracts, tooling | `cargo-near` / `near-cli-rs` | 0.22.0 / 0.30.1 | Installed 20 Oct |
| Contract tests | `near-kit` Sandbox + `vitest` | 0.20.2 / 5.0.5 | NEAR now steers away from `near-workspaces-rs` toward `near-sandbox` 0.3.16 + `near-api` 0.8.6 in Rust, or near-kit's TypeScript sandbox. We use the TypeScript sandbox so contracts, brain and web share one test runner; Rust keeps unit tests with mock context. |
| Chain client | `near-kit` / `@near-kit/react` | 0.20.2 | Transactions, NEP-366 meta transactions, `NativeKeyStore` (macOS Keychain) for the brain's function-call key in dev |
| Chain client, fallback | `near-api-js` | 7.3.1 | Only where near-kit lacks something |
| Wallets | `@hot-labs/near-connect` + `near-connect-hooks` | 0.11.4 / 1.1.6 | The NEAR connector; HOT, Meteor, Nightly, WalletConnect |
| Intents | `@defuse-protocol/one-click-sdk-typescript` | 0.1.26 | Typed 1-Click client; raw fetch is fine too |
| AI | `openai` | 7.41.0 | Pointed at `https://cloud-api.near.ai/v1` |
| Web | `next` / `react` | 16.4.2 / 19.3.1 | App Router, server routes for brain, relay and guest endpoints |
| Data | `@supabase/supabase-js` | 2.118.0 | Messages, memory, duels, jobs, feeds |
| E2E | `@playwright/test` | 1.64.1 | The judge path |
| Package manager | `pnpm` | 12 | Workspace: `apps/web`, `apps/brain`, `contracts/*`, `content/` |

Test layout, replacing §6: `cargo test` for pure contract logic with `near_sdk::test_utils`; `pnpm test:contracts` runs vitest against a near-kit Sandbox with the built `.wasm` for every policy case; `pnpm test` for the brain; `pnpm e2e` for Playwright.
