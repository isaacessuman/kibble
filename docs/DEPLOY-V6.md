# Pets v6: the admin steps (all done 22 Oct 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Kept as the record of what was run and as the recipe for the next contract version. All three steps below ran on 22 Oct; the prover shows five of five for pet #7 and Biscuit #1 wears a beanie on chain.

Built 22 Oct 2026: prompts on chain, prompt roots, the wardrobe, signature verification, the prover and voice. The app side is deployed by the push to `main`. The chain side needs the admin key, which lives only in Isaac's keychain, so these three commands are his. Each one is safe to run twice.

## 1. Deploy the v6 contract with its migration

The wasm is built from `contracts/pets` (`cargo near build non-reproducible-wasm`). `migrate_v6` keeps every pet as it is and adds four empty maps: prompts, prompt roots, wardrobe, outfit.

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm with-init-call migrate_v6 json-args '{}' prepaid-gas '50 Tgas' attached-deposit '0 NEAR' network-config mainnet sign-with-keychain send
```

Check: `get_pet` for pet 2 now returns `outfit`, `wardrobe` and `prompt_root`.

```bash
near contract call-function as-read-only pets.kibble.near get_pet json-args '{"pet_id":"2"}' network-config mainnet now | grep -E "outfit|prompt_root|wardrobe"
```

## 2. Put the words on chain

Thirteen blocks (shared rules, four mood blocks, eight personalities), about 5.4 KB, built from `content/personalities.json`. The brain picks them up within five minutes and the prover's first check turns green.

```bash
cd "/Users/isaacessuman/Near Hackathon Project/apps/web" && node scripts/prompts-args.mjs > /tmp/kibble-prompts.json && near contract call-function as-transaction pets.kibble.near set_prompts file-args /tmp/kibble-prompts.json prepaid-gas '30 Tgas' attached-deposit '0 NEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

Check: `near contract call-function as-read-only pets.kibble.near get_prompt json-args '{"key":"grumpy"}' network-config mainnet now`.

## 3. Let the brain dress pets for guests

Guests hold restricted keys that cannot call `set_outfit`, so the app dresses on their behalf through `dress_for`, which only the brain may call. The brain's server key is limited to four methods; a new key with five was generated on 22 Oct and its private half appended to `.env` as `BRAIN_PETS_KEY_V6` (never printed). If the add-key step in the session was refused, run it:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id pets.kibble.near --function-names 'charge_inference,add_xp,set_mood,fast_forward,dress_for' use-manually-provided-public-key ed25519:9QDGvm6865jhEcTDRCSki6Mgfed5mN6Vfd8qv8ZzJksq network-config mainnet sign-with-keychain send
```

Then swap the server key (local and Netlify) and drop the old four-method key:

```bash
cd "/Users/isaacessuman/Near Hackathon Project/apps/web" && node scripts/swap-brain-key.mjs
```

`swap-brain-key.mjs` rewrites `BRAIN_PETS_KEY` in `.env` from `BRAIN_PETS_KEY_V6`, sets it on Netlify without printing it, and prints the old public key to delete with `near account delete-keys`.

## After all three

- Talk to any pet once: the prover's five checks all hold for it (prompt root and the new memory root are written with that thought).
- Dress Pickle from the pet page as its owner (the guest session in the in-app browser): the NFT's `media` becomes `pup-fed-<item>.webp` and the town sprite follows.
- Run `pnpm exec playwright test tests/judge-path.spec.ts` and the quality sweep.
