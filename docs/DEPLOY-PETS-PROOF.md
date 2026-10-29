# Pets release: the brain's word made checkable (28 Oct 2026)

Built, **not deployed**. No migration: no state struct changed; three storage keys appended (`MemorySnaps`, `AwardedMarkets`, `ConfigNext`).

## What changed

1. **Receipt-bound thoughts.** `charge_inference(pet_id, cost, memory_root, prompt_root, receipt, chat_id, thinker, memory_cid)`.
   - `cost` must equal the thinker's tier price, worked out on chain (`proof.rs` THOUGHT_TIERS = apps/web/lib/pets.ts: 0.0012 / 0.0018 / 0.003 NEAR from levels 1 / 5 / 10). View `thought_price_of(level)`.
   - `receipt` = sha256 (64 hex) of the text NEAR AI Cloud's enclave signed (`<model>:<sha256 request>:<sha256 response>`), `chat_id` = the completion id. Both go in a new `thought` event with the tier, the model the contract holds for it (`model:<tier>` prompt key), the prompt root, the memory root, the previous root and the CID.
   - `thinker`: on a visit, the host prices the thought and the host's roots are committed (before, the host's diary went uncommitted).
   - App: the signature is fetched and verified **before** the charge. Only a model-bound verified reply is charged; an unproven reply is free (a paying visitor gets the message back) and marked `verified: false` in the diary. The exact request and response text is kept in `misc-thought-<chatId>`, so `sha256(request):sha256(response)` can be recomputed (the prover does).
2. **No brain spending from bowls.** `dress_for`, `buy_look_for`, `equip_look_for` are removed. Owners sign `buy_look`, `set_outfit`, `equip_look` themselves: wallets with 1 yocto, guests with their own key through the relayer (`buy_look`, `equip_look` added to new guest keys and the relay allow-list). Guests made before this have keys without those two methods: the shop tells them to link a wallet (set_outfit still works for them). `/api/shop/wear` is gone; `/api/shop/buy` and `POST /api/pet/<id>/outfit` only write the diary line after reading the chain.
3. **Prizes follow the chain.** `award(pet_id, amount, "tournament:<week>", market_id)` and `pay_sponsor(week, pet_id, market_id)` call `odds.<root>.get_market` and pay in a callback only if it is a tournament market of that week, `resolved`, with this pet as winner. One award per market (`award_of_market`). The odds account is derived (`odds.kibble.near`), not configurable. App: `finish()` takes the champion from the committed bracket when there is one, and the prize waits for the market to be final (hourly `retryPrizes`), paid to the market's winner. A week with no Odds market has no prize.
4. **Config time lock.** `set_config` announces (`config_pending` event/view); anyone calls `apply_config` after a day. Passing the config in force cancels. **Arena has no such lock yet** (TODO for the arena workstream; contracts/arena not touched).
5. **Diary snapshots on NEARFS.** Memory root v2 = sha256 of the canonical JSON snapshot `{version:2, pet_id, prev_root, summary, messages(+chatId, receipt, verified), events, tricks}` (packages/kibble-kit `snapshotOf`). The brain publishes it with an `fs_store` call from brain.kibble.near to itself (no contract, so the call fails, as NEARFS expects; the indexer serves the args). CID = raw CIDv1 sha256 of the bytes, which the contract rebuilds from `memory_root` and requires (`memory_cid`). `memory_snapshot_of(pet_id)` returns root, CID, prev_root. `PetView.memory_cid`. Read at `https://ipfs.web4.near.page/ipfs/<cid>`. Old v1 roots still verify under the old rule. Failed uploads are retried hourly from a kept copy.
6. **prompt_root = sha256 of the exact request body** (model, parameters, every message). Models per tier live on chain as prompt keys `model:small|medium|large`; the app refuses to think without them (no fallback to content/personalities.json for a charged thought).

## Build

`cargo near build non-reproducible-wasm` in contracts/pets → `target/near/kibble_pets/kibble_pets.wasm`, 718,257 bytes,
sha256 hex `027686bf8466a6cbff5a297d8dea4fd615bb0f4dfbf57fab05b37a7f0defaf80`, bs58 (code_hash after deploy) `AceAM1sKeTd5YpLqt7117QuKE2XNF9pvgZT9pJwJd5Z`.
Live before: `4cH6xHck5hr5SZeWAJRpEXcSebS48D8CEKA8jnAZKPM2`. Contract tests: 214 pass.

Storage on 28 Oct ~21:15 UTC: balance 11.155, storage 7.238 (723,811 B), owed 2.436 → 1.48 NEAR free; the bigger code fits, no top-up needed.

## Order (keys never in chat; run each yourself)

The new app works against the old contract too (extra args are ignored; it detects the new contract before sending `thinker`), so: prompts and keys first, app second, contract third, key swap last.

1. Write the models on chain (the app refuses to think without them):

```bash
near contract call-function as-transaction pets.kibble.near set_prompts json-args '{"entries":[["model:small","Qwen/Qwen3.8-27B"],["model:medium","Qwen/Qwen3.6-35B-A3B-FP8"],["model:large","qwen/qwen3.5-397b-a17b"]]}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

2. A NEARFS key on brain.kibble.near (receiver = itself, `fs_store` only). It prints the new secret key in your terminal: put it in `.env` as `BRAIN_NEARFS_KEY`, and in Netlify (`netlify env:set BRAIN_NEARFS_KEY <value>` from apps/web), then clear the terminal.

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id brain.kibble.near --function-names 'fs_store' autogenerate-new-keypair print-to-terminal network-config mainnet sign-with-keychain send
```

3. Ship the app (merge this branch to main; Netlify builds it).

4. Deploy the contract (no init call), from the worktree that built it:

```bash
cd "/Users/isaacessuman/Near Hackathon Project/.claude/worktrees/practical-goldwasser-f083e9" && near contract deploy pets.kibble.near use-file target/near/kibble_pets/kibble_pets.wasm without-init-call network-config mainnet sign-with-keychain send
```

5. Swap the brain's pets key for one without the removed methods. It prints the new secret: replace `BRAIN_PETS_KEY` in `.env` and Netlify, redeploy the site, then delete the old key.

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '3 NEAR' --contract-account-id pets.kibble.near --function-names 'charge_inference, add_xp, award, hold_for_market, grant_look, grant_earned' autogenerate-new-keypair print-to-terminal network-config mainnet sign-with-keychain send
```

```bash
near account delete-keys brain.kibble.near public-keys ed25519:4SD6MwJYuktyn7gHSUJtFDWgS8nvwr7mDiCHtSoPvTE6 network-config mainnet sign-with-keychain send
```

6. Check:

```bash
near contract call-function as-read-only pets.kibble.near thought_price_of json-args '{"level":5}' network-config mainnet now
```

```bash
near contract call-function as-read-only pets.kibble.near config_pending empty-args network-config mainnet now
```

Then talk to a pet and open `/prove?pet=<id>`: the prompt check hashes the request body, the diary check fetches the NEARFS snapshot, the signature check recomputes the signed text from the kept bytes.

## Notes

- Snapshots publish the conversation on NEARFS permanently (it was already served publicly by the diary/prover, but now it can't be taken down).
- Duplicate receipts are not refused on chain (a per-thought set would cost about as much storage as the thought); a verifier can spot one from the `thought` events.
- Admin's "Pay it" for a sponsorship now passes the market id and 100 Tgas.
