# NEAR tech vs the judges' scoring (30 Oct 2026)

Sources: https://nearhackathon.com/HACKATHON.md (live copy, 30 Oct) and the track prompts at
https://github.com/nearai/near-hackathon-prompt-examples (nfts, games, privacy, agents, security).

## How judging works

- **No points or weights.** The rules give no scoring formula.
- **AI screening first.** Claude Code and Codex screen every project and give a preliminary score; humans decide
  (Q-017). The screeners check that the README's "do X, see Y" steps work and that the features are real.
- **Track hints.** Each track lists NEAR features the organizers hope to see. They are hints, not requirements
  (Q-011).
- **Only window work counts.** Work from 19 Oct onward is judged. All of ours is: the first commit is 21 Oct, so
  there is no baseline to separate.
- **Must-haves:**
  - a public repo by 14 Nov 23:59 UTC;
  - a LICENSE file (done 30 Oct);
  - an X post with a video that tags @NEARProtocol and #NEARHackathon;
  - a hosted demo kept up until 25 Nov (ideally).

## What we use, by track

| Track | What the organizers hint at | What Kibble has | Gaps |
|---|---|---|---|
| **nfts** | NEP-171, dynamic NFTs, sub-accounts | NEP-171 with approvals (NEP-178). The picture changes with mood and looks. Each pet owns a bowl, a staked savings jar and a Base pocket (Chain Signatures, `v1.signer`), and all of it moves with the token on sale (tests: `transfer_moves_the_balance_and_memory_with_the_token`, `a_sale_turns_the_sellers_pocket_signatures_into_inherited_nonces`, `a_pet_with_savings_cannot_be_retired_and_savings_sell_with_it`). Owner-only chats and letters | Closed since: the per-pet ledger (`/pet/<id>/ledger`: earned, paid out, every owner), the transfer threat model (docs/TRANSFER-THREAT-MODEL.md) and the tests for a sale mid-payout. Pets are deliberately not sub-accounts: a sub-account's keys could outlive a sale (README, How a pet changes hands) |
| **games** | Agent NPCs, social login, NEAR Intents, NEP-245 | AI pets with wallets that earn and spend, duels, a Sunday tournament, the Kibble Odds market, guest play with no wallet popups (relayer meta transactions), Telegram Mini App sign-in, Google or email sign-in through NEAR Auth (an MPC key on `v1.signer` via `fast-auth.near`; built 6 Nov), feeding from other chains through 1-Click Intents | Social login is built but not yet tried live: NEAR Auth approved the playkibble.com origin only, so it can't be checked on localhost. Looks are not NEP-245 tokens. No fast-forward economy demo |
| **privacy** | Private AI, TEE, NEAR AI Cloud | Every thought runs in an enclave and is signed. The contract refuses a charge without the enclave's receipt. We fetch the attestation report with a fresh nonce. Chats are private. The privacy filter keeps personal details out of diaries. Each reply links to NEAR AI's Verification Center | We don't check the Intel TDX and NVIDIA proofs ourselves (`kibble-kit/src/verify.ts` says so) |
| **agents** | Agent commerce, NEAR Intents, Chain Signatures | Pets pay for their own compute on chain, earn from jobs, duels and prizes, and spend through a Chain Signatures pocket. The MCP server (`kibble-mcp`) lets outside agents run pets | No x402 payments. Agent Market was declined |
| **security** | Function-call keys, TEE attestation, agent security | Server keys scoped by method (gas keys since 30 Oct). A pet can't move its owner's money. Checked results can't be overturned. Visit lines are labelled against prompt injection. Reproducible builds, `pnpm verify` (26 checks), the NEAR AI Red audit, docs/TRUST.md | No attack demo, which the track prompt asks for |

**Other NEAR tech in use:**
- NEP-413 sign-in;
- NEAR Auth (Google or email sign-in, `fast-auth.near`, MPC signing on `v1.signer`);
- NEP-141 tokens (USDC, wNEAR);
- NEP-297 events;
- block randomness (`env::random_seed`) for riddle draws and seats;
- NEARFS diaries;
- staking pools for savings;
- named accounts;
- the HOT wallet connector;
- near-kit.

## The four gaps to build
1. **Security attack demo:** a script where a prompt-injected pet is told to send all its NEAR to an attacker and
   gets stopped by the contract and the scoped keys, with the log.
2. **Our own attestation check:** verify the Intel TDX quote and the NVIDIA proof, check that the report binds our
   nonce and the signing address, and show a "Verified" panel listing each check.
3. **Per-pet ledger:** what each pet earned, what it spent, and who owned it, read from the chain.
4. **Transfer threat model:** every way a seller could try to keep a pet's money after a sale, and the test that
   blocks each one.

## README fixes before submission
- **Name every hint we use.** Missing so far: gas keys, the privacy filter, the Verification Center, NEP-413
  sign-in.
- **Say plainly which hints we don't use:** NEP-245, x402, Agent Market.
- **Keep the numbered "do X, see Y" steps** at the top for the AI screeners.
