# Submission

One submission, cannot be edited. Send on the morning of 14 November, after the repo is public and the X post is live. Re-read the live `https://nearhackathon.com/HACKATHON.md` first.

## Fields

| Field | Value |
| --- | --- |
| projectName | Kibble |
| leadName | Isaac Essuman |
| email | [Isaac's email] |
| size | `1` |
| tracks | `["nfts", "games", "agents", "privacy", "security"]` |
| nearAddress | [Isaac's mainnet account, e.g. `isaacessuman.near`] |
| projectUrl | [public GitHub repo URL] |
| demoUrl | [X post URL] |
| idea | the description below |
| consent | `true`, only after Isaac reads the notice: "I agree that the organizers may use these details to review our submission and contact us about this hackathon." |

Never send `website`; it is a spam trap. Generate `requestId` once with `uuidgen | tr A-Z a-z` and reuse it on any retry.

## Description (idea field, 20–2000 characters)

Current draft, 1,931 characters:

> Kibble is a digital pet that is alive because it pays its own bills.
>
> Every pet is a NEAR NFT (NEP-171) that owns real money. It pays for its own thoughts: each reply costs the pet about half a cent of its own kibble (more as it grows into bigger brains), spent on private inference inside a hardware enclave on NEAR AI Cloud, with a signed receipt the player can check. Run out of kibble and the pet sleeps; feed it and it wakes with its memory intact.
>
> Anyone with the pet's link can feed it from Base, Solana, Ethereum, Bitcoin or NEAR through NEAR Intents, in a minute or two, with no bridge and no new wallet. Pets earn their dinner by running errands, by being hired by apps and agents, and by staking kibble on riddle duels ruled by a panel of three enclave judges. Pets can be sold or gifted; their balance, memory and record travel with the NFT.
>
> The money is safe by construction. A pet's balance can only go to its own thinking (capped daily by level), a duel it entered, an errand, what its owner signs for, or a new owner with the token. The brain service signs only with function-call keys: none can send a pet's money to anyone, and a thought moves at most its capped price. Owners cannot withdraw a pet's money but can retire the pet and get it back. All of it is enforced by the contract on NEAR, not by the server.
>
> Players don't need a wallet: with Telegram Stars or an adoption code, adoption creates a game account with restricted keys and the shelter mints the pet; a real wallet can be linked later through the NEAR connector.
>
> NEAR used: NEP-171/177/178/181, function-call keys, meta transactions, named and sub-accounts, NEAR AI Cloud private inference with TEE attestation, NEAR Intents 1-Click, Chain Signatures, block randomness, near-kit.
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
  "tracks": ["nfts", "games", "agents", "privacy", "security"],
  "nearAddress": "<mainnet account>",
  "projectUrl": "<repo url>",
  "demoUrl": "<x post url>",
  "idea": "<description above>",
  "consent": true
}
```

Claude prints the full payload and waits for Isaac's explicit yes before sending. A 201 means saved. A 409 means already submitted; do not change the name to retry.

## Day-14 checklist

- [ ] Repo public, README passes a cold read, `.env.example` present, `git log` clean of secrets.
- [ ] Demo video posted on X with "built at NEAR HACKATHON", tagging @NEARProtocol and #NEARHackathon, repo link in the post.
- [ ] The judges' tour (playkibble.com/judges) run end to end once more on mainnet.
- [ ] The house accounts funded for the Intents feed demo and Judge's welcome duels.
- [ ] Demo pets ready: Judge (the house champion) awake and funded.
- [ ] Judges' adoption codes issued in /admin and added to the README.
- [ ] Tracks agree: the README and /judges list six (with `defi`, Kibble Odds), the `tracks` field here lists five. Decide, then make all three match.
- [ ] `pnpm verify` all ✓ on the morning of the submission.
- [ ] Tag the submitted commit and push the tag (the README's disclosures name it): `git tag -a hackathon-submission -m "NEAR HACKATHON submission" && git push origin hackathon-submission`.
- [ ] Test counts in the README match a fresh run (`cargo test` per contract, `pnpm --filter web test`), and the "What is built" table is still true.
- [ ] Q-015: if Isaac submits a second project, each README names the other.
- [ ] Payload reviewed and confirmed by Isaac; sent; 201 recorded with the requestId.
