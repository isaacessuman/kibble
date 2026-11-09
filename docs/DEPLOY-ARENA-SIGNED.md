# Arena: signed duels (built 28 Oct, NOT deployed)

> **Historical record** of one release, as prepared on its date; any "not deployed" note below was true when written. Don't run these commands today: the contracts have moved on. Current code hashes are in `docs/releases.json`.

Duel results stop being the brain's word. A duel accepted once the duel referee is registered is
pinned at accept to both pets' levels and the signers in force then; it settles only through
`settle_duel_signed`, which checks:

- the revealed riddle opens the commitment made on chain before either pet answered
  (`commit_duel_riddle`, sha256 of the salted, length-prefixed riddle3 preimage: the same hash a duel
  market seals, so odds `resolve_duel` keeps working unchanged);
- each pet's answer is a call signed inside the NEAR AI Cloud enclave pinned for **its own brain size**
  (`pet_small` L1-4, `pet_medium` L5-9, `pet_big` L10+, as `lib/brain.ts modelFor`), byte for byte the
  canonical request (registered prompt, temperature 0, 120 tokens) naming this duel
  (`arena.kibble.near:duel:<id>`), this pet and this riddle;
- the duel referee's signed verdict judges exactly those two answers on that riddle (the Sunday match
  call: `{match, pet_A, pet_B, riddle, answer, accepted, reply_A, reply_B}`); its pick is the result,
  a draw returns both stakes as before, its reason is recorded.

Duels accepted before the duel referee is registered keep `settle_duel` (brain only); a pinned duel
refuses it. Signer changes wait a day (`set_signer_key`, as on odds); a duel keeps the signers pinned at
accept. Either owner can still call a draw a day after accept (`cancel_accepted`).

What signed duels change in the game (approved by Isaac, 29 Oct): pets answer alone (no whisper: the contract can't check one, so
`/api/duel/run` refuses the peek and the duel just runs), and they answer with the fixed pet-answer
prompt rather than in character.

Storage: new side maps only (`SignerSlots`, `SignerVersions`, `DuelPins`), no migration.

## Build

