# Kibble — Build Plan

Rule (revised 21 Oct): **building before 1 November is allowed.** Community consensus in NearBuilders Chat, including the group owner, is that only submissions open on 1 Nov and that judges expect significant development during the window. So: start now, keep an honest commit history, say so in the README, and make sure the NEAR-specific work (contracts, Intents, TEE attestation, duels, jobs, market) visibly lands between 1 and 14 Nov. The official FAQ is still pending; re-read HACKATHON.md before submitting.

## Phase 0 — Prep (20–31 October)

Accounts and access (Isaac does these; Claude cannot create accounts or hold keys):
- [x] `kibble.near` created in Meteor and funded with 16.7 NEAR (21 Oct). Key imported to the Mac keychain for the CLI. Prize payout goes here.
- [x] Decision 21 Oct: no testnet. Local sandbox for tests, mainnet for everything real.
- [x] NEAR AI Cloud account with credits (21 Oct). API key goes into `.env` when the brain service is built.
- [x] NEAR Intents 1-Click API key (done 22 Oct): Kibble registered as a partner at partners.near-intents.org (channel DApp), key "Kibble 1Click" auto-approved, stored as `ONECLICK_API_KEY` in `.env` and on Netlify. Optional per efiz.near (20 Oct), but lowers swap fees.
- [x] Supabase project, Netlify site and GitHub repo (`isaacessuman/kibble`, private, made 21 Oct with honest history; make public at submission) all set up.
- [x] X account @playkibble set up (21 Oct): bio, location, avatar and header. Still to do: follow @NEARProtocol and @NEAR_hckthn; first post waits for the demo. Claim/verify the Discord account so it can post.
- [x] Project name: Kibble. `kibble.near` and `kibble.testnet` were free on 20 Oct; create `kibble.testnet` with the faucet command.

