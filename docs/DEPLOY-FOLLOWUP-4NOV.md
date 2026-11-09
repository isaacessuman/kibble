# Contract follow-ups from the 4 Nov forensic scan (odds, arena, pets)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Deployed by Isaac on 4 Nov 2026 (UTC): odds tx `7fNBs9yLG1P51htFzSyAEa8hD2ywdtnFdLKvXvponNC6`, arena tx `4Sf9ymLw9eSZTyWo9JxfCdFnqTVnMfFcZpeAx8yRDJ22`, pets tx `EkP88X5fgesmTAYSFvRrr7u2u5R9uvU7mZEynmzdGKwm`; `pnpm verify` 106/106 after.

Built from commit `6b305aa` (branch `contract-followups-5nov`), reproducibly (`cargo near build reproducible-wasm`,
sourcescan/cargo-near:0.22.0-rust-1.99.1). No state migration: no stored struct changed.

| Contract | What changed | Size | sha256 (hex) | Code hash (bs58) |
| --- | --- | --- | --- | --- |
| odds.kibble.near | `draw_riddles` refuses less than 100 Tgas before reading the seed | 694,042 | `fc0b1d1a4e817108b4f52a8ae131f2d4892e9d85fd4ebb09bb0158e22baf0ea0` | `HxsZzZAgwwGYi2upWGZej6LbUDLMPzpSPx83W4umAUT9` |
| arena.kibble.near | `draw_duel_riddle` needs 100 Tgas; `cancel_accepted` counts from the accept, the betting close and the last drawn riddle, and waits three days once a riddle is drawn; a failed lock of a frozen challenge clears every side record | 541,703 | `22692779b9e71982470d1cc97bf25117fa4ece5868c038513b3be95373660e7a` | `3KKrvAiaMSKnRFnzfYbe7v9r7BMxaT83MMdxGyHJkZCu` |
| pets.kibble.near | `mint(paid)` so NEAR Intents adoptions aren't locked as sponsored; names need two letters or digits (renames too), retire frees the name; a pocket signature that never came back rolls its nonce back; the policy view lists every way a bowl is spent | 784,368 | `02075d6fb20837534263f089f0be60b8b22c4733e6f4a85bf2a5bd246db25d3f` | `8vL5qwgEjmYtfr3kmGxcDRCkqe7di9Z3Sz4iQag2FNE` |

Why: the gas floors stop anyone attaching just enough gas for the picks they like and retrying each block
(the lottery's own floor, 4 Nov); the arena window stops a losing owner ending a duel as a draw after
seeing its drawn riddle when settling is slow. The app already attaches 120 Tgas to both draws and sends
`paid: true` only on the Intents path (older code ignores the argument).

Tests: pets 306, arena 234, odds 170, lottery 15, market 41; app 442.

## Steps (Isaac), any order

```bash
near contract deploy odds.kibble.near use-file /Users/isaacessuman/kibble_odds_5nov.wasm without-init-call network-config mainnet sign-with-keychain send
near contract deploy arena.kibble.near use-file /Users/isaacessuman/kibble_arena_5nov.wasm without-init-call network-config mainnet sign-with-keychain send
near contract deploy pets.kibble.near use-file /Users/isaacessuman/kibble_pets_5nov.wasm without-init-call network-config mainnet sign-with-keychain send
```

Then: merge the branch into main (not a rebase: the commit is in each wasm's metadata), record the three
code hashes in `docs/releases.json` and `apps/web/lib/releases.json`, run `pnpm verify`, push.

## Later on 4 Nov: thought signatures checked on chain

The rival survey found two entries whose contracts check enclave signatures themselves, which Kibble's pets contract did not for chat replies. Now it does: `charge_inference` takes the model as signed, the reply's sha256 and the enclave's signature, rebuilds `<model>:<prompt_root>:<response_sha256>`, requires its sha256 to be the receipt, and recovers the key with `ecrecover` (EIP-191, like the arena's judge checks). The key and whether it is registered for the model are recorded (`thought_check_of`); the admin registers the keys NEAR AI Cloud attests (`set_enclave_signers`). The server sends the new fields since commit 7866777, deployed first.

Built at `8ee7448d66458e5dac8af16effae606fa4282e87`: 799,327 bytes, sha256 `2854b3a76fc61ee3e26304b2c4659419d789d3871cc1f71a8130b77216912a49`, bs58 `3iSDgLE8vP8CEm194BYu9S1pDd531bqa1PifPb4s82M6`. Deployed 4 Nov (tx `8si4N5pYqpSH2antPBJsvsPLsQLFmVhLDpzfQaNref4a`); keys registered by kibble.near: `Qwen/Qwen3.8-27B` → `0x835ab53d20294ef795906dff21ae4c045336aa26` (tx `6Deui5tMakbzw3BRpqU3wF5ip1Y22nJxwRCXQCQfqHCV`), `Qwen/Qwen3.6-35B-A3B-FP8` → `0xfdbd7952498b333206f360d71d97a1e0961e8ddf` (tx `r4PYhtdRPR13i7mN71ja2ae2KaJ1uJGzvrv9xvvzLEB`). Pets tests 307; `pnpm verify` 107/107.

## Later still on 4 Nov: the enclave key history

How do you know a registered key is really NEAR AI's enclave? Now: each key is announced with the attestation report that shows it, published on NEARFS (`add_enclave_key`: its sha256, CID and the `fs_store` transaction that holds the bytes), counts only a day after it is announced, and stays in the history once retired (`enclave_keys`). `apps/web/scripts/publish-attestation.mts <model>` fetches a report with a fresh nonce, checks it (Intel's quote and collateral, debug off, the quote binding the key and the nonce, the measured configuration, the event log, NVIDIA's verdict) and publishes it; `apps/web/scripts/check-evidence.mts <model>` lets anyone re-run those checks on the published report, read from NEARFS or straight from the transaction. The hardware checks run off chain, but against evidence anyone can fetch. The two keys registered earlier keep counting.

Built at `f75c27cbf69eabc7c727cc0209508b42ca86b2be`: 812,297 bytes, sha256 `3b814fbe5fde77a85be83907a4c4a0e60bdee7f4418470a6a48741925499b963`, bs58 `51HRErovZRejhTxRJtdWtkFpmjzNt37z45eDFRnFDu6J`. Deployed 4 Nov (tx `853UbTxycVjcYwytJg48s4rWWCUdR1RktZBr3WwbaxZc`). Keys announced: `Qwen/Qwen3.8-27B` → `0x835ab53d…aa26` (tx `Hfae5zzNBCcC7hxcWbmZjj9xfDSo7yJuErcG8xNXJHRj`, evidence `bafkreigwd23ogkloaxiwtjeotthjwcvloojufbnwl5vapmi2b73xqnc7me` in tx `6jSCyM3KsCeFxsrjQ2sPM9Gd3hCR5qni5PsosRFKq2Ms`); `Qwen/Qwen3.6-35B-A3B-FP8` → `0xfdbd7952…8ddf` (tx `EeusGDTxPb3RXrobPkk3KFWAzuDfcsDLXgENxxJafUop`, evidence `bafkreicetq24v7s7trzc64ryd5azgpsydv745eb4yheqpqbusnpphojqea` in tx `43kfnnANKFffQzkMwm3YftZFfKAqocCUw5MNDFL6dX2b`). `check-evidence.mts` passes every check on both.
