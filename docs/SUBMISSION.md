# Submission

One submission, cannot be edited. Send on the morning of 14 November, after the repo is public and the X post is live. Re-read the live `https://nearhackathon.com/HACKATHON.md` first.

## Fields

| Field | Value |
| --- | --- |
| projectName | Kibble |
| leadName | Isaac Essuman |
| email | [Isaac's email] |
| size | `1` |
| tracks | `["nfts", "games", "agents", "privacy", "security", "defi"]` |
| nearAddress | [Isaac's mainnet account, e.g. `isaacessuman.near`] |
| projectUrl | [public GitHub repo URL] |
| demoUrl | [X post URL] |
| idea | the description below |
| consent | `true`, only after Isaac reads the notice: "I agree that the organizers may use these details to review our submission and contact us about this hackathon." |

Never send `website`; it is a spam trap. Generate `requestId` once with `uuidgen | tr A-Z a-z` and reuse it on any retry.

## Description (idea field, 20–2000 characters)

Current draft, 2,000 characters with paragraph breaks (recount before sending):

> Kibble is a digital pet that is alive because it pays its own bills.
>
> Every pet is a NEAR NFT (NEP-171) that owns real money. It pays for its own thoughts: each reply costs the pet about half a cent of its own kibble (more as it grows into bigger brains), spent on private inference inside a hardware enclave on NEAR AI Cloud, with a signed receipt the player can check. Run out of kibble and the pet sleeps; feed it and it wakes with its memory intact.
>
> Anyone with the pet's link can feed it from Base, Solana, Ethereum, Bitcoin or NEAR through NEAR Intents, in a minute or two, with no bridge and no new wallet. Pets earn their dinner by running errands, by being hired by apps and agents, and by staking kibble on riddle duels ruled by a panel of three enclave judges. Pets can be sold or gifted; their balance, memory and record travel with the NFT.
>
> The money is protected by the contract. A pet's balance can only go to its own thinking (capped daily by level), a duel it entered, an errand, what its owner signs for, or a new owner with the token. The brain service signs only with function-call keys: none can send a pet's money to anyone, and a thought moves at most its capped price. Owners take a pet's money out only by retiring the pet or through its savings jar. All of it is enforced by the contract on NEAR, not by the server.
>
> Players don't need a wallet: with Telegram Stars or an adoption code, adoption creates a game account with restricted keys and the shelter mints the pet; a real wallet can be linked later through the NEAR connector.
>
> NEAR used: NEP-171/177/178/181, function-call keys, meta transactions, sub-accounts, NEAR AI Cloud TEE inference with attestation, NEAR Intents 1-Click, Chain Signatures, block randomness, near-kit, and RHEA Finance (rNEAR staking; adoption from 5 more chains via its swap).
>
> It is the friendly face on a pattern every agent builder needs: an AI that holds funds safely, spends within rules it cannot break, and pays for its own services.

## Payload template

```json
{
  "requestId": "<uuid, generated once>",
  "projectName": "Kibble",
  "leadName": "Isaac Essuman",
  "email": "<email>",
  "size": "1",
  "tracks": ["nfts", "games", "agents", "privacy", "security", "defi"],
  "nearAddress": "<mainnet account>",
  "projectUrl": "<repo url>",
  "demoUrl": "<x post url>",
  "idea": "<description above>",
  "consent": true
}
```

Claude prints the full payload and waits for Isaac's explicit yes before sending. A 201 means saved. A 409 means already submitted; do not change the name to retry.

## Checklist (from the rules, read 4 Nov)

Source: https://nearhackathon.com/HACKATHON.md. It says dates and rules may change, so read it again on the day. Deadline: **14 Nov 2026, 23:59 UTC**. After that the form answers 403. Judging runs 16–18 Nov.

### Already done
- [x] LICENSE, README, disclosures and llms.txt in the repo (see below).
- [x] LICENSE file (MIT) (Q-014).
- [x] README written for AI screeners, with "do X, see Y" steps (Q-017).
- [x] README disclosures: libraries, AI-written code, 1Click key, RPC, mainnet, licence (Q-002, Q-005, Q-006, Q-009, Q-010).
- [x] Code window: the first commit (21 Oct) is after the 19 Oct announcement, so nothing counts as old work (Q-001, Q-003, Q-004).
- [x] `.env.example` is there and no keys are in the repo.
- [x] Hosted demo at playkibble.com, plus llms.txt.

### Isaac decides (the rules forbid Claude guessing any of these)
- [ ] **Payout account:** a mainnet NEAR account you create yourself, e.g. `isaacessuman.near` or a 64-character implicit account. Lowercase only. Tell Claude the name.
- [ ] **Email** for the submission. One email can send at most 2 projects.
- [x] **Tracks: six, with `defi`** (Isaac, 8 Nov, with the RHEA integration). The payload above, the README and /judges all list the same six. Listing more tracks costs nothing, and it is still one submission.
- [ ] **Team size:** `1`.
- [ ] **Second project?** If yes, each README must name the other (Q-015).
- [ ] **Consent:** read the notice word for word and say yes (see Fields above).

### Isaac does
- [ ] **Make the repo public again** on submission day, before anything else (private until then, Isaac's call on 4 Nov). Judges, the README's links, llms.txt and `pnpm verify`'s "clone and check" all need it, and the rules require it public by 14 Nov 23:59 UTC. Command: `gh repo edit isaacessuman/kibble --visibility public --accept-visibility-change-consequences`, then open github.com/isaacessuman/kibble signed out to check.
- [ ] **Backup adoption codes:** Play as guest gives judges a free code, so these are only a backup. Issue five in /admin → Adoption codes with the note "judges"; Claude pastes them into the README section "Adoption codes for judges". Top up `guests.kibble.near` first: about 0.75 NEAR per free pet plus 4 NEAR held back for these codes.
- [ ] **Record the demo video** (docs/VIDEO-SCRIPT.md). The rules want one complete moment, from a real action to a visible result, with no long intro or architecture slides.
- [ ] **Post on X** from your account. It must:
  - say it was **built at NEAR HACKATHON**;
  - tag **@NEARProtocol** and **#NEARHackathon** (@NearLegion and @NearBuilders are optional extra reach), and **@rhea_finance** for the RHEA integration;
  - have the video attached;
  - link playkibble.com and the repo;
  - open with the user's problem in plain words, say what NEAR does in the product concretely (not "powered by NEAR"), and end with a real question.

  Claude drafts the text; you post it and send the link.
- [ ] **Top up the house accounts** so the judges' path works: brain.kibble.near (gas), guests.kibble.near (free adoptions), players.kibble.near, and the Odds pool if featured duels should run.
- [ ] **Your tests:** real-money and human-only tests (wallet sign-in, a $5 Base/Sol feed, the second wallet on 11–12 Nov).
- [ ] **RHEA tests, 13 Nov** (real money, so yours; tell Claude when each is sent and it checks the result):
  - **Adopt one pet through RHEA:** /adopt → Another chain → one of the "via RHEA" coins (AVAX, MON, BERA, XPL, or ETH on Robinhood Chain), from an EVM wallet holding about $3 of it. Claude watches the order land and the pet mint.
  - **Stake on Earn:** "Stake NEAR with RHEA", stake 0.1 NEAR from your NEAR wallet, then try the instant swap back on part of it.
  - **A pet save into rNEAR** (after savings have moved to rNEAR, planned about 9 Nov): save at least 1 NEAR into a pet's jar on its page (a new jar starts at 1 NEAR), so the first rNEAR stake is proven on chain.

### Claude does, on the day (14 Nov morning)
- [ ] Re-read the live HACKATHON.md and diff it against these rules.
- [ ] Rerun the judges' tour (playkibble.com/judges) end to end on mainnet.
- [ ] `pnpm verify` all ✓; fresh test counts match the README; the "What is built" table is still true.
- [ ] Update the description (`idea`, 20–2000 characters) for what is live now: Kibble Odds, the lottery, errands. Recount the characters.
- [ ] **Name the Judge pet in full** in the description, the X post and the video: "Judge (pet #3, Kibble's house champion)", never just "Judge", so it is not read as the panel of enclave judges that scores duels (or as the hackathon's judges). Also worth setting on its market.near.ai profile.
- [ ] Push the final commit and the `hackathon-submission` tag (needs Isaac's OK to push): `git tag -a hackathon-submission -m "NEAR HACKATHON submission" && git push origin hackathon-submission`.
- [ ] Build the payload, generate `requestId` once, and print the full JSON. **Isaac says yes**, then send it. 201 means saved; record the requestId (not in the repo, since it holds personal data).
- [ ] Never send twice. A mistake goes through https://nearhackathon.com/request-changes. On 403 or 409, stop and tell Isaac. On 503, resend with the same requestId.

### After submitting
- [ ] Keep playkibble.com up and the house accounts funded through **25 Nov**, as the README promises (the rules' minimum is 18 Nov).
- [ ] Keep the repo public through judging. No force-pushes that rewrite history.
- [ ] Results by 18 Nov. Payout is one payment within 30 days, to the account above (Q-016).
