# Arena: moods fix (built 4 Nov, deployed 4 Nov: tx HEoUNNvf…)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

The 4 Nov forensic scan found one bug in rule 5 (moods), the release deployed on 3 Nov
(docs/DEPLOY-ARENA-MOODS.md). No rule 5 duel has run yet: the mood answer keys take over on
5 Nov between 00:15 and 00:17 UTC, so this fix has to be live before then.

## The bug

A personal duel (rule 4) works out its later rounds' riddles from the path pool: one pool harder after
both pets were right, one easier after both were wrong. The draw for those rounds stores only the seed, and
`settle_duel_signed` picks the riddle from the path at settlement. The check that keeps a later round's
draw seed-only (`lib.rs`, the draw for round 2 and on) tested `rule == RULE_PERSONAL` only. In a moods
duel (rule 5) a later round would have been drawn as an ordinary round, with a riddle index from the
starting pool, and settlement would then refuse the answers because they were asked on the path's riddle.
The duel would wait a day and be voided, with both stakes returned.

## The fix

- `lib.rs`: `matches!(rule, Some(RULE_PERSONAL) | Some(RULE_MOODS))`, plus the doc comments.
- `tests.rs`: `two_sages_answer_in_their_rounds_moods_and_nothing_else_settles` now checks that round 2's
  draw is seed-only (`index == None`).
- No storage change, no migration, no init call. Rule 1 to 4 duels behave exactly as before.

The app side shipped in the same commit and works with both the live and the fixed contract: the proof
checks, the live route and the duel page key the path pool on rule 4 and 5; verify.mjs checks rule 5.

## Build

Reproducible (`cargo near build reproducible-wasm`) of commit `1f7ab9cc724542de214c9846cb3208020eb195ab`
on `main`: 541,242 bytes, bs58 `HvbvmZuYgTmec2przWzW6Hzdzd7camti4SZtdvVt77VT`. Live now:
`23Ngdv8JRBh4dALcM11FnKkdwF6Nzb8ML473cj8XRm9N` (541,231 bytes): 11 bytes more.

Tests: arena 233 pass.

## Deploy (Isaac)

```bash
near contract deploy arena.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_arena/kibble_arena.wasm" without-init-call network-config mainnet sign-with-keychain send
```

Then check the code hash reads `HvbvmZuYgTmec2przWzW6Hzdzd7camti4SZtdvVt77VT`:

```bash
near account view-account-summary arena.kibble.near network-config mainnet now
```

Do not call `set_signer_key` again: the waiting mood keys keep their place in the queue.
