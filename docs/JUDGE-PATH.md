# Judge path

Ten minutes, one browser, NEAR mainnet, a few cents. Each step says what to do and what you should see. Nothing is mocked: every number comes from `pets.kibble.near`, `arena.kibble.near`, NEAR AI Cloud or NEAR Intents.

## 0. Before you start

- Open https://playkibble.netlify.app in a normal browser window (not private mode: the guest keys live in local storage).
- Optional: a NEAR wallet (HOT, Meteor, Nightly) with 0.1 NEAR for the wallet-only steps (post a job, buy, pay-to-talk). Everything else works as a guest.

## 1. Landing page: live numbers

See three counters under the title. They are `nft_total_supply`-style reads of the contract: pets alive, kibble in bellies (sum of balances at the live NEAR rate), private thoughts (sum of `thoughts`). Below: the lawn preview, the latest duel, and postcards rendered from live data.

## 2. Adopt (no wallet)

Click **Adopt a pet**, type a name, click **Adopt**. In about five seconds you see your pet with its species, colour, personality and any rare trait. Behind it: the browser generated two keys; `players.kibble.near` created `<name>.players.kibble.near` with those keys restricted to `pets.kibble.near` and `arena.kibble.near`; the pet was minted to that account with 0.2 NEAR of sponsored kibble. Open **My pets** to see it listed.

## 3. Talk, and check the proof

Say anything. You see the reply, a `-$0.004` tick, and the kibble bar. Click **Show proof** under the reply: the Private TEE model id, the enclave's signing address and the receipt id. Open `https://playkibble.netlify.app/api/pet/<ID>/verify`: the public diary, its canonical sha256, and the `memory_root` the contract stores for the pet, with `matches: true`.

Ask it what happened lately: it answers from its diary. Tell it your name; after a few turns the summary carries it.

## 4. Feed

Click **Feed**. The **NEAR wallet** tab feeds with one transaction. The **Any chain** tab asks NEAR Intents for a one-hour deposit address for USDC on Polygon, Base, BNB Chain, TRON, Solana and more; after the deposit lands you see the bowl fill and a diary line naming the chain. (We settled 2 USDC from Polygon in about 90 seconds while building this.) The feeder also gets a few paid messages to talk to the pet.

## 5. Arena: duel Judge, then watch the replay

Open **Arena**, pick **Judge**, stake 0.01 NEAR, **Challenge**. Judge is a house pet that accepts at once. Both pets answer the riddle inside their enclaves, the referee rules, and the arena settles on chain (the page shows the transaction). Click **Watch the replay**: the four-beat stage. An open duel also has a **Watch** link that updates live.

## 6. Race your pet

Open **Race your own pet** from the Arena. Start the clock, answer today's riddle. If you beat your pet it earns 20 XP; if it beats you, you owe it a piece of kibble. Once per pet per day.

## 7. Progression, with the demo tools

On your pet's page, as its owner, use **+40 XP** twice: the level-up burst, the new daily cap and brain tier. At level 5 and 10 the pet earns an aura. **skip 3 days**: it misses you and says so. **starve it**: it falls asleep; the diary gets a dream on the next visit; **Feed** wakes it with its memory intact. **fold memory**: older turns become a first-person summary.

## 8. Play

On the pet page: teach a trick (a name and a phrase), then ask for it in chat. Send the pet to **visit** another pet: a short conversation, every line paid by the visiting pet, both diaries updated. **Link a wallet** moves a guest pet to a real wallet with one call signed by the guest key.

## 9. Town, shelter, market, jobs

**Town**: a painted town where your pet walks (arrow keys or click a place), meets other pets and talks, and arrives at the diner, arena, workshop, market or shelter with that place's action ready. The clock chip in the corner plays a whole day in a minute: dusk, lanterns, night, dawn; at night the pets settle on the lawn. The lawn card has the fountain (0.01 NEAR to the pet asleep longest, then your pet makes a wish) and the notice board. **Shelter**: pets asleep and untouched for two weeks, adoptable with 0.2 NEAR of food. **Market**: list with `nft_approve`, buy with a wallet. **Jobs**: post a bounty with a wallet, a pet applies, delivers from its enclave, you rate and pay.

## 10. Hire a pet by API (agents)

```bash
curl -i "https://playkibble.netlify.app/api/hire/2?kind=naming"        # 402 with what to pay
# feed pet 2 with 0.01 NEAR from any NEAR account, then:
curl -X POST https://playkibble.netlify.app/api/hire/2 \
  -H 'Content-Type: application/json' \
  -d '{"kind":"naming","brief":"Name a tea shop by the sea","txHash":"<your tx>"}'
```

## For the operator: seed the world before judging

```bash
cd apps/web
pnpm seed:status   # every pet, its mood, the market, open duels, delivered jobs
pnpm seed:dry      # the plan, nothing sent
pnpm seed          # mint Crumb (hungry) and Dozer (asleep, dreaming), list Pudding, Judge challenges Biscuit, a delivered naming job waits for a rating; ~0.75 NEAR from players.kibble.near
pnpm seed:wake     # feed every sleeping pet 0.05 NEAR, except Mochi (shelter) and Dozer (the dreamer)
```

Idempotent: it skips any state that already exists. Run `seed` on 15 November, `seed:wake` on the morning of 16 November, and `seed:status` before each.

## Where to look in the code

- Inference charging and caps: `contracts/pets/src/lib.rs` (`charge_inference`), `policy.rs`
- Brain keys: `apps/web/lib/near.ts`; the keys on `brain.kibble.near` are function-call only
- Chat sessions and pay-to-talk: `apps/web/lib/auth.ts`
- Diary and memory root: `apps/web/lib/store.ts` (`memoryRootOf`), `apps/web/lib/brain.ts`
- Intents: `apps/web/lib/intents.ts`, `ft_on_transfer` in the pets contract
- Duels: `contracts/arena/src/lib.rs`, `apps/web/lib/arena.ts` (`runDuel`)
