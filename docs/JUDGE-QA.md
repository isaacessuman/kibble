# Questions a judge will ask, and the honest answers

Twelve questions we expect, answered the way we would answer them live. Each answer points at where to look.

## 1. The AI has a wallet. What stops it from running off with the money?

It never holds the keys that could. The server signs as `brain.kibble.near` with function-call keys only: `charge_inference`, `add_xp`, `award` (a treasury prize, at most 0.05 NEAR a time and 0.2 NEAR a day, never from a pet's bowl), `hold_for_market`, `grant_look`, `grant_earned` and `run_order` on `pets.kibble.near`; `settle_duel`, `deliver`, `commit_duel_riddle`, `settle_duel_signed`, `draw_duel_riddle`, `hold_duel_draw`, `propose_riddle_pools`, `run_feed`, `retry_tip` and `auto_accept` on `arena.kibble.near`; and `fs_store` on itself. None of them transfers a balance to an account, lists or buys a pet, or changes a cap. `run_order` only moves money between a pet's own bowl and its own savings jar, under rules the owner signed (`contracts/pets/src/orders.rs`). `charge_inference` moves one thought's price (0.0012, 0.0018 or 0.003 NEAR by the pet's brain size) from the pet's own bowl to the treasury and refuses past the daily cap, which is `0.04 + 0.02 × (level − 1)` NEAR, capped at 1 NEAR, and lives in the contract. The account also holds one full-access key: Kibble's admin key, kept in a keychain and never on the server. Kibble Odds runs on its own account, `oddsbrain.kibble.near`. The demo tools are off on mainnet (`testnet_tools: false`). Check the keys yourself on [NearBlocks](https://nearblocks.io/address/brain.kibble.near?tab=accesskeys) or under the hood on [/judges](https://playkibble.com/judges#hood), which reads them live; the cap logic is in `contracts/pets/src/policy.rs`.

## 2. Is the inference really private? From whom?

From the machines that run the model, and from everyone but the pet's owner. Pets think, answer and judge only in Private TEE models on NEAR AI Cloud (`apps/web/lib/brain.ts`, `modelFor`), so the model's hosts never see a conversation. Kibble's own server relays what a person types and keeps a pet's chats only to show them to its owner: nothing a person says is published, only hashes, and the server cannot alter what the enclave was asked without breaking the signature. Each reply's signature is fetched from NEAR AI Cloud and shown under **Show proof**: model id, the enclave's signing address and the receipt id. Server-side verification is live: `/prove` and `/api/pet/ID/prove` recover the enclave's signature over the exact bytes and match it to the attestation report (`packages/kibble-kit/src/verify.ts`).

## 3. How do I know the pet's memory is real and not edited?

Each charged thought publishes a diary snapshot on NEARFS: the diary events, the tricks, the previous root, and the summary and the conversation by hash only, so nothing a person said is published. `memory_root` on the pets contract is the snapshot's sha256, `memory_cid` the CID the contract builds from that root, and `prev_root` chains each commitment to the one before (`memory_snapshot_of`). The Prover reads the snapshot's bytes from the NEAR transaction that stored them, hashes them and compares the root on chain. If we edited a diary after the fact, its hash would no longer match the root the last thought committed. Older roots verify under the v1 rules (`docs/TRUST.md`).

## 4. Why does feeding from Polygon work, and what did it cost?

NEAR Intents 1-Click gives a one-hour deposit address for the asset you choose; the swap delivers wNEAR to `pets.kibble.near` with `ft_transfer_call` and the pet id in the message; `ft_on_transfer` credits the bowl and unwraps. We settled 2 USDC from Polygon in about 90 seconds while building; the feed shows up as a diary line naming the chain. Fees: from another chain Kibble takes a 2% app fee on the swap (collected and shared by 1-Click), then 2% to the treasury when the NEAR reaches the bowl, as on every feed; the feed sheet shows the amount after both. Code: `apps/web/lib/intents.ts` and `ft_on_transfer` in `contracts/pets/src/lib.rs`.

## 5. What can the operator do, and not do?

The server holds no full-access key to any account with pets' money (the brain's one full-access key is Kibble's admin key, kept in a keychain): the brain's keys are function-call keys, the house account's server key can only create and accept duels, and guest accounts are created by `guests.kibble.near`, a sponsor that holds a few NEAR at a time.


Can: change the pets config (mint fee, minimum first bowl, feed fee, base URI, the brain account), but only in the open: `set_config` is announced on chain and applies a day later (`config_pending`, `apply_config`); withdraw the treasuries; top up the brain and the sponsor; and, with each contract's one full-access key, upgrade a contract (`pnpm verify` and the Prover's contracts tab show the code hash that runs now against its reproducible build). Cannot: move a pet's balance, transfer a pet, read a conversation, or change a diary without its root failing to match. All of it is on the owner's room (`/admin`, admin wallet only) with the balances and a note of what each key can do.

