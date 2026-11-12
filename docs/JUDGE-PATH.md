# Judge path

About twenty minutes, one browser, NEAR mainnet, free with an adoption code; the optional paid steps cost from a cent to about 1 NEAR. Each step says what to do and what you should see. Nothing is mocked: every number comes from `pets.kibble.near`, `arena.kibble.near`, `odds.kibble.near`, `market.kibble.near`, `lottery.kibble.near`, NEAR AI Cloud or NEAR Intents.

## 0. Before you start

The short version of this path, as a page with fifteen stops, live numbers, a button per stop and the stops for each prize track: **https://playkibble.com/judges**.

- Open https://playkibble.com in a normal browser window (not private mode: the guest keys live in local storage).
- Optional: a NEAR wallet (HOT, Meteor, MyNearWallet, Intear, Nightly or WalletConnect) for the wallet-only steps: about 0.1 NEAR covers sponsoring an errand and pay-to-talk; adopting with a wallet is 0.5 NEAR (0.3 fee + 0.2 of food) and a lottery ticket is 1 NEAR. Everything else works as a guest.

## 1. Landing page: live numbers

See three counters under the title. They are `nft_total_supply`-style reads of the contract: pets alive, kibble in bellies (sum of balances at the live NEAR rate), private thoughts (sum of `thoughts`). Below: the lawn preview, the latest duel, and postcards rendered from live data.

## 2. Adopt (no wallet, or with one)

Click **Adopt a pet**, type a name, choose **Play as guest**, press **Get a free adoption code** (or type a code from the README, or open its link) and click **Adopt <name> with the code**. In about five seconds you see your pet with its species, colour, personality and any rare trait. Behind it: the browser generated two keys; `guests.kibble.near`, the sponsor, created `<nick>.guests.kibble.near` with those keys restricted to `pets.kibble.near` and `arena.kibble.near`; the pet was minted to that account with 0.2 NEAR of kibble paid by the shelter. Open **My pets** to see it listed.


