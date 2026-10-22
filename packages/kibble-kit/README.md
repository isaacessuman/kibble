# kibble-kit

The Kibble pet brain as a library. Give any NEAR NFT a bowl, a diary and a private, verified mind on NEAR AI Cloud.

What it does, in one call (`think`):

1. **Assembles the prompt** from blocks your contract holds (`shared`, `mood:<mood>`, one per personality) and the pet's live state and memory, and hashes it (`promptRoot`).
2. **Thinks in the enclave**: a chat completion on NEAR AI Cloud with the exact request and response bytes kept.
3. **Hands you the roots to commit**: your `commit` callback charges the pet on your contract with `memoryRoot` and `promptRoot`.
4. **Verifies the reply**: fetches the enclave's signature, checks it is over `model:sha256(request):sha256(response)`, recovers the EIP-191 signer and requires that address in the model's attestation report.

The kit never touches NEAR itself. You bring the contract reads and the charge, so it fits any contract and any store.

```ts
import { think, memoryRootOf, recheckReceipt } from "kibble-kit";

const out = await think({
  cloud: { apiKey: process.env.NEAR_AI_API_KEY! },
  model: "Qwen/Qwen3.8-27B",
  pet: { name, species, personality_id, kibble, balanceText, mood, age_days, level },
  memory,                       // { summary, messages, events, tricks }
  text: "Hello",
  blocks,                       // the prompt blocks from your contract
  commit: async ({ memoryRoot, promptRoot }) => charge(petId, memoryRoot, promptRoot),
});
out.reply; out.signature.verified; out.promptRoot; out.memoryRoot;
```

Also exported: `assemblePrompt`, `memoryRootOf` / `memoryPublic` / `canonical` (the hash the contract holds), `fetchSignature`, `verifyReply`, `recheckReceipt`, `attestationFor`, `recoverSigner`.

## Example

`examples/think.mjs` runs one thought for a Kibble pet and charges it on `pets.kibble.near` with the brain's restricted key:

```bash
pnpm --filter kibble-kit build
NEAR_AI_API_KEY=… BRAIN_PETS_KEY=… node examples/think.mjs 2 "Hello, who are you?"
```

## Using it with your own contract

Your contract needs: a balance per token, a charge method only your brain account may call (with a daily cap), and two string fields per token for `memory_root` and `prompt_root`. Store the prompt blocks on chain under the keys above so anyone can rebuild what the pet was told. The Kibble pets contract in `contracts/pets` is the reference.
