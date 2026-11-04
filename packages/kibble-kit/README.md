# kibble-kit

The Kibble pet brain as a library: build a pet's prompt from on-chain blocks, think on NEAR AI Cloud, hand back the hashes to commit, and check the enclave's signature. You bring the NFT contract with the bowl and the charge.

What it does, in one call (`think`):

1. **Assembles the prompt** from blocks your contract holds (`shared`, `mood:<mood>`, one per personality) and the pet's live state and memory, and hashes the system prompt (`promptRoot`).
2. **Thinks in the enclave**: a chat completion on NEAR AI Cloud with the exact request and response bytes kept.
3. **Hands you the roots to commit**: your `commit` callback charges the pet on your contract with `memoryRoot` and `promptRoot`.
4. **Verifies the reply**: fetches the enclave's signature, checks it is over `model:sha256(request):sha256(response)`, recovers the EIP-191 signer and requires that address in the model's attestation report.

`think` charges (step 3) before it verifies (step 4), so check `out.signature.verified` yourself. The live Kibble app works differently: it verifies first and charges only a proven thought, hashes the whole request body rather than the system prompt, and commits a diary snapshot on NEARFS (events, tricks, and the summary and the conversation as hashes only, so nothing private is published) whose sha256 is the memory root. The snapshot helpers below let you do the same.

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

Also exported: `assemblePrompt`, `memoryRootOf` / `memoryPublic` / `canonical` (the hash the contract holds), `fetchSignature`, `verifyReply`, `recheckReceipt`, `attestationFor`, `recoverSigner`, and the diary snapshot helpers `snapshotOf`, `snapshotBytes`, `snapshotRoot`, `cidOfRoot`, `checkSnapshot`, `checkMessages`.

## Example

`examples/think.mjs` runs one thought for a Kibble pet and charges it on `pets.kibble.near` with the brain's restricted key. It still sends the charge from before 28 Oct: the pets contract now also needs the receipt (sha256 of the enclave's signed text), the chat id and the exact price for the pet's level, so mainnet refuses that call until the example is updated.

```bash
pnpm --filter kibble-kit build
NEAR_AI_API_KEY=… BRAIN_PETS_KEY=… node examples/think.mjs 2 "Hello, who are you?"
```

## Using it with your own contract

Your contract needs: a balance per token, a charge method only your brain account may call (with a daily cap), and two string fields per token for `memory_root` and `prompt_root`. Store the prompt blocks on chain under the keys above so anyone can rebuild what the pet was told. The Kibble pets contract in `contracts/pets` is the reference.
