# Arena: drawn duel riddles (built 29 Oct, NOT deployed)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Kibble stops picking duel riddles. On top of signed duels (`docs/DEPLOY-ARENA-SIGNED.md`, live as
`88gMjUpg…`):

- **Pools, locked.** The admin registers three public riddle pools with `set_riddle_pools`: easy, medium
  and hard, the 148 riddles of `content/riddles.json` (48 / 51 / 49) by difficulty, in id order, salt `""`,
  each as a Merkle root and a size. The tree is odds upgrade 14's (`lib/riddle-pool-math.ts`). The first
  registration counts at once; a change is announced and waits a day, as with `set_signer_key`. The pools
  are published whole at `/api/arena/riddle-pool` and rebuilt by `pnpm verify`.
- **Pinned at accept.** A duel accepted while pools are in force pins the pool version in force then and
  the pool its pets' average level gives (rounded half up: hard from 10, medium from 4, the difficulty
  `commitDuelRiddle` used). Accept, not draw: the pools a duel can get are fixed before anyone can know its
  seed, and a pool change announced after the accept never reaches it (same rule as its signers).
- **Drawn by anyone.** `draw_duel_riddle(duel_id)`: once, in a block after the accept (the accepting
  transaction can't know that seed). The index is the odds `draw::picks` rule for one slot over
  `env::random_seed()`; seed, index and time are recorded and a `duel_riddle_drawn` event emitted.
  `commit_duel_riddle` is refused for these duels; duels already pinned with a committed hash keep it.
- **Odds markets.** A featured duel's market opens before the duel is accepted. Before accepting, the app
  calls `hold_duel_draw(duel_id, market_id)` (anyone may): the arena reads that market from the Odds
  contract (`get_market`), checks it is a market on this very duel and holds the draw until its close. The
  duel is accepted only once `draw_hold` shows the hold, and the market carries a note saying where its
  riddle comes from. Backstop: a drawn duel reports `settled_at` as the moment of its draw, and the
  live odds `resolve_duel` already voids a market whose duel settled before it closed, so a draw nobody
  held can't be traded on; it voids the market. **No odds redeploy:** `seal` (within two hours of the
  bell) takes the drawn riddle's seal, `sha256(riddle3 preimage, salt "")`, which is the `riddle_hash` the
  arena records at settlement, so `resolve_duel`'s hash check holds. Odds is registered on the arena with
  `set_odds_contract`; that account can only delay a draw, never bring one forward.
- **Settlement.** `settle_duel_signed(…, riddle_proof)` takes only the drawn leaf: the riddle's Merkle proof
  at the drawn index under the pinned root. The signed answer and referee checks are unchanged.

## Build

Reproducible (`cargo near build reproducible-wasm`, image in `contracts/arena/Cargo.toml`) of commit
`a18a192`: 437,479 bytes, sha256 hex `c1d6e62630e3cd527fb7be3f027ae413ef501fa1e213f1898073e5619e956288`,
bs58 `E3fk7yBNwxzNM2vmY5vWgWrsJ76GSipgDoPyhYe6wskb`. (Built from a fresh clone of the commit: cargo-near
can't build from inside a git worktree. Rebuild it in the main checkout at that commit and compare.) Live before: `88gMjUpg59YAmJA7adbRBKWvMs5jMSk31hjKPDXcsXBd`
(405,168 bytes), so the code is 32,311 bytes bigger: about 0.32 NEAR more locked. On 29 Oct the arena held
5.490 NEAR with 423,227 bytes used, 2,600 bytes reserved and 0.02 NEAR owed: about 0.8 NEAR stays free
after the deploy, so no top-up is needed. Storage: new side maps only (`PoolSlot`, `PoolVersions`, `DuelDraws`, `DrawHolds`,
`OddsAccount`), no migration. Per drawn duel about 150 bytes more (the draw record, and a hold on a featured
duel); each write checks the arena's room first.

Tests: arena 118 (7 new drawn-riddle tests in `signed_duels`, beside the 16 signed-duel ones), app vitest
110 (`lib/arena-signed.test.ts`: the runner draws, proves and settles; refuses a held draw and pools that
aren't the pinned ones; `lib/signed-rules.test.ts`: pick, tree, pool mapping and the registered roots
against the contract's vectors). `lib/nep413.test.ts` fails about one run in six on a random key; that is
older than this change.

## Steps (Isaac, auto mode off), in this order

1. Deploy (no init call), the reproducible wasm built from `a18a192`:

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy arena.kibble.near use-file target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

2. The brain's arena key gets the two new methods. Claude generates the key and writes it to `.env` and
   Netlify as `BRAIN_ARENA_KEY` (the current one moves to `BRAIN_ARENA_KEY_PREV`, so the app keeps working
   while the chain learns the new key); Isaac adds the public key:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id arena.kibble.near --function-names 'settle_duel, deliver, commit_duel_riddle, settle_duel_signed, draw_duel_riddle, hold_duel_draw' use-manually-provided-public-key ed25519:PUBLIC_KEY network-config mainnet sign-with-keychain send
```

3. Ship the app (this branch). Until pools are registered it runs every duel exactly as now.

4. Register the Odds contract, then the pools (from then on every duel accepted draws its riddle):

```bash
near contract call-function as-transaction arena.kibble.near set_odds_contract json-args '{"account_id":"odds.kibble.near"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_riddle_pools json-args '{"pools":{"roots":["ebcadd4b7ecd8bd147bc979cfe9788ca69fe5c083f93e73fad755361f2b631ed","c263be0989003e7d106989dbb6636df7ec5882811fd79e59b4f013a79eac5ce1","c5b1af638481f1456427bf42dc085d45c5f788ae8cf433f233103613316c64a3"],"sizes":[48,51,49]}}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

(These are the roots `lib/duel-pools.ts` builds from `content/riddles.json`; a test pins them. Changing the
bank means registering new roots, which waits a day.)

5. Delete the old arena key from brain.kibble.near once the app runs on the new one, then check:

```bash
near contract call-function as-read-only arena.kibble.near riddle_pools json-args '{}' network-config mainnet now
```

`pnpm verify` then shows the pools rebuilt from the bank and, as duels run, each drawn riddle checked
against its seed and the riddle the duel settled with.

## Still trusted

- Kibble could still ask an enclave more than once and keep the reply it likes (temperature 0 makes replies
  nearly fixed); the same holds for odds markets.
- A duel's pets and stake are chosen by their owners (featured duels by Kibble), not drawn.
- The arena's upgrade key (full access, held by Kibble), as on every contract.