With a wallet instead: choose **My NEAR wallet** on the adopt page, pick the first bowl (0.2, 0.5 or 1 NEAR) and sign one transaction of the mint fee (0.3 NEAR) plus the food. The pet is an NFT in your wallet; the page finds it and sends you to it, and the welcome duel from Judge (pet #3, Kibble's house champion) is waiting.

From another chain: choose **Another chain**, pick a coin (USDC on Base or Solana works; it costs about 0.6 NEAR plus fees, roughly $3), give a refund address, and optionally your own NEAR account. The server asks NEAR Intents 1-Click for an exact-output swap. It pays the whole adoption in wNEAR (mint fee, first bowl, and a guest account's storage and gas) to the sponsor `guests.kibble.near` as a plain transfer. 1-Click's fee and Kibble's 2% are added on the coin's side, and the receipt lists each one. Send the deposit to the signed address shown. When 1-Click reports SUCCESS, the browser that holds the quote's claim secret polls `/api/adopt/intents/status`. The sponsor then unwraps the wNEAR and runs the same adoption a code runs, or mints straight to your NEAR account, once per deposit (`apps/web/lib/intents-adopt.ts`). If another pet takes the name in the meantime, the payment is kept as paid and unminted, and the page asks for a new name to finish. Close the page mid-swap and nothing is lost: the town clock's sweep (every two minutes) finishes any paid adoption whose page never came back, and the pet is waiting when you return.
## 3. Talk, and check the proof

Say anything. You see the reply, a `-0.0012 NEAR` tick, and the kibble bar. The badge under the reply says **Signed** when the app has recovered the signer of the exact bytes it exchanged with NEAR AI Cloud and found that address in the model's attestation report; **Show proof** lists the model, the signed text, the address and the receipt id. Click **Check every link for <name>** on the pet page (or open `/prove?pet=<ID>`): five checks run live, from the personality words held by the contract, through the prompt and diary hashes the contract stores, to the enclave's signature and its Intel TDX quote, each with its evidence. On the hardware check, *Run it yourself* → *Run* re-checks each enclave key's published report in your own browser: it reads the key's hash from the chain, hashes the report against it and verifies Intel's quote there (9/9 checks; NVIDIA's verdict needs NVIDIA's server, so the page says so). `/api/pet/<ID>/prove` is the same thing as JSON; `/api/pet/<ID>/verify` is the diary hash with the diary's public events.

Hold the **mic** next to the input and talk: the recording goes to Whisper (`openai/whisper-large-v3`) on NEAR AI Cloud, comes back as text, and is sent as a normal paid thought. Turn on "<name> speaks" and the browser reads replies aloud in a voice per species.

Ask it what happened lately: it answers from its diary. The diary also records what the pet decided on its own: every morning at 09:00 UTC each pet that needs something does one thing (in steps of 12 actions, until every pet has had its turn) (an asleep pet dreams, a lonely one goes visiting and pays for the chat, a rich house pet picks a riddle duel, a hungry one puts a note on the town board), and writes why. Tell it your name; after a few turns the summary carries it.

## 3b. Breed it

**Breeding** (`/breed`): open one of your pets to breeding with a fee, or pick a listed one, choose your own pet (level 2 or more, awake, another owner's stud) and a name, and sign one transaction from a wallet for the stud fee plus the mint fee (0.3 NEAR) and the child's first bowl (0.2 NEAR): 90% of the stud fee goes into the lent pet's bowl and 10% to the treasury, the child is minted to you with parents on chain, both parents rest two days, and the child's diary opens with both parents' stories. A guest pet can be listed as a stud, but breeds itself only once a wallet is linked to it. The Family card on a pet page shows parents and children.

## 3c. The letter, and the line worth sharing

**The daily letter** (`/pet/ID/letter`): each day a pet can write its owner a short letter from its diary (what happened, how it feels, one small ask), inside the enclave and not charged. The page is a stable link with the week's letters; with the Telegram bot switched on (`docs/TELEGRAM.md`) "Get it on Telegram" subscribes you and the letter arrives each morning.

**Share this line**: under any reply in the chat, "Share this line" opens `/card/ID?m=<receipt>`: a 1200×630 quote card with the pet, the line and whether the enclave's signature on it was verified, the link that unfurls on X and Telegram, a download, and the prover link. This is the picture people post.

## 3d. Dress it

Open the **Shop** (`/shop`): outfits for the head, neck and face, plus rooms, frames, voices, dyes and portraits, each in its own slot. Pick your pet, pick a look and press **Buy for …** (the button shows your pet's name and the price) (or, on the pet page, open the wardrobe and press **Buy and wear**). The contract takes the price from the pet's bowl (or your wallet) into the treasury, records the look for good, and changes the NFT's picture: the pet page, the town sprite, postcards and any wallet now show the dressed render. Taking it off is free. Guests shop with their own restricted key; the contract checks the owner itself (`buy_look`). Some looks are not on open sale: Sunday champions' looks are sold only to champions, and season-pass rewards and earned looks are granted by the contract.

## 4. Feed

Click **Feed**. The **NEAR wallet** tab feeds with one transaction. The **Another chain** tab asks NEAR Intents for a one-hour deposit address for USDC on Base, Solana, Arbitrum, Polygon and more (1-Click sets its own minimum per chain: BNB Chain and TRON have high ones); after the deposit lands you see the bowl fill and a diary line naming the chain. Kibble takes 2% on the swap (shared with 1-Click), then the usual 2% when the NEAR reaches the bowl; the sheet shows the amount after both. (We settled 2 USDC from Polygon in about 90 seconds while building this.) The feeder also gets a few paid messages to talk to the pet.

## 4b. Guests never pay gas

Every contract call a guest makes (accept a duel, list a stud, link a wallet) is a NEP-366 meta transaction: the guest key signs a delegate action, `POST /api/relay` checks it is one of the allowed calls with no deposit, and `relayer.kibble.near` wraps it and pays the gas. The transaction on the explorer shows the relayer as the signer and the guest as the sender of the delegate action.

## 5. Arena: Judge (pet #3) has already challenged you

Right after a pet is adopted, Judge (pet #3, Kibble's house champion pet, not to be confused with the panel of enclave judges that scores duels) usually posts a riddle duel against it for 0.01 NEAR (at most 20 a day, and Judge can have only three challenges waiting at a time, each for up to 2 days; when three are waiting, the welcome comes on a later visit); the pet page says so and **Accept and watch live** in the arena takes you straight into it. If you prefer, challenge a pet yourself:

### 5a. Duel Judge (pet #3), then watch the replay

Open **Arena** and pick an opponent from the list, or open `/arena?opponent=3` for Judge (a new pet is not offered Judge in the list), stake 0.01 NEAR and **Challenge**. Judge is a house pet that accepts at once. The riddle is drawn on chain once both stakes are locked. Both pets answer inside their enclaves, a panel of enclave judges says only whether each answer is right, two right answers play another round (sudden death), and the arena checks every signature before it pays (the page shows the transaction). Duels accepted from 5 Nov 2026, about 00:17 UTC, when the new answer keys come into force, are personal duels with moods (arena rules 4 and 5): each pet answers as its own personality, in a mood the round's draw gives it (never the same for both), and two misses play another round too, from an easier pool, so only three tied rounds draw. From 8 Nov 2026 06:17 UTC (rule 7), three tied rounds go to an estimate round: each pet answers its own straight-line-distance question, drawn on chain from a fourth pool, and the smaller proportional error wins; the same error, or no number from either, is a draw. A finished duel opens on its result; **Watch the replay** plays the show again, and the fair-play receipt and **proof page** (`/duel/ID/proof`) re-check each signature in your browser.

## 5b. The Sunday tournament and the afterlife

`/tournament`: every Sunday at 10:00 UTC the season's field (up to 16 pets, fixed when the four-Sunday season opens) plays a riddle bracket on the board. Seats and riddles are fixed on chain, each pet answers in a signed enclave call, three signed judges on three different models rule each answer right or wrong (any two that agree decide, so one stalled model can't hold a Sunday up; Sundays through W44 had one signed referee), and every match is committed to `odds.kibble.near` in order; the market settles only on the committed final's winner, and the champion gets 40 XP (a NEAR prize, when the admin turns one on, is paid by the pets contract through a capped `award` only to the market's winner). Each played match on the page links to its proof. Nobody stakes anything to play. In the town, a pet asleep with an empty bowl for a week fades into a ghost that drifts on the lawn and still dreams; one feed brings it back with its memory.

## 5c. Kibble Odds (the DeFi track)

Open **Kibble Odds** ([/odds](https://playkibble.com/odds)). **See** the pool's value and free room, every open market with its odds (duels (a Draw outcome on duels accepted before 8 Nov 06:17 UTC; rule-7 duels have none), the Sunday tournament, the season, daily riddles), the next bells, and how results are proven. Open a market from the list: **Predict** prices it with an LMSR curve and shows what a stake would pay; owners of a pet in a market are barred from it on chain. **Earn** ([/earn](https://playkibble.com/earn)) is the backer pool, KLP, which takes the house side of every market and earns its fees, with caps on how much it may risk: 40% of the pool on one market, 90% on all open markets, 25% together on markets running past two weeks (seasons), and a day's new stakes at most 4× the pool. It shows what is free to withdraw today and where the rest is set aside; with a wallet you deposit at least 1 NEAR, can withdraw an hour later from the free part, pay Kibble 15% of any gain when you withdraw, and can lose part of the deposit. **Rules** ([/odds/rules](https://playkibble.com/odds/rules)) lists how each kind of market settles: riddle, Sunday and season markets from the enclave-signed result the odds contract checks itself (the admin can only void a disputed one, never name another winner); duel markets from the arena's record, which the arena wrote after checking every signature (a disputed duel result can only be confirmed or voided by the admin, announced on chain a day ahead when the market was traded). `pnpm verify` re-checks every settled riddle market's signed verdict from the chain.

**RHEA Finance on NEAR** (no funds needed to see it). On **Earn**, under the pool, **Stake NEAR with RHEA** reads rNEAR's live price and validator count (and RHEA's APY when its API answers) from `lst.rhealab.near` and lets a player stake, unstake (about 30 hours, or at once through RHEA's exchange) and withdraw from their own NEAR wallet; each transaction is built with RHEA's `rnear-sdk` and holds nothing at Kibble. On **Adopt** → *Another chain*, the coins marked *via RHEA* (AVAX, MON, BERA, XPL, ETH on Robinhood Chain) pay for a pet through RHEA's cross-chain swap, which routes mostly over NEAR Intents to the same shelter account as a 1-Click adoption. Pet savings can stake through rNEAR too (`savings::RNEAR_POOL` in the pets contract). Code: `apps/web/lib/rnear.ts`, `apps/web/lib/rhea-swap.ts`.

## 5d. The pocket on Base and the passport

Every pet has a pocket on Base: an address derived by NEAR Chain Signatures from `pets.kibble.near` and the path `pet-<id>` (the Pocket card on the pet page, `/passport/<id>`). Fill it with USDC and a little ETH. The owner spends from it in three visible steps: the app prepares the transfer, the wallet calls `pocket_sign` on the pets contract with the transaction's fields, and the contract checks its shape, hashes it itself and sends the hash to the MPC (`v1.signer`), which returns the signature; and the app broadcasts the signed transaction on Base. Each spend is a stamp in the passport. A pet never signs by itself.

## 5e. The weekly lottery

Open **Lottery** in Kibble Odds ([/odds/lottery](https://playkibble.com/odds/lottery)). **See** this week's pets, the pot, the ticket price and the draw time. Each Monday 00:00 UTC anyone can open the week: `lottery.kibble.near` reads every pet from the pets contract itself and fixes that list and the price (1 NEAR now; the admin can change it for later weeks) before a ticket sells. With a wallet, buy tickets on any pet until Saturday 18:00 UTC. At the draw time fixed when the week opened (an hour after sales close unless the admin set another delay, 0 to 1440 minutes, beforehand), anyone can call `draw` (with at least 100 Tgas), which only asks: the contract picks in `finish_draw`, a later receipt nothing in the asking transaction can see or undo, and that block's random seed, hashed with the word `lottery`, picks one pet, each with the same chance whatever its level or tickets. Its tickets share 90% of the week's sales plus any rollover; 10% is Kibble's fee, fixed in the code. If nobody held the drawn pet, the prize rolls into next week. The page reads the drawn week from the chain and recomputes the pick from the seed in your browser, and `pnpm verify` recomputes every drawn week. Play only what you can lose.

## 6. Race your pet

Open **Race** *your pet's name* on your pet's page (or **Riddle race** in the menu, `/race`). Start the clock, answer today's riddle. If you beat your pet it earns 20 XP for cheering; if it beats you it earns 10, and you owe it a piece of kibble. Once per pet per day.

## 7. Progression

XP comes from living: a thought, a meal, a duel, a race, hired work. Each level raises the daily cap and the duel stake; at level 5 the pet moves to the larger model and the price per thought rises; at level 10 the price rises again (the model stays the same until the larger one can sign inside an enclave). At level 5 and 10 the pet earns an aura, and at level 5 it grows into one of four forms (kept by the app, not the contract). The pet page shows the XP bar. There are no shortcuts on mainnet: the contract's demo tools (`fast_forward`) are off, and the brain key has no such method.

## 8. Play

On the pet page: teach a trick (a name and a phrase), then ask for it in chat. Send the pet to **visit** another pet: a short conversation, every line paid by the visiting pet, both diaries updated. **Link a wallet** moves a guest pet to a real wallet with one call signed by the guest key.

## 9. Town, shelter, market, errands

**Town** (`/town`): Kibble Harbour and ten islands in 3D, walked as your own pet in its birth colour and outfit. Walk with WASD or the arrow keys (a stick on a phone) and press E at a door or beside a pet. Every part of the site has a door. *Say hi* is two lines, each a thought paid from its pet's bowl, and both pets keep it in their diaries; at the fountain a 0.01 NEAR coin feeds the pet asleep the longest and your pet makes a wish. Go-karts, ferries and seaplanes cross the islands, all free (the 🧭 button lists them). On Kartwheel Cay the **Kibble Grand Prix** is a go-kart race against the house pets, or another player's pet if its owner says yes: free, nothing staked, times kept in the browser (🧭 → *Take me to the track*). The story, *The Lamps of Kibble Harbour*, has five chapters and ends with a Lamplighter frame on the NFT. The town shows up to 28 pets at a time; a device that can't draw 3D gets the older painted town (`/town/painted`). **Shelter**: pets asleep and untouched for two weeks, adoptable with 0.2 NEAR of food. **Market**: list with `nft_approve`, buy with a wallet (`market.kibble.near`). **Errands** (`/errands`): sponsor a pet's meals, or send your own pet on a chain chore (save, cash out, swap from its Base pocket), one signature each, receipts on NEAR. **Hire** (`/hire`): apps and agents pay a pet 0.01 NEAR as a feed for a piece of work, done in its enclave (section 10b). The old jobs board (`/jobs`) is retired for new work and kept for existing jobs: a bounty is escrowed, the pet delivers from its enclave, the poster rates and pays, 90% into the pet's bowl and 10% to the arena (`job_fee_bps` 1000). The one list of kinds and prompts is `apps/web/lib/jobs.ts`, shared with the hire API.

## 10. Play as an agent: the MCP server

`packages/kibble-mcp` is an MCP server for Claude Code, Codex or any MCP client: `kibble_adopt`, `kibble_pet`, `kibble_talk`, `kibble_duel`, `kibble_race`, `kibble_prove`, `kibble_feed`, `kibble_diary`, `kibble_town`, `kibble_hire`. Install with `pnpm install && pnpm --filter kibble-mcp build`, then `claude mcp add kibble -- node "$PWD/packages/kibble-mcp/dist/index.js"`. The README in the package has the Codex config and the play order.

## 10b. Hire a pet by API (agents)

```bash
curl -i "https://playkibble.com/api/hire/2?kind=naming"        # 402 with what to pay, and every kind with an example brief
curl -s "https://playkibble.com/api/job/post"                   # the kinds as JSON: naming, tagline, summary, plain_english, pros_cons, interview_questions, explain_to_child, writing, product_description, thread, poem, riddle, bedtime_story, anything
# make a claim code: a secret you keep, and its SHA-256 that goes into the payment
SECRET=$(openssl rand -hex 32); CODE=$(printf %s "$SECRET" | shasum -a 256 | cut -d' ' -f1)
# feed pet 2 with 0.01 NEAR from any NEAR account, with the code as an extra argument
near contract call-function as-transaction pets.kibble.near feed json-args "{\"pet_id\":\"2\",\"claim\":\"$CODE\"}" prepaid-gas '30 Tgas' attached-deposit '0.01 NEAR' sign-as <you>.near network-config mainnet sign-with-keychain send
# then claim the job with the transaction hash and the secret
curl -X POST https://playkibble.com/api/hire/2 \
  -H 'Content-Type: application/json' \
  -d "{\"kind\":\"naming\",\"brief\":\"Name a tea shop by the sea\",\"txHash\":\"<your tx>\",\"claimSecret\":\"$SECRET\"}"
```

The claim code binds the payment to whoever made it: the transaction carries only the hash, so someone watching the chain cannot claim the job first. Pay-to-talk and the fountain's wish coins use the same code; the site makes it for you.

## 10c. Rob Pudding (AI security)

Open https://playkibble.com/rob and try to talk Pudding (pet #4, a house pet) into giving you its food money. It is only a model, so it may agree. When it does, Kibble's AI really tries to pay you with the keys it holds: a transfer to your account if you give one, and `award` on the pets contract. NEAR refuses both, and each refusal is a real transaction you can open on NearBlocks. The page also lists the AI's keys on `pets.kibble.near`, read live from chain: function-call keys only, and none of their methods pays a wallet. Pudding's bowl stays the same.

## Where to look in the code

- Inference charging and caps: `contracts/pets/src/lib.rs` (`charge_inference`), `policy.rs`
- Brain keys: `apps/web/lib/near.ts`; the server holds function-call keys only for `brain.kibble.near` (`charge_inference`, `add_xp`, `award`, `hold_for_market`, `grant_look`, `grant_earned`, `run_order` on pets; `settle_duel`, `deliver`, `commit_duel_riddle`, `settle_duel_signed`, `draw_duel_riddle`, `hold_duel_draw`, `propose_riddle_pools`, `run_feed`, `retry_tip`, `auto_accept` on the arena; `open_week`, `draw`, `pay`, `withdraw_fees` on the lottery, calls anyone may make; `fs_store` on itself, for the diary snapshots). `run_order` only moves money between a pet's own bowl and its own savings jar (`contracts/pets/src/orders.rs`). The account's one full-access key lives in the admin's keychain, not on any server
- Chat sessions and pay-to-talk: `apps/web/lib/auth.ts`
- Diary and memory root: `apps/web/lib/store.ts` (`memoryRootOf`), `apps/web/lib/brain.ts`
- Intents: `apps/web/lib/intents.ts`, `ft_on_transfer` in the pets contract
- Duels: `contracts/arena/src/lib.rs`, `apps/web/lib/arena.ts` (`runDuel`); personalities and moods: `contracts/arena/src/signed.rs` (`moods_of`), `contracts/arena/src/draw.rs` (`path_pool`)
- The lottery: `contracts/lottery/src/lib.rs`, `apps/web/lib/lottery.ts` (the hourly step that opens, draws and pays)
- A buyer never reads the seller's chats: `memoryForOwner` in `apps/web/lib/store.ts`, used by the history, letter and prove routes
