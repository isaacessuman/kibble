# Questions a judge will ask, and the honest answers

Ten questions we expect, answered the way we would answer them live. Each answer points at where to look.

## 1. The AI has a wallet. What stops it from running off with the money?

It never holds the keys that could. `brain.kibble.near` carries function-call keys limited to `charge_inference`, `add_xp`, `set_mood`, `fast_forward`, `dress_for` and `award` (a treasury prize, at most 0.05 NEAR a time and 0.2 NEAR a day, never from a pet\'s bowl) on `pets.kibble.near`, and `settle_duel` and `deliver` on `arena.kibble.near`. There is no method it can call that transfers a balance to an account, lists a pet, buys one or changes a cap. The demo "starve" tool (`fast_forward` with drain) does not take a pet's money either: it moves it into the pet's own pantry on the contract, and the next feed puts it back. `charge_inference` moves one thought's price (0.0012, 0.0018 or 0.003 NEAR by the pet's brain size) from the pet's own bowl to the treasury and refuses past the daily cap, which is `0.04 + 0.02 × (level − 1)` NEAR, capped at 1 NEAR, and lives in the contract. Check the keys yourself on [NearBlocks](https://nearblocks.io/address/brain.kibble.near?tab=accesskeys); the cap logic is in `contracts/pets/src/policy.rs`.

## 2. Is the inference really private? From whom?

From the machines that run the model, and from everyone but the pet's owner. Pets think, answer and judge only in Private TEE models on NEAR AI Cloud (`apps/web/lib/brain.ts`, `modelFor`), so the model's hosts never see a conversation. Kibble's own server relays what a person types and keeps a pet's chats only to show them to its owner: nothing a person says is published, only hashes, and the server cannot alter what the enclave was asked without breaking the signature. Each reply's signature is fetched from NEAR AI Cloud and shown under **Show proof**: model id, the enclave's signing address and the receipt id. Server-side verification is live: `/prove` and `/api/pet/ID/prove` recover the enclave's signature over the exact bytes and match it to the attestation report (`packages/kibble-kit/src/verify.ts`).

## 3. How do I know the pet's memory is real and not edited?

The diary is public (`/api/pet/ID/diary`). Its canonical JSON is hashed and the hash is written to the pets contract as `memory_root` with every charged thought. `/api/pet/ID/verify` recomputes the hash and compares it with the chain, and returns `matches: true` or `false`. If we edited a diary after the fact, the next verify would fail until a new thought committed the new hash, and the diary's fold events show the hash before and after each summary.

## 4. Why does feeding from Polygon work, and what did it cost?

NEAR Intents 1-Click gives a one-hour deposit address for the asset you choose; the swap delivers wNEAR to `pets.kibble.near` with `ft_transfer_call` and the pet id in the message; `ft_on_transfer` credits the bowl and unwraps. We settled 2 USDC from Polygon in about 90 seconds while building; the feed shows up as a diary line naming the chain. Fees: 2% to the treasury on every feed, plus the Intents swap spread. Code: `apps/web/lib/intents.ts` and `ft_on_transfer` in `contracts/pets/src/lib.rs`.

## 5. What can the operator do, and not do?

The server holds no full-access key to any account with pets' money: the brain's keys are function-call keys, the house account's server key can only create and accept duels, and guest accounts are created by `guests.kibble.near`, a sponsor that holds a few NEAR at a time.


Can: set the mint fee, minimum first bowl, feed fee, base URI and the brain and arena accounts; withdraw the two treasuries; use the demo tools (`fast_forward`) while `testnet_tools` is true; top up the brain and the sponsor. Cannot: move a pet's balance, transfer a pet, read a conversation, or change a diary without the verify check failing. All of it is on the owner's room (`/admin`, admin wallet only) with the balances and a note of what each key can do.

## 6. Is this a game or a demo? Does anyone play?

It is live on mainnet with real money, and everything in the judge path has been exercised by real transactions, including guest adoption, duels, jobs, a sale and the Polygon feed. It has not been marketed on purpose: the plan was to build quietly and show it finished. The economics are written down honestly in `docs/ECONOMICS.md`: one thought earns about $0.0025 after compute and gas, so this is an arcade, not a casino.

## 7. Where does the money go, and is there a token?

No token. Everything is NEAR (or wNEAR inside Intents). Pets pay thoughts into the pets treasury (0.0012 / 0.0018 / 0.003 NEAR by brain size); mint fees (0.3 NEAR), 2% of feeds, 10% of stud fees, 10% of savings yield and 5% of Sunday sponsorships join it; duels send 10% of the losing stake (5% of the pot) to the pets treasury; the arena keeps 10% of job bounties and 5% of sales; Predict/Trade charges 6% × p(1 − p) per share, half to the pet and the house half to the pool's backers less 20% for Kibble. Only `kibble.near` can withdraw either treasury. Pets keep their own balances inside the contract and take them along when sold or adopted from the shelter.

## 8. What happens when a pet runs out of money?

It spends its last kibble on a last thought and falls asleep (`mood = asleep` is derived on chain from balance and last activity). Asleep, it dreams one diary line a day when someone visits. Anyone can feed it and it wakes with its memory intact. After fourteen days asleep and untouched it appears in the shelter, where anyone can adopt it by bringing 0.2 NEAR of food; the NFT moves, the diary stays. A change of owner counts as being touched, so a pet that was just sold or linked can never be in the shelter.

## 9. Why NEAR, specifically?

Four things we could not have done elsewhere this cheaply: named accounts with function-call keys, which make "an AI with a wallet but not the keys" a one-line design; NEAR AI Cloud's Private TEE models with signed replies; NEAR Intents for feeding from any chain without bridging; and gas cheap enough that a thought of about a tenth of a cent in NEAR is still profitable after being recorded on chain. Chain Signatures (a pet keeping a USDC pocket on Base) is live: every pet has a Base pocket (`pocket_sign`, `/passport/ID`).

## 10. What would break at 100,000 pets?

Gas, not AI: recording a thought on chain costs about 13 times the inference. The levers, in order: batch `charge_inference` per pet per minute instead of per reply, batch the relayed guest calls (meta transactions through `relayer.kibble.near` are already live), raise the price per thought at higher levels. The store (Supabase) and the brain routes are stateless and scale sideways. The single brain account would become a pool of keys. None of this changes the contracts' rules.

## If they ask for one sentence

A pet that is alive because it pays its own bills: an NFT with a bowl of NEAR, a mind in a private enclave, a memory you can verify, and an AI that can spend but can never run off with the money.