## 6. Is this a game or a demo? Does anyone play?

It is live on mainnet with real money, and everything in the judge path has been exercised by real transactions, including guest adoption, duels, errands and jobs, a sale and the Polygon feed. It has not been marketed on purpose: the plan was to build quietly and show it finished. The economics are written down honestly in `docs/ECONOMICS.md`: one thought earns about $0.0025 after compute and gas, so this is an arcade, not a casino.

## 7. Where does the money go, and is there a token?

No token. Everything is NEAR (or wNEAR inside Intents). Pets pay thoughts into the pets treasury (0.0012 / 0.0018 / 0.003 NEAR by brain size); mint fees (0.3 NEAR), 2% of feeds, 10% of stud fees, 10% of savings yield and 5% of Sunday sponsorships join it; duels send 10% of the losing stake (5% of the pot) to the pets treasury; the arena keeps 10% of the old board's job bounties; sales run on `market.kibble.near`, which takes 5% of the price above the kibble inside the pet (at least 1% of the price) and puts 1% into the pet's bowl; Predict/Trade charges 6% × p(1 − p) per share, half to the pet and the house half split evenly between the pool's backers and Kibble. Only `kibble.near` can withdraw the treasuries (pets, arena, odds and market each hold their own fees). Pets keep their own balances inside the contract and take them along when sold or adopted from the shelter.

## 8. What happens when a pet runs out of money?

It spends its last kibble on a last thought and falls asleep (`mood = asleep` is derived on chain from balance and last activity). Asleep, it dreams one diary line a day when someone visits. Anyone can feed it and it wakes with its memory intact. After fourteen days asleep and untouched it appears in the shelter, where anyone can adopt it by bringing 0.2 NEAR of food; the NFT moves, the diary stays. A change of owner counts as being touched, so a pet that was just sold or linked can never be in the shelter.

## 9. Why NEAR, specifically?

Four things we could not have done elsewhere this cheaply: named accounts with function-call keys, which make "an AI with a wallet but not the keys" a one-line design; NEAR AI Cloud's Private TEE models with signed replies; NEAR Intents for feeding from any chain without bridging; and gas cheap enough that a thought of about a tenth of a cent in NEAR is still profitable after being recorded on chain. Chain Signatures (a pet keeping a USDC pocket on Base) is live: every pet has a Base pocket (`pocket_sign`, `/passport/ID`).

## 10. What would break at 100,000 pets?

Gas, not AI: recording a thought on chain costs about 13 times the inference. The levers, in order: batch `charge_inference` per pet per minute instead of per reply, batch the relayed guest calls (meta transactions through `relayer.kibble.near` are already live), raise the price per thought at higher levels. The store (Supabase) and the brain routes are stateless and scale sideways. The single brain account would become a pool of keys. None of this changes the contracts' rules.

## 11. Kibble Odds is a prediction market. Who decides the result?

Not the admin. Markets on duels (with a Draw outcome), the Sunday tournament and the season are priced by LMSR in `odds.kibble.near`. Each settles from an enclave-signed verdict the contract checks itself; the admin can never name another winner, only void a result a trader disputed, and then everyone is refunded. A backer pool takes the house side and earns its fees, with caps on how much one market (40%) or all of them (90%) may risk. Owners of a pet in a market are barred from it on chain. Try it with no funds: open any market's ticket, choose *Pay with: Another chain* and tick *Dry run* for a real NEAR Intents quote with nothing sent. `pnpm verify` re-checks every settled riddle market's signed verdict from the chain. Rules: [/odds/rules](https://playkibble.com/odds/rules).

## 12. Couldn't you just redeploy the contracts?

Yes, and we say so: each contract has one full-access key held by Kibble, which could upgrade it. What you can check is that the code running now is the code in this repository: `pnpm verify` compares each contract's code hash on chain with its reproducible build in `docs/releases.json`, and the Prover's contracts tab ([/prove?tab=contracts](https://playkibble.com/prove?tab=contracts)) shows the same, with the `cargo near build reproducible-wasm` command and commit for each. The pets config, at least, can only change after a day in the open. A multisig or DAO with a timelock is the production answer (`docs/TRUST.md`).

## If they ask for one sentence

A pet that is alive because it pays its own bills: an NFT with a bowl of NEAR, a mind in a private enclave, a memory you can verify, and an AI that can spend but can never run off with the money.
