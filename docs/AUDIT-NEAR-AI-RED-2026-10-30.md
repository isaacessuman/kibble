# Security review with NEAR AI Red (30 Oct 2026)

Every part of Kibble's code was reviewed by NEAR AI Red's two security models, running in NEAR AI Cloud
enclaves. Each finding was then checked by hand against the code, and the real ones were fixed. This page
covers what ran, what it found, and what changed.

## How it ran

- **Models:** `deepseek-ai/DeepSeek-V4.1-Flash-1017-abliterated` and `Qwen/Qwen3.8-27B-abliterated`. These are the
  NEAR AI Red models, tuned not to refuse exploit hunting. Each piece of code went through both.
- **Scope:**
  - the three contracts (pets, arena, odds), split into pieces of about 40 KB, each carrying the contract's state
    and type definitions;
  - every API route group, with the sign-in helpers as context;
  - every server library;
  - the Next.js config, CSP and scheduled functions;
  - `kibble-kit` and `kibble-mcp`.

  That is 55 pieces and 110 reviews, driven by `apps/web/scripts/`-style tooling (`red-scan.mjs`, kept outside the
  repo).
- **Prompt:** an attacker model (any player, trader, guest, wallet user or visitor; not the admin) and a request
  for concrete, exploitable issues only, as JSON.
- **Signatures:**
  - **Non-streamed replies** are signed by each model's own enclave key: `provider_tee`, `0x9791…` for Qwen and
    `0xcc1a…` for DeepSeek, both in the attestation report.
  - **Streamed replies** (used later to keep long reviews alive) are signed by the NEAR AI gateway. Both kinds bind
    the exact request and reply bytes.

## Coverage, stated plainly

- **Usable lists:** 45 reviews returned a parseable list of findings.
- **No answer:** about 40, mostly the large contract pieces, returned nothing. Those models spent their whole output
  budget reasoning and never wrote one.
- **Failed:** 24 failed outright, from connection limits or the account's credit limit.

So the contracts got the least model coverage. They are covered instead by their test suites (pets 214, arena 125,
odds 156), the 27 Oct and 28 Oct reviews (`docs/AUDIT-2026-10-27.md`, `docs/ODDS-REVIEW-2026-10-28.md`), and
`pnpm verify` against mainnet. A second Red pass over the contracts, with output limited to the findings list,
is worth running.

## Results

| | Findings |
|---|---|
| Reported | 148 (5 critical, 51 high, 58 medium, 34 low) |
| Not real once checked against the code | 69, including all 5 "critical" |
| Real, medium | 1 (chat text public) |
| Real, low | 78 findings, 35 distinct issues |

**Why the five "critical" findings are not real:**
- **The public riddle pools page:** riddles are drawn after betting closes, and the pools are public on purpose.
- **"Any account's key passes the admin check":** both admin routes first refuse any account but kibble.near.
- **"`toYocto` inflates amounts a million-fold":** the scanner's arithmetic was wrong (0.001 NEAR is 10²¹ yocto).
- **"Season pass rewards repeat":** a pet that already owns a reward is skipped.
- **"Any pets key opens a session":** only the account's owner can add such a key. This was later tightened anyway.

## What was fixed

**Medium: chats were public** (31687ab)
- **The leak:** the pet page, `/api/pet/ID/verify` and `/api/pet/ID/prove` returned recent chat to anyone.
  `/card/ID` showed the pet's latest reply, whatever it was.
- **Pet page:** chats are now private. Visitors see only the town's lines (encounters, visits), and the owner's
  page loads the rest from `/api/pet/ID/history`.
- **Verify:** points to the NEARFS snapshot, which holds the conversation only by its hash.
- **Prove:** shows private texts as sha256 and length unless the owner asks.
- **Cards:** show a reply to the town, or a line its owner shared (`/api/pet/ID/share`).

**Low, sign-in and limits** (b5e540e, a07081f, 422e86d, 9846c75, c1f4b11)
- **Pets function-call keys:** only guest and player accounts may sign in with one; everyone else signs with a
  full-access key.
- **Ownership cache:** ownership is re-checked on every owner action, and only a "no" is cached, so a sale takes
  effect at once.
- **Order of checks:** rate limits now run before chain lookups on admin, relay, duel, quote, meet, race, refill,
  demo, talk, voice, tricks, diary, Telegram home, name-free, pets/of and shop.
- **Relayer:** duplicate checks now come before the limits.
- **Telegram:** commands are limited per user.
- **Voice:** the upload size is checked before parsing, and the daily voice cap is shared by everyone who talks to
  a pet.
- **Refill:** the one-refill marker is reset only on errors that can't have landed.
- **Guest calls:** the fallback is signed at the relayed call's nonce, so at most one of the two can land.
- **Duel route:** lookups now fail closed.

**Low, markets, jobs and renders** (f1d9bbb, 1a45e89, 1d7d306, 90abff6, 1c68d69, 6d49657)
- **Cross-chain talk grants** keep their price.
- **Paid messages:** a feed that crosses a level is priced fairly.
- **Wishes** must feed the fountain's pet.
- **Card and postcard** assets are cached, and the 3D routes use a fixed site origin, own-key lookups and generic
  errors.
- **Job briefs:** every kind is screened.
- **Season fields** shrink to fit the contract's 16 barred accounts.
- **A failed market open** drops its level snapshot.
- **Market fields** are held before their market opens.

**Also found on the way**
- **CDN cache** (fba9b3f): the cache ignored query strings on the riddle pool, card and postcard routes.
- **Featured duels** (fa3bbfc): the duel picker chose pets already locked in another duel.
- **Diary snapshots** (8f0a9d2): no gateway served them, so they are now readable from the chain.

**Low, pets contract** (d0015e6, 7cdf472, e742f68: built and tested, deployed with the next pets release)
- **Base pocket:** approve-to-zero is signed only when the target is that chain's USDC, since on an ERC-721 it would
  approve token #0.
- **Savings jars:** there were at most 60, because one payout paid every jar in one transaction's gas, so anyone
  could fill the slots. Payouts now run in pages driven by `savings_tick`:
  - weigh, 200 jars per tick;
  - plan, 100 jars per tick;
  - pay, 40 entries per tick.

  The cap is gone, and the 1 NEAR minimum stays. Jars hold still only while they are counted, after which each jar's
  amounts are fixed in a plan, so none is paid twice or skipped.
- **Tests:** 400 and 1,001 jars, failures with recovery, and random runs (300 and 150 jars, 4,000 steps) checking
  after every step that no NEAR appears or vanishes.

## Not changed (decisions or trade-offs)

- **Visit prompts:** a visiting pet's line still reaches the visited pet's context. Names are restricted on chain,
  and no script path exists. To be revisited with the brain's prompt.
- **Daily letters:** they are written from the pet's whole memory and can be read by anyone with the pet's number.
  Whether letters stay public is the owner's decision (open).
- **Second accounts:** owners betting from a second account is a documented market trade-off
  (`docs/ODDS-RESEARCH.md`).
