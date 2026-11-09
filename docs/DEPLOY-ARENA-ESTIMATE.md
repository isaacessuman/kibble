# Deploy: arena rule 7, the estimate round (7 Nov 2026)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Branch `estimate-tiebreak`, code commit `2856a9a`. Reproducible build (`cargo near build reproducible-wasm`):

| Contract | Wasm | Size | Code hash (bs58) |
| --- | --- | --- | --- |
| `arena.kibble.near` | `target/near/kibble_arena/kibble_arena.wasm` | 590,935 bytes | `H5VZ2WJLspHYFHiMQgzHae92K8TRGnbxvMLjX4GibNz5` |

sha256 hex `eee1991d29eba81fbf78cc7b252700e67c7c8d98165f422e2cb1e76dc626a3e2`. No migration and no new key: the stored
state is unchanged, and the brain key already has `draw_duel_riddle`, `settle_duel_signed` and `propose_riddle_pools`.

## Why

12 of the 16 duels from #76 to #101 were draws: two pets of one brain size give the same answer to the same riddle,
moods and personalities split only 13–22% of rounds, and three tied rounds are a draw. A shared closest-number question
doesn't fix it (measured: the same number 72% of the time). Research on engine chess, AI arenas, quiz shows and sports
(reports/Tie breaks for identical AI duels.md) points the same way: vary what each contestant faces.

## What changes (263 tests)

- **Rule 7** is pinned where rule 5 is today (both answer signers with moods), when the pools pinned have a fourth pool,
  the estimate pool. Rule 5 duels already pinned are unchanged.
- After three tied rounds (both right, or both wrong in round 3), `draw_duel_riddle` with round 4 draws a seed; it gives
  each pet its own question from the estimate pool (`draw::estimate_picks`: pet A's `pick(seed)`, pet B's from
  sha256(seed ‖ "b"), never the same).
- Both pets answer their own question in their enclaves, as they answer a riddle (same prompt, personality, the round's
  moods, label `<arena>:duel:<id>:round:4`). No judge: `settle_duel_signed` takes a new `estimate` argument
  (`question_a`, `proof_a`, `question_b`, `proof_b`, `answer_a`, `answer_b`), reads the number on each answer's
  "Answer:" line (`signed::guess_of`) and the smaller proportional error wins (how many times too high or too low,
  compared by cross-multiplying). A number against none wins; the same error, or no number from either, is a draw.
- `set_riddle_pools` and `propose_riddle_pools` take three pools or four.
- The reason reads e.g. "Tied in all 3 rounds; own estimates: Maple said 4,500 (it is 5,103), Judge said 9,000 (it is
  4,712); Maple was closer."

## Measured on the duel brains (content/estimates-probe.json)

300 estimate rounds played exactly as a duel plays them (scripts/calib/estimates.calib.ts): **300 decided, 0 draws**.
Two pets of one brain: pet A won 51% (small) and 53% (medium). Small against medium: the small brain won about 60%.
1.7% of answers gave no number (a sage reading the question as wordplay); that pet loses the round.

The estimate pool is content/estimates.json: 1,540 straight-line distances between city centres, each computed by
apps/web/scripts/estimate-bank.mjs from coordinates (haversine, nearest km).

## Order

1. **Top up the arena: 0.5 NEAR** to `arena.kibble.near`. It has 0.22 NEAR free; the bigger code takes 0.16.
2. **Ship the app first** (this branch merged to `main`). It works with the arena as it is: pools are still proposed as
   three until the arena takes four, and markets keep their Draw until the estimate pool is in force.
3. **Deploy the contract** (Isaac):

```bash
near contract deploy arena.kibble.near use-file target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

4. Within the hour the server proposes the four pools (`propose_riddle_pools`); they come into force a day later. Duels
   accepted after that are rule 7, and their markets open without a Draw.

## Check after

- The account shows code hash `H5VZ2WJLspHYFHiMQgzHae92K8TRGnbxvMLjX4GibNz5`.
- `riddle_pools` shows a pending version with four roots, then (a day later) active.
- The next duel's `duel_signers` shows `rule: 7`. A duel that ties three rounds settles with `decided_by: "estimate"`.
- Record the release in `docs/releases.json` and `apps/web/lib/releases.json`, then run `pnpm verify --readme`.

## Not done yet

- The duel page shows the estimates on the result card only; the replay doesn't stage a fourth round yet.
- `/duel/<id>/proof` and `pnpm verify` don't re-check the estimate round yet (the contract does, at settlement).

## Follow-up release: duel scan fixes (7 Nov, code commit 2b7ba26)

Reproducible build of `2b7ba26`: `target/near/kibble_arena/kibble_arena.wasm`, 592,167 bytes, code hash bs58
`2kJXL1BC3RqxBjmq6iS4qE4m5b5r3rguxiQrx3gadvHN` (sha256 hex `19f37993…d7d539`). No migration, no new key; 1.2 KB more
code (the arena has 0.55 NEAR free).

- `cancel_accepted` counts the estimate round's draw too: before, an owner could end a rule-7 duel as a draw three
  days after round 3's draw even when round 4 was drawn later (a regression test covers it).
- `guess_of` reads "5k" and "3.5K", plural scale words ("2 thousands"), and skips digits glued to a word ("x12").
  lib/estimate.ts and `pnpm verify` read numbers the same way.
- The duel's reason names the pets in the judge's sentence (`signed::name_replies`): a judge says "pet 1" in its
  reading order, which a round's seed may set B first, so #97 and #101 on chain read "pet 1" for the pet read
  second. Settled duels keep their old reason; the site shows the named one.

```bash
near contract deploy arena.kibble.near use-file "/Users/isaacessuman/Near Hackathon Project/target/near/kibble_arena/kibble_arena.wasm" without-init-call network-config mainnet sign-with-keychain send
```

Then record it in both releases files and run `pnpm verify`.
