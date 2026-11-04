# Contract follow-ups from the 4 Nov forensic scan (odds, arena, pets)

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