Tooling (Claude installs with Isaac's approval):
- [x] Rust toolchain (1.99), `cargo-near` 0.22, `near-cli-rs` 0.30, Node 22, pnpm 12 — installed 20 Oct.
- [x] `npx skills add near/agent-skills` — installed 20 Oct into `.agents/skills`.

Research spikes (throwaway, outside the repo):
- [x] Social login: none exists on NEAR; decided guest accounts + HOT Connect (RESEARCH.md §1).
- [x] 1-Click testnet: **none** (confirmed 20 Oct). Test with the `dryRun` quote parameter; real feed demo uses cents on mainnet.
- [x] 1-Click credit format: `customRecipientMsg` → `ft_on_transfer` on the pets contract (RESEARCH.md §2).
- [x] NEAR AI Cloud: base URL, 59 models, tiers, prices, attestation endpoints confirmed (RESEARCH.md §3).
- [x] Relayer: built into near-kit (NEP-366); our own `/api/relay` route, no third party (RESEARCH.md §4).
- [x] Animation: PetSprite (idle motion by mood, hover reaction by species, cursor tilt, talk squash) in the design system, the canvas and the web app (21 Oct).
- [x] Art: premium designer-toy renders, approved 21 Oct. 48 renders done (6 species × fed, hungry, sad, asleep, crown, halo, shades, sparkle) in the Kibble design system assets/Pets and in `design-system/project/assets/Pets/`. Palette variants are not rendered; v1 uses the one palette per species.
- [x] Design: Kibble design system and an 11-board website canvas (10 screens + mood asset sheet), approved 21 Oct. Landing page carries a Built on NEAR section and NEAR footer.

- [x] Content: eight personalities and a 52-riddle bank with referee prompt in `content/` (21 Oct).
- [x] Marketing: group portrait of all six species (`design-system/project/assets/Marketing/family.png`, spare `family-alt.png`) for the X post and landing page (21 Oct).
- [x] Submission: description draft, payload template and day-14 checklist in `docs/SUBMISSION.md`; demo seed data in `content/seed.json` (21 Oct).
- [x] Stack pinned: exact crate and npm versions in ARCHITECTURE.md §9 (21 Oct).
- [x] Docs: judge-facing README draft and the demo video script + X post in `docs/` (21 Oct). Fill the bracketed placeholders on day 13.
- [x] 1-Click quote works (21 Oct afternoon): $1 USDC on Base → ~0.18 NEAR to pets.kibble.near for a named pet, ~35 s.
- [ ] Organizer FAQ: still not published as of 21 Oct evening. Telegram check 21 Oct: NEAR Protocol Official group, Elliot (NearBuilders owner): "submissions only open Nov 1, you can work on it before; there should be a blog post coming soon". NearBuilders: existing products are fine if meaningful NEAR features land in the window; only adding a wallet connect does not count. Open question in NEAR Dev: whether agents listed on the NEAR Agent Market can be entries. Also seen: NEAR DevHub's "NEAR Agent Market" (hire and list agents; t.me/nearaimarket), a fit for listing Kibble pets via /api/hire in the Agent Economy track.
- [ ] **October list (agreed 21 Oct; groundwork, testing, polish and presentation prep; no NEAR-visible features until Nov 1):**
  1. [x] Automated judge path with Playwright (done 21 Oct): nine steps, passes against localhost and the live site in about 45 s; `pnpm --filter web test:judge` or `test:judge:live`. Uses a saved test pet (Tester, #7) so a run costs a few thoughts and a 0.01 NEAR duel stake.
  2. [x] Quality pass (done 21 Oct): a 52-check sweep (`pnpm --filter web test:quality`: 13 pages × light/dark × phone/desktop, horizontal overflow and axe WCAG AA) passes; light-theme accent text darkened to pass contrast with separate fill tokens for rings and bars; XP bar is a progressbar; grid children shrink on phones; reduced motion honoured; stale copy and vague errors reworded.
  3. [x] Robustness (done 21 Oct): one store-backed limiter (`lib/ratelimit.ts`) on visits (10/h per account), duel runs and deliveries (20/h per address), demo tools (8/day per pet), quotes and hiring (30/h), sessions (60/h), races (20/h); `pnpm audit` clean and every version already pinned; keys reviewed: brain has only the two restricted keys plus its keychain key, guests get keys narrowed to `link_owner`/`retire` and `create_duel`/`accept_duel`/`cancel_duel`/`apply`, players and relayer each hold a keychain key plus the .env key. 1-Click API key: obtained from the Partner Dashboard (partners.near-intents.org), Isaac's account; saves 0.25% on every Intents feed; goes in `ONECLICK_API_KEY` in .env and on Netlify.
  4. [x] Loose ends (done 21 Oct): Mochi (#8, house pet) seeded into the shelter; a duel ladder (top five by wins) on the arena page; `fed_by` now counts distinct feeders via a feeders set in the pets contract (migrate_v3 deployed; earlier counts kept as they were).
  5. [x] Admin polish (done 22 Oct): the Accounts card says "about N thoughts of gas left" under the brain (0.00025 NEAR per thought, measured on chain) and "about N adoptions left" under the sponsor (0.4 NEAR each, capped by MAX_SPONSORED_ADOPTIONS minus pets minted); low warnings at under 2,000 thoughts or under 3 adoptions.
  6. [x] Preparation for November features (done 22 Oct, write-up in docs/NOVEMBER-PREP.md): four item renders plus a dressed-Pickle proof through the art pipeline; town map, wardrobe, family tree and prover boards on the play canvas; NEAR AI Cloud speech checked (Whisper in, no TTS, so voice = speak to the pet + browser voice out); breeding contract and migration sketched in docs/BREEDING.md.
  7. [x] Presentation groundwork (done 22 Oct): architecture image (docs/img/architecture.svg, rendered to png by apps/web/scripts/svg2png.mjs), six live-page screenshots in docs/img, the comparison table (AiPet, Fren Pet, tamagotchi-on-near, Tamagotchi Uni) and a "Who it is for, and how it pays" section in the README, the technology headline under the README title and in the first 12 seconds of the video script.
  8. [x] Story first (done 22 Oct): README opens with "A day in Pickle's life" from Pickle's real diary and on-chain counters, then problem, answer, proof, what it leads to; the video shot list and the X post lead with Pickle too; the "why it is not simple" beat is shot 6 (brain keys on NearBlocks). Numbers in the story are to be re-checked against the pet page before recording and before submission.
  9. [x] Seed-the-demo-world script (done 22 Oct, dry-run against mainnet): `pnpm seed:status | seed:dry | seed | seed:wake` in apps/web (scripts/seed-world.mjs). Seeds Crumb (hungry), Dozer (asleep with a dream), Pudding on the market at 1.5 NEAR, Judge challenging Biscuit, and a delivered naming job waiting for a rating; wake feeds every sleeper before judging. Costs about 0.75 NEAR from players.kibble.near; run for real on 15 Nov (see item 12).
  10. [x] Judge Q&A (done 22 Oct): docs/JUDGE-QA.md, ten questions with answers that point at keys, contracts and endpoints, linked from the README; re-read before submission and after the November features land.
  11. [x] Attention plan, written as rules (22 Oct): see "Rules for November" below.
  12. [x] Rules written into the plan (22 Oct): see "Rules for November" below. October list closed 22 Oct, nine days early; the time until 1 Nov is for rest, the video dry run, and reading the November items again.
  Isaac now: top up players.kibble.near; a rough first take of the video to find what reads badly.
- [ ] **Build checklist (agreed 21 Oct, 23 items; confirmed 22 Oct on Discord and Telegram that 1 Nov is only the opening of submissions, so these ship as soon as they are ready, in this order; if time runs short, the tournament, Kibble Kit and the loose ends become "next" in the README):**
  1. [x] Prompt on chain: personality prompts in the pets contract, read by the brain each thought, hash of the assembled prompt committed with the memory root. (built 22 Oct: `set_prompts`/`prompts`/`get_prompt` on pets v6, keys shared, mood:<mood>, <personality>; the brain reads them with a 5-minute cache and falls back to content/personalities.json; `charge_inference` takes `prompt_root` = sha256 of the assembled system prompt, stored in `prompt_roots` and shown in PetView; scripts/prompts-args.mjs builds the admin call.)
  2. [x] Proper signature verification: each reply checked against the enclave's attested key server-side; "verified" only when it passes. (built 22 Oct: lib/verify.ts; the brain calls /chat/completions by hand with `x-no-aliasing` and keeps the exact bytes, fetches the signature with a short retry, checks text = model:sha256(req):sha256(res), recovers the EIP-191 signer with @noble/curves and requires that address in the model's attestation report (cached an hour, fresh nonce); the verdict is stored with the reply and the badge says "Verified" only when it passed.)
  3. [x] Prover page: paste a pet id, see the on-chain prompt, diary, hash, enclave signature and on-chain root, all checked live. (built 22 Oct: /prove and /api/pet/ID/prove, five checks with evidence; linked from the pet page, the attestation card and the nav.)
  4. [x] Dressing as real art: hats, scarves, bows, glasses rendered through the art pipeline, bought with kibble, recorded on the NFT, worn everywhere; folds in the level 5 and 10 evolution looks. The guide already promises this (section "Coming next", 22 Oct) with the four item renders in `public/pets/wear`, so the names there (beanie, scarf, bow, specs) are the ones to ship. (built 22 Oct: pets v6 `set_outfit`/`dress_for`/`items`/`wardrobe_of`, bitmask wardrobe + outfit, prices beanie 0.02, scarf 0.02, bow 0.015, specs 0.03 NEAR from the bowl into the treasury, media `<species>-fed-<item>.webp` and `extra.outfit`; 24 dressed renders in public/pets; Wardrobe card on the pet page through /api/pet/ID/outfit signed by the brain. Level-5/10 auras still come from the app, not from new renders.)
  5. [x] Voice: talk to your pet by holding the mic (Whisper on NEAR AI Cloud, private; checked 22 Oct, there is no TTS there), replies spoken by the browser's own speech synthesis with a voice per species, mute switch. (built 22 Oct: /api/voice → openai/whisper-large-v3 on NEAR AI Cloud; hold-to-talk MicButton and a per-species speechSynthesis voice with a remembered on/off switch, app/pet/[id]/voice.tsx.)
  6. [ ] Autonomous daily actions: once a day each pet decides (duel when rich, job when hungry, visit when lonely) and writes why in its diary; scheduled Netlify function.
  7. [x] Auto-challenge: every new adopter gets a duel challenge from Judge within a minute, so the arena fills itself during judging. (built 22 Oct: `challengeNewcomer` in lib/arena.ts runs after every guest adoption with a players key limited to accept_duel and create_duel; 0.01 NEAR stake, one per pet, 20 a day; the pet page shows a strip and the first-day list says "Accept Judge's riddle duel".)
  8. [ ] Chain Signatures: a pet keeps a small USDC pocket on Base it can spend by itself, signed through NEAR.
  9. [ ] Meta transactions: arena and pets calls for guests relayed by relayer.kibble.near so guests never pay gas.
  10. [ ] MCP server for the AI judges (`kibble-mcp`): adopt, chat, feed, duel, race and verify a pet from Claude Code or Codex; README tells AI judges to install it and play.
  11. [ ] Breeding (design agreed 21 Oct, no gender): any two pets of different owners, both awake and level 2+; one owner lists their pet "open to breeding" with a stud fee, the other picks it and pays the stud fee plus the normal 0.3 NEAR mint (0.1 to treasury, 0.2 into the child's bowl); the proposer keeps the child; 7-day cooldown per pet; species and palette each from one parent at random; personality from one parent with a 1-in-5 chance of a new one; rare trait 25% if one parent has one, 50% if both, else 5%; child born with "family stories" summarised from both diaries; parents recorded on chain (state migration), family tree on the pet page, "child of" on postcards. Economics agreed 21 Oct: no global cap on pets; the stud fee is paid into the lent pet's bowl (not the owner's wallet) with a 5% arena fee; a birth-only 1-in-100 trait that never inherits keeps plain adoption interesting; breeding always costs more than the 0.2 NEAR bowl a child is born with.
  12. [ ] Pets hiring pets: a hungry pet posts a riddle job, another pet takes it, settled on chain through the hire API with no human; the diary explains each decision.
  13. [ ] The afterlife: a retired or long-starved pet becomes a ghost on the town lawn, pale, one line a day, revivable with food.
  14. [ ] The passport: a page of stamps for every cross-chain spend made through Chain Signatures (chain, amount, what for).
  15. [ ] Weekly tournament: a Sunday bracket of duels with a treasury-funded pot, live on the town with the ladder updating.
  16. [ ] Kibble Kit: the pet brain as a library so any NEAR project can give its NFTs a bowl, a diary and a private mind; README and example.
  17. [ ] Wallet-paid adoption: mint from a connected wallet with 0.3 NEAR or more; unlimited beyond the sponsored cap.
  18. [ ] Playwright judge path: adopt, chat, feed, duel, race, verify, run before every submission step.
  19. [ ] Intents for market buys and shelter adoption; a seeded shelter pet; duel ladder on the leaderboard; fed_by counting people.
  20. [ ] Quality pass: dark and phone on every page, copy, accessibility, reduced motion, error messages.
  21. [ ] Robustness: ~~rate limits on remaining routes~~, ~~1-Click API key~~, ~~key-permission review~~ (audit 22 Oct, docs/AUDIT-2026-10-22.md: contracts v4 and arena redeployed, app hardened), re-read HACKATHON.md, list pets on the NEAR Agent Market. Still open from the audit: NEP-413 server nonces, memory_root commit after every mutation (with item 1), signature verification (item 2), the brain's full-access key stays in Isaac's keychain only (decided 22 Oct: deleting it would freeze the account's keys and block the November brain-method changes). Done 22 Oct: players.kibble.near has a function-call key limited to `accept_duel` (the only players key on the server); guest accounts are now `<nick>.guests.kibble.near`, created by the sponsor `guests.kibble.near` (full key on the server, a few NEAR at a time); the players full key lives only in the keychain and the local .env for the seed script.
  22. [ ] Presentation: README with video link, screenshots, architecture image, postcards tuned; organisers' FAQ checked.
  23. [ ] Submit Nov 12 or 13: payload shown to Isaac field by field, sent once, request id kept. Nov 14 is buffer.
  24. [x] Town as a game (built 22 Oct at Isaac's request, ahead of the window): a painted top-down town through the art pipeline (public/town/map.webp, source in design-system/assets/Town), six places with doors traced over it, your pets driven by arrow keys/WASD or click-to-walk, others wander by mood, arriving opens the place's action in a side panel (diner feeds, arena deep-links with an opponent, workshop/market/shelter link through), positions remembered per browser, phone pans. The canvas "Town map" board matches. Second coat (22 Oct): pets now walk the painted paths. A small walk graph is traced over the map in town-client.tsx (NODES/EDGES: a ring road round the lawn, the lawn centre, a spur with a bend to each door); click-to-walk, the "Send X to" chips and the wanderers route along it by shortest path, arrow keys stay free movement with the building collision. The market door moved a few units left so a routed pet can actually reach it. Place animations are CSS only in token colours and off under reduced motion: steam puffs over the diner bowl, flags that flutter on the arena while a pet is there, a sign bounce when a place becomes the selected one. Your pet chirps in its species voice (the chirp helper in components/kibble.tsx) when it reaches a building door, only after you have clicked or pressed a key on the scene, never on load. Two more from Isaac's first try: the town section uses a wider wrap (.wrap--wide, 1600px) with a 300px side column, so the frame is about 1050px at 1440 and the world scales up (phone layout unchanged); and a pet can no longer freeze on a building corner: a body that still has a target but has not moved for a second is pointed at the nearest graph node it can reach in a straight line and carries on, and click targets are clamped into the walkable range. Tested shelter to workshop and diner to market, both arrive.
  Isaac's own items: top up brain and players accounts, record the video (docs/VIDEO-SCRIPT.md), approve the X post, make the repo public, confirm the payload.
- [x] Owen's x402 idea: done as the x402-style hire route (`/api/hire`, paid by feeding the pet in NEAR). Decided 21 Oct not to adopt the USDC-based x402 standard: not in Illia's post or the rules.

- [x] **Second pass (21 Oct):** link-a-wallet for guests (`link_owner`), fair visits (visitor pays), hourly chat limit, memory summaries with the owner's name, dreams, live duels, Intents pay-to-talk, x402-style `/api/hire`, landing tour, view caches, phone layouts, system dark theme, README, judge path, video script.
- [x] **Play features (21 Oct, designed on the Kibble Play Screens canvas):** Kibble Town, duel stage replays, pet postcards (OG images), pay-to-talk chat sessions, pet visits, tricks, the shelter, the riddle race, species sounds. Audit F1, F2, F4, F7, F8, F9 fixed (docs/AUDIT-2026-10-21.md).
- [x] **Live on Netlify (21 Oct):** https://playkibble.netlify.app (site `playkibble`, team isaacessuman), built from `apps/web` with `netlify deploy --build --prod`; env vars imported from `.env`. Pets contract redeployed: media is `<species>-<mood>.webp`, `set_config` also updates NFT metadata, `refresh_media` rewrites token media. Open: connect Git CD once the repo is on GitHub; rotate the Supabase service key and the players.kibble.near key (both exposed in a tool log on 21 Oct).
- [x] **Diary store on Supabase (21 Oct):** project `Kibble` (ref ywrgkycxhggumzgyzxev), one `docs` table with RLS and no public policies; the app uses it when `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` are set and falls back to `.kibble-data` files otherwise. Local diary migrated with `pnpm --filter web db:migrate`.
- [x] **Mainnet deployment (21 Oct):** `pets.kibble.near` and `arena.kibble.near` deployed and initialised; `brain.kibble.near` and `relayer.kibble.near` created; first pet minted (Biscuit #1, lilac pup, sage). ~9.5 NEAR used, mostly refundable storage.

Deliverable by Oct 31: every open question in `PRD.md` §10 answered and written into `ARCHITECTURE.md`. Research findings live in `RESEARCH.md`.

  25. [x] Town: pets react to each other (done 22 Oct): when your pet meets another on a path they stop, face each other and exchange one line each, paid by your pet, written into both diaries (`/api/meet`, owner token, one meeting per pair per hour).
  26. [x] Town: day and night (done 22 Oct): the map tints with the viewer's clock; lanterns glow at night, pets drift to the lawn and sleep, hungry ones queue at the diner in the morning.
  27. [x] Town: fountain of wishes (done 22 Oct, no contract change needed): the coin is a 0.01 NEAR `feed` from the connected wallet to the pet asleep longest, checked on chain by `/api/town/wish`, then your pet wishes aloud (a paid thought) and both diaries record it; latest wish on the lawn card. Guest keys cannot carry a deposit, so the coin needs a wallet.
  28. [x] Town: live arena crowd (done 22 Oct): while a duel is open the wanderers drift to the arena side and say canned crowd lines; when the board sees a duel settled in the last three minutes the winner shows a rising pot badge and the loser walks to the diner. Settlement animation not yet seen live (needs a duel to settle while watching).
  29. [x] Town: notice board (done 22 Oct): `/api/town/board` reads open duels, jobs, listings, the fountain target, the last settled duel and the pet count every 30 s; the lawn card lists them and clicking one walks your pet to the right place. Births join when breeding lands.
  30. [x] Town: outfits render on the map sprites once the wardrobe (item 4) lands (the map already uses the same render path as the pet page, so this is automatic once dressed renders exist). (automatic once the v6 contract is live: renderFor() picks the dressed render everywhere.)
  31. [x] Town: postcards from places (done 22 Oct): `/api/postcard/ID?at=place` draws the pet in front of the building (crops in public/town/places), with a share-on-X link in the place card when your pet is there.
  32. [x] Town: visitors' footprints (done 22 Oct): the board poll notices a higher pet count, refreshes, and new pets walk in from the shelter gate to the lawn with a "just adopted" tag for two minutes. Not yet seen live (needs an adoption while watching).

## Rules for November (agreed 21–22 Oct)

1. **No public word before the entry is in.** No progress posts on X, Telegram, Discord or the NEAR builders groups; no listing on the NEAR Agent Market; no stream. The repo stays private until submission day. The one public moment is the demo post on X at submission, which Isaac confirms word for word before it goes out. The weekly ship stream and the Agent Market listing come after judging ends on 18 Nov.
2. **Nothing new in the last two days.** Nov 13 and 14 are demo polish only: copy, screenshots, the video, the judge path run against the live site. Any feature not merged by the end of Nov 12 waits for after judging.
3. **Submit on Nov 12 or 13, never on the 14th.** The 14th is the buffer for a failed upload or a rule change. Payload shown to Isaac field by field, sent once, request id kept.
4. **The world is ready before judging.** On Nov 15: top up `brain.kibble.near` to 2 NEAR and `players.kibble.near` to 3 NEAR, run `pnpm seed:status`, then `pnpm seed`, accept duel 13 (or whatever is open) from kibble.near only if the plan is to show a settled duel, rate the delivered job only if the plan is to show a paid one. On the morning of Nov 16: `pnpm seed:wake`, then `pnpm test:judge:live`, then read every page once on a phone.
5. **Keys and money.** Nothing that reads `.env` prints to a log. The admin wallet signs top-ups and withdrawals; nobody else does. Every feature that spends from a pet keeps the daily cap in the contract, never in the app.
6. **Honesty in the story.** Every number in the README, the video and the X post is re-checked against the chain on the day it is recorded or posted.
7. **Judge path before every push to main** during the window: `pnpm test:judge` locally, `test:judge:live` after each deploy that touches the contracts or the chat.

## Phase 1 — Build (1–14 November)

Each day ends with something runnable. P0 features only until day 10.

| Day | Date | Goal | Done when |
| --- | --- | --- | --- |
| 1 | ~~Sat 1 Nov~~ done 21 Oct | Repo, monorepo layout, `pets` contract skeleton with NEP-171 | done: 20 unit tests, wasm builds |
| 2 | ~~Sun 2 Nov~~ done 21 Oct | Pet state, traits, `feed`, `charge_inference`, spending policy, sleep | done: cap, wrong caller, sleep at zero, Intents hook, retire, leaderboards all tested |
| 3 | ~~Mon 3 Nov~~ done 21 Oct | Brain service: chat endpoint, NEAR AI Cloud call, attestation, charge | done on mainnet: /api/chat replies from a Private TEE model, fetches the enclave signature, and charges the pet with the restricted brain key |
| 4 | ~~Tue 4 Nov~~ done 21 Oct | Web app: sign-in, mint (sponsored), pet home with chat and food bar | done on mainnet: guest adoption creates `<nick>.players.kibble.near` with two restricted keys and mints a sponsored pet; pet home chats for real |
| 5 | Wed 5 Nov (diary done 21 Oct) | Memory and mood, personalities, avatar SVGs, sleep/wake UI | done: the diary. Duels, jobs and Intents feeds write entries at the source; wallet feeds, payouts, level-ups and sales are noticed by diffing on-chain counters at chat time; the last 8 entries go into the prompt and show on the pet page. Still due: name memory / summaries, sleep-wake UI |
| 6 | ~~Thu 6 Nov~~ done 21 Oct | Feeding: wallet feed + Intents 1-Click flow + public pet page | done: wallet tab (HOT Connect) and any-chain tab (1-Click quote, deposit address, QR, status polling); pets contract registered with wrap.near. Real cross-chain settlement proven 21 Oct: 2 USDC on Polygon from MetaMask → 0.3703 wNEAR → Pickle credited 0.3629 NEAR (2% feed fee) and unwrapped, ~90 s end to end (NEAR tx Knpqr4WS…) |
| 7 | ~~Fri 7 Nov~~ done 21 Oct | `arena` contract: duels escrow + brain duel runner | done on mainnet: duels #1 and #2 settled (both draws); joint-promise bug fixed and contract redeployed |
| 8 | ~~Sat 8 Nov~~ done 21 Oct | Duel UI, referee pet, leaderboard views | done: Pickle challenged Judge (pet #3, house pet owned by players.kibble.near, auto-accepts) from the browser with its restricted key; leaderboard reads live |
| 9 | ~~Sun 9 Nov~~ done 21 Oct | Jobs: contract escrow, three job types, brain job runner, UI | done on mainnet: job #1 posted by kibble.near → Pickle applied from the browser → assigned → delivered from a TEE → accepted 5★; Pickle earned 0.0475 NEAR |
| 10 | ~~Mon 10 Nov~~ done 21 Oct (NEAR only) | Marketplace: list, buy (NEAR + Intents), gift; memory transfers | done: Pudding (#4) listed by kibble.near via `nft_approve`, bought by players.kibble.near for 0.2 NEAR; arena holds 3% fee. Intents buy and gift still open |
| 11 | ~~Tue 11 Nov~~ done 21 Oct | Progression (P1): level tiers, daily caps by level, evolution stub | done: XP in the contract, level curve, XP bar, tier and cap on the pet page, level-up burst, auras at 5 and 10 |
| 12 | ~~Wed 12 Nov~~ draft done 21 Oct | Polish, judge path, demo tools, seed demo pets ("Judge") | done: docs/JUDGE-PATH.md, owner demo tools (XP, days, starve, fold), Judge and Pudding as house pets; a Playwright run of the path is still open |
| 13 | ~~Thu 13 Nov~~ README done 21 Oct | README with "do X, see Y", architecture diagram, demo video recorded | done: README.md and docs/VIDEO-SCRIPT.md; the recording is Isaac's |
| 14 | Fri 14 Nov | Buffer. Make repo public, post demo on X, submit form (Isaac confirms payload) | 201 from the submission API, before 23:59 UTC |

Hard stops:
- Day 10 evening: feature freeze. Only bugs, polish, README, video after this.
- Day 13: video done. Do not record on day 14.
- Submit on day 14 morning, not evening. The form cannot be edited.

## Demo video (≤ 90 seconds, screen recording with voice)

1. "This is Biscuit. Biscuit owns $1.20." Chat; food bar ticks down. Click the private badge.
2. Feed Biscuit from Base through NEAR Intents; balance rises.
3. Biscuit duels Judge for $0.05. Both answers, verdict, pot moves.
4. Biscuit takes a job and earns $0.10.
5. Let Biscuit starve (fast-forward), it sleeps. Feed it. It wakes and remembers you.
6. "Built for NEAR HACKATHON. NFTs that own money, spend within rules they can't break, and pay for their own private AI." Repo link.

## Submission checklist (day 14)

- [ ] Repo public, README passes a cold read, `.env.example` present, no secrets in history.
- [ ] Demo post on X says "built for NEAR HACKATHON", has the video, links the repo.
- [ ] Re-read the live `https://nearhackathon.com/HACKATHON.md` for rule changes.
- [ ] Payload fields: name, lead, email, size `1`, tracks `["nfts","games","agents","privacy","security"]`, mainnet payout account, repo URL, X post URL, description, consent.
- [ ] Isaac confirms the exact payload; Claude sends once; keep the `requestId`.