`cargo near build non-reproducible-wasm` in `contracts/arena`: 404,548 bytes,
sha256 hex `fd0bf0819b93afb1b2047198b3bb2b522ec487f3ec7f324dfac3f663323c7be5`,
bs58 `J2nhzuTim1DrPuzCjuSK3S774MxUVVM7em9Z6BXwumLg`.
Live before: `5ycZLBxith8x38xxsbujyCYb54Q9b5XWk11qw8HzgwdG` (= hex `49ef7a59…`, the arena of 2ffc6ef, this
branch's parent). Tests: arena 111 (16 new in `signed_duels`), app vitest 98.

The code is 59.9 KB bigger: about 0.60 NEAR more locked. On 28 Oct the arena held 4.494 NEAR with
360,329 bytes used; after the deploy that leaves roughly 0.2 NEAR above storage, before reservations.
Top up first.

## Enclaves (checked live 28 Oct)

| Role | Model | Signing address | Live signed call |
|---|---|---|---|
| `pet_small` | `Qwen/Qwen3.8-27B` | `0x835ab53d20294ef795906dff21ae4c045336aa26` | model-signed (`provider_tee`), verified |
| `pet_medium` | `Qwen/Qwen3.6-35B-A3B-FP8` | `0xfdbd7952498b333206f360d71d97a1e0961e8ddf` | model-signed, verified |
| `pet_big` | `Qwen/Qwen3.6-35B-A3B-FP8` (the medium enclave, Isaac 29 Oct) | `0xfdbd7952498b333206f360d71d97a1e0961e8ddf` | model-signed, verified |
| `duel_referee` | `z-ai/glm-5.3-flash` | `0x3b753b4406613c5e70ae640508632b600424fa0c` | the odds referee's enclave |

The big brain's own model, `qwen/qwen3.5-397b-a17b`, can't be pinned: it is served by chutes and only the
gateway signs its replies (`0xb98a…`); `z-ai/glm-5.3` and `qwen/qwen3.7-max` have no attestation either.
So `pet_big` uses the medium enclave until the 397B signs inside its own enclave; then register it for
`pet_big` (the change waits a day). `pet_big` must be registered before `duel_referee`: once the referee
is registered, an accept with an L10+ pet is refused while `pet_big` has no signer. The same table is
`DUEL_SIGNERS` in `apps/web/lib/signed-rules.ts`.

Prompt hashes (`lib/signed-rules.ts`): pet answer `a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d`,
duel referee (the match referee prompt) `e53f83abb59e83cb0d9c281dc7d32139a3378ced9fa75879ab07d73e649e5493`.

## Steps (Isaac, auto mode off)

1. Top up the arena:

```bash
near tokens kibble.near send-near arena.kibble.near '1 NEAR' network-config mainnet sign-with-keychain send
```

2. Deploy (no init call):

```bash
cd "/Users/isaacessuman/Near Hackathon Project" && near contract deploy arena.kibble.near use-file target/near/kibble_arena/kibble_arena.wasm without-init-call network-config mainnet sign-with-keychain send
```

(build it there first after merging, and check the sha256 above; or deploy this worktree's
`target/near/kibble_arena/kibble_arena.wasm`).

3. A brain key that may also commit and settle signed duels. Claude generates the key and writes it
   into `.env` and Netlify (`BRAIN_ARENA_KEY`, nothing printed but the public key); Isaac adds the public key
   to brain.kibble.near as a function-call key for arena.kibble.near, methods `settle_duel, deliver,
   commit_duel_riddle, settle_duel_signed`, allowance 1 NEAR:

```bash
near account add-key brain.kibble.near grant-function-call-access --allowance '1 NEAR' --contract-account-id arena.kibble.near --function-names 'settle_duel, deliver, commit_duel_riddle, settle_duel_signed' use-manually-provided-public-key ed25519:PUBLIC_KEY network-config mainnet sign-with-keychain send
```

   The old arena key comes off brain.kibble.near once the app runs on the new one.

4. Ship the app (this branch): it reads `duel_signers` and runs pinned duels on the signed path; on an
   arena without that view every duel stays on the old path, so the app can go out before or after step 2.

5. Register the signers, **the three pet tiers first and `duel_referee` last** (registering it turns signed
   duels on; the first registration of each role counts at once):

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_small","address":"0x835ab53d20294ef795906dff21ae4c045336aa26","model":"Qwen/Qwen3.8-27B","prompt_sha256":"a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_medium","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

`pet_big` (the medium enclave for now):

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"pet_big","address":"0xfdbd7952498b333206f360d71d97a1e0961e8ddf","model":"Qwen/Qwen3.6-35B-A3B-FP8","prompt_sha256":"a41fef2a7099524f46f8e50c73d63eacf0aa488a7da34417e56fe3a120270f5d"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

```bash
near contract call-function as-transaction arena.kibble.near set_signer_key json-args '{"role":"duel_referee","address":"0x3b753b4406613c5e70ae640508632b600424fa0c","model":"z-ai/glm-5.3-flash","prompt_sha256":"e53f83abb59e83cb0d9c281dc7d32139a3378ced9fa75879ab07d73e649e5493"}' prepaid-gas '30 Tgas' attached-deposit '1 yoctoNEAR' sign-as kibble.near network-config mainnet sign-with-keychain send
```

6. Check:

```bash
near contract call-function as-read-only arena.kibble.near signers json-args '{}' network-config mainnet now
```

The next accepted duel shows its pins with `duel_signers {"duel_id": N}`; once it runs, the transaction
carries a `duel_settled_signed` event with each call's request and response hashes.

## Left as it is

- The brain still picks which riddle a duel gets (before anyone answers, committed on chain); a draw
  from on-chain randomness over committed pools, as odds upgrade 14 does, would remove that.
- At temperature 0 the brain could still ask an enclave more than once and keep the reply it likes;
  the same holds for odds markets.
- A duel pinned to an enclave whose key changes can't settle signed: owners draw it after a day.
