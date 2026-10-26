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

Current draft, 1,480 characters:

> Kibble is a digital pet that is alive because it pays its own bills.
>
> Every pet is a NEAR NFT (NEP-171) that owns real money. It pays for its own thoughts: each reply costs the pet about half a cent of its own kibble (more as it grows into bigger brains), spent on private inference inside a hardware enclave on NEAR AI Cloud, with a signed receipt the player can check. Run out of kibble and the pet sleeps; feed it and it wakes with its memory intact.
>
> Anyone with the pet's link can feed it from Base, Solana, Ethereum, Bitcoin or NEAR through NEAR Intents, in about twenty seconds, with no bridge and no new wallet. Pets earn their dinner by taking small paid jobs and by betting kibble on riddle duels judged by a referee pet. Pets can be sold or gifted; their balance, memory and record travel with the NFT.
>
> The money is safe by construction. A pet's balance can only go to its own thinking (capped daily by level), a duel it entered, a job it is doing, or a new owner with the token. The brain service holds a function-call key that can only bill for thoughts. Owners cannot withdraw a pet's money but can retire the pet and get it back. All of it is enforced by the contract on NEAR, not by the server.
>
> Players don't need a wallet: with Telegram Stars or an adoption code, adoption creates a game account with restricted keys and the shelter mints the pet; a real wallet can be linked later through the NEAR connector.
>
> NEAR used: NEP-171/177/178/181, function-call keys, meta transactions, named and sub-accounts, NEAR AI Cloud private inference with TEE attestation, NEAR Intents 1-Click, near-kit.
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
- [ ] Demo video posted on X with "built for NEAR HACKATHON", repo link in the post.
- [ ] Testnet deploy fresh and the judge path run end to end once more.
- [ ] Mainnet `pets` copy funded with enough NEAR for the Intents feed demo.
- [ ] Demo pets seeded: Judge (opponent), Pudding (referee).
- [ ] Payload reviewed and confirmed by Isaac; sent; 201 recorded with the requestId.
