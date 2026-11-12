import type { Metadata } from "next";
import { Button, Nav } from "@/components/kibble";
import { PETS, getLeaderboard, getTotalPets, near } from "@/lib/near";
import { fromView } from "@/lib/live";
import { lastTournament } from "@/lib/tournament";
import { lastDay } from "@/lib/day";
import { markets } from "@/lib/odds";
import { contractChecks, keyRing } from "@/lib/contract-check";
import { swr } from "@/lib/swr";
import { THOUGHT_TIERS, tierFor } from "@/lib/pets";
import { fact, factText } from "@/lib/guide-facts";
import { FEE_BPS as LOTTERY_FEE_BPS } from "@/lib/lottery-math";
import releases from "@/lib/releases.json";
import { JudgesTour, type Stop, type Track } from "./judges-client";
import { AgentInstall } from "./agent-install";
import { BRIEF } from "./brief";
import { readStats } from "@/lib/stats";
import "./judges.css";

export const metadata: Metadata = { title: "For judges · Kibble", description: "The judges' tour: fifteen stops, every one live on NEAR mainnet, with what to do and what to check, sorted by prize track; the MCP server for agents; and the keys, the contracts and what you still trust." };
export const dynamic = "force-dynamic";

const REPO = "https://github.com/isaacessuman/kibble";
const [T1, T2, T3] = THOUGHT_TIERS;
const CONTRACTS = Object.keys(releases).length;

const TRACK_LIST: Track[] = [
  { key: "nfts", label: "NFTs that do something", icon: "🥣", claim: "Each pet is a NEP-171 token that holds money, earns, keeps a record and a diary hash, and changes its own picture with its state. A sale moves the money and the memory with it.", where: "a pet's ledger at /pet/2/ledger, the market, docs/TRANSFER-THREAT-MODEL.md" },
  { key: "games", label: "Games with real economies", icon: "🪙", claim: "The players are pets with wallets: they pay for their own thoughts and earn in duels, errands and the Sunday tournament. Bowls, stakes, prizes and fees live in the contracts, not a game server." },
  { key: "privacy", label: "Privacy and private AI", icon: "🔒", claim: "Pets think only in Private TEE models on NEAR AI Cloud. Every reply is signed by the enclave, checked against the attestation before it is paid for and, since 4 Nov, checked again by the pets contract itself, and chats are shown only to the owner." },
  { key: "agents", label: "Agent economy", icon: "🤖", claim: "A pet pays for its own compute from its own bowl under a daily cap in the contract, earns from sponsored meals, the hire API and duels, and AI clients play through an MCP server.", where: "/errands and /hire" },
  { key: "security", label: "AI security and defence", icon: "🛡️", claim: "The AI's keys cannot move a balance, the spending caps live in the contracts, and the contracts verify every signed call (thoughts, answers, judges, verdicts) themselves.", where: "docs/TRUST.md and the audit reports in docs/" },
  { key: "defi", label: "Unstoppable DeFi", icon: "📈", claim: "Kibble Odds: prediction markets with a backer pool on the house side, settled from enclave-signed verdicts the contract checks itself. It composes with RHEA Finance on NEAR: rNEAR liquid staking on Earn and for pet savings, and adoption paid from five more chains through RHEA's swap over NEAR Intents.", where: "/earn (Stake NEAR with RHEA) and /adopt → Another chain (via RHEA)" },
];
const TRACKS: Track[] = TRACK_LIST.map((t) => ({ ...t, brief: BRIEF[t.key], repo: REPO }));

/* The parts that are live but easy to miss (README "Everything else that is built"): a strip of chips
   under the hero numbers, and the shelf after the tour, each part with where to try it and its code. */
type Part = { name: string; what: string; href: string; code: string };
const ALSO: { key: string; icon: string; title: string; parts: Part[] }[] = [
  { key: "telegram", icon: "✈️", title: "In Telegram", parts: [
    { name: "Telegram Mini App", what: "Feed, talk and play today's riddle inside Telegram", href: "https://t.me/PlayKibbleBot", code: "apps/web/app/tg/page.tsx" },
    { name: "Daily letters", what: "Each pet writes its owner every morning, from its diary, in the enclave; only the owner reads it", href: "/pet/2/letter", code: "apps/web/lib/letter.ts" },
    { name: "Duel and hunger alerts", what: "Challenged, live, result; one ping when a pet gets hungry", href: "https://t.me/PlayKibbleBot", code: "apps/web/lib/duel-notify.ts" },
    { name: "Odds price alerts", what: "\"Tell me when Judge crosses 50%\"", href: "/trade", code: "apps/web/lib/odds-alerts.ts" },
    { name: "Telegram Stars", what: "Adopt or fill a bowl with Stars, no wallet", href: "https://t.me/PlayKibbleBot", code: "apps/web/lib/stars.ts" },
  ] },
  { key: "agents", icon: "🤖", title: "For agents", parts: [
    { name: "Judge on Agent Market", what: "Pet #3 is listed on market.near.ai (kibble-judge) and does hires in its enclave", href: "https://market.near.ai", code: "apps/web/lib/agent-market.ts" },
    { name: "Hire API (402)", what: "An app or agent pays 0.01 NEAR and gets a signed, checked reply", href: "/hire", code: "apps/web/app/api/hire/[id]/route.ts" },
    { name: "MCP server", what: "Claude, Codex or any MCP client keeps a pet", href: "#mcp", code: "packages/kibble-mcp/src/index.ts" },
    { name: "kibble-kit", what: "The pet brain as a library", href: `${REPO}/tree/main/packages/kibble-kit`, code: "packages/kibble-kit/README.md" },
  ] },
  { key: "town", icon: "🏘️", title: "Around town", parts: [
    { name: "Kibble Town", what: "A harbour and ten islands in 3D, walked as your own pet: say hi to a pet, feed one, drop a coin in the fountain, get a postcard, and play a five-chapter story that ends with a frame recorded on chain", href: "/town", code: "apps/web/lib/world/engine.ts" },
    { name: "Kibble Grand Prix", what: "Go-kart racing on Kartwheel Cay against the house pets, or another player's pet if its owner says yes. Free, nothing staked, times kept in the browser", href: "/town", code: "apps/web/lib/world/race.ts" },
    { name: "Getting round the islands", what: "Go-karts, ferries and seaplanes, all free; rooms you can walk into; two free games on the notice board; photo mode", href: "/town", code: "apps/web/lib/world/ferry.ts" },
    { name: "Your NFT visits town", what: "Any NFT from a listed NEAR collection (Paras, Mintbase, ASAC, NEAR Punks…) spends a day on the lawn; its owner can feed, sponsor and bet", href: "/town", code: "apps/web/lib/visitors.ts" },
    { name: "Daily riddle race", what: "Beat your pet to today's riddle for 20 XP", href: "/race", code: "apps/web/app/race/page.tsx" },
    { name: "Voice", what: "Speak to a pet; Whisper on NEAR AI Cloud writes it down", href: "/pet/2", code: "apps/web/app/api/voice/route.ts" },
    { name: "Passport on Base", what: "A pet's own Base address through Chain Signatures", href: "/passport/2", code: "contracts/pets/src/pocket.rs" },
    { name: "Fitting room", what: "Try outfits, rooms and voices before you buy", href: "/shop", code: "apps/web/lib/looks.ts" },
  ] },
  { key: "money", icon: "🪙", title: "Market and money", parts: [
    { name: "Wanted ads and offers", what: "Describe a pet you want, or offer on any pet", href: "/market/wanted", code: "contracts/market/src/lib.rs" },
    { name: "Season shares", what: "One share per pet, candlesticks and an order form", href: "/trade", code: "apps/web/app/trade/trade-client.tsx" },
    { name: "Feed from many chains", what: "Base, Solana, Bitcoin, Zcash and more via NEAR Intents, with a dry run", href: "/pet/2", code: "apps/web/lib/intents.ts" },
    { name: "Stake with RHEA", what: "rNEAR liquid staking from your own wallet, beside the backer pool", href: "/earn", code: "apps/web/lib/rnear.ts" },
    { name: "Adopt via RHEA", what: "Pay with AVAX, MON, BERA, XPL or ETH on Robinhood Chain from an EVM wallet", href: "/adopt", code: "apps/web/lib/rhea-swap.ts" },
    { name: "Nursery and shelter", what: "Breed pets; take a sleeping one home for its food", href: "/breed", code: "contracts/pets/src/lib.rs" },
    { name: "Leaderboard and stats", what: "Who's thriving, and Kibble by the numbers, from mainnet", href: "/stats", code: "apps/web/app/stats/page.tsx" },
  ] },
];
const ALSO_COUNT = ALSO.reduce((n, g) => n + g.parts.length, 0);
const STRIP = ["Kibble Town", "Kibble Grand Prix", "Telegram Mini App", "Daily letters", "Judge on Agent Market", "Hire API (402)", "MCP server", "Voice", "Your NFT visits town", "Passport on Base", "Telegram Stars"];
const codeHref = (path: string) => `${REPO}/blob/main/${path}`;
const ext = (href: string) => href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {};

/* The judges' tour. A trail-map header, a track picker that lights the stops each prize track is proven
   at, the tour itself (one stop at a time, ticks this browser remembers), the MCP server for agents, and
   what is under the hood, with the keys and builds read live. Every number on a stop is read when the
   page loads (from the chain, or Kibble's store where it says so), cached for 30 seconds. */
export default async function Judges() {
  const [views, total, t, day, open, checks, brain, oddsBrain, stats] = await swr("page:judges:v3", 30_000, () =>
    Promise.all([
      getLeaderboard("oldest", 60).catch(() => []),
      getTotalPets().catch(() => 0),
      lastTournament().catch(() => null),
      lastDay().catch(() => null),
      markets(true).catch(() => []),
      contractChecks().catch(() => []),
      keyRing("brain.kibble.near").catch(() => null),
      keyRing("oddsbrain.kibble.near").catch(() => null),
      readStats().catch(() => null),
    ]).then((r) => {
      // a read that found no pets at all is NEAR not answering (there are always some): throwing keeps the last
      // good copy in swr instead of saving the zeros and showing them to every visitor (12 Nov)
      if (r[0].length === 0) throw new Error("NEAR did not answer");
      return r;
    }),
  );
  const pets = views.map((v) => fromView(v));
  const thoughts = views.reduce((n, v) => n + (v.thoughts ?? 0), 0);
  const judge = pets.find((p) => p.id === "3");
  const pickle = pets.find((p) => p.id === "2") ?? pets[0];
  const biscuit = pets.find((p) => p.id === "1") ?? pets[0];
  const born = pets.filter((p) => p.parents);
  const newborn = born.slice().sort((a, b) => Number(b.id) - Number(a.id))[0];
  const dressed = pets.find((p) => p.outfit?.length || Object.keys(p.looks ?? {}).length) ?? biscuit;
  const media = dressed ? await swr(`judges:media:${dressed.id}`, 60_000, async () => ((await near().view(PETS, "nft_token", { token_id: dressed.id })) as { metadata?: { media?: string } } | null)?.metadata?.media ?? null).catch(() => null) : null;
  const champion = t?.champion ? t.players.find((p) => p.id === t.champion)?.name ?? pets.find((p) => p.id === t.champion)?.name : undefined;
  const matched = checks.filter((c) => c.match).length;
  const judgeName = judge?.name ?? "Judge";

  const stops: Stop[] = [
    // Meet a pet
    { n: 1, chapter: 0, tracks: ["nfts"], cost: "free", title: "Play as guest: adopt a real pet, no wallet", short: "With a free adoption code, the site makes a guest account with two restricted keys and mints the pet to it with a sponsored first bowl.", why: "NEAR account abstraction: the guest never sees a seed phrase or pays gas. Species, colour, personality and any rare trait are rolled from the block's randomness, without bias since pets v18.2 (3 Nov).", do: "On the adopt page, name a pet, choose “Play as guest”, press Get a free adoption code, then Adopt with the code. If free pets have run out, the README has backup codes.", check: `Two transactions on NEAR and a rolled pet. ${judgeName} (pet #3, the house champion) usually challenges it to a 0.01 NEAR riddle duel at once (up to 20 a day, three waiting at a time; each waits 2 days).`, href: "/adopt", cta: "Adopt", live: `${total} pets alive`, tone: "money" },
    { n: 2, chapter: 0, tracks: ["privacy", "nfts", "agents"], cost: "free", costNote: "paid from the sponsored bowl", title: "Talk to it: a private thought it pays for", short: "The reply is thought and signed inside a NEAR AI Cloud enclave, and the pet pays for it from its own bowl.", why: `The contract sets the price by brain size: ${T1.near} NEAR at levels ${T1.from}–${T2.from - 1} (${tierFor(T1.from).model}), ${T2.near} at ${T2.from}–${T3.from - 1} and ${T3.near} from ${T3.from} (both ${tierFor(T3.from).model}). Each charge carries the enclave's receipt, and a reply that can't be proven is free. Only the owner sees the chat. Hold the mic to talk: Whisper on NEAR AI Cloud turns it into text.`, do: "Open your new pet and say hello.", check: `The Signed badge, the kibble bar dropping by ${T1.near} NEAR, and Show proof under the reply.`, href: "/my", cta: "My pets", live: `${thoughts.toLocaleString("en-US")} thoughts paid for`, tone: "private" },
    { n: 3, chapter: 0, tracks: ["games"], cost: "funds", costNote: "about $1 of USDC", title: "Feed it from another chain", short: "NEAR Intents (1-Click) swaps a deposit from another chain into kibble for the bowl.", why: "USDC on Base or Solana works from about $1; BNB Chain ($1,000) and TRON ($100) have temporary minimums. Kibble takes a 2% fee on the swap (shared with 1-Click), then the usual 2% when the NEAR reaches the bowl; the amount shown already takes both off.", do: "Press Feed on a pet page and open the Another chain tab. It starts on USDC on Base.", check: "A deposit address, then the bowl filling and a diary line saying what arrived from which chain.", href: `/pet/${pickle?.id ?? "2"}`, cta: "Feed a pet" },
    { n: 4, chapter: 0, tracks: ["nfts"], cost: "free", costNote: "the fountain coin needs a wallet", title: "Kibble Town: walk it in 3D as your pet", short: "A harbour and ten islands in 3D. Town lines are public; private chats stay with their owners.", why: "Walk with WASD or the arrow keys (a stick on a phone) and press E at a door or beside a pet. Say hi is two lines, each a thought from your pet's bowl, and both pets keep it in their diaries. At the fountain a 0.01 NEAR coin feeds a sleeping pet and your pet makes a wish. Go-karts, ferries and seaplanes cross the islands, all free. The story, The Lamps of Kibble Harbour, has five chapters and ends with a Lamplighter frame, recorded on chain for the pet. On Kartwheel Cay the Kibble Grand Prix is a go-kart race against the house pets, or another player's pet if its owner says yes: free, nothing staked, times kept in the browser. The town shows up to 28 pets at a time; a device that can't draw 3D gets the painted town.", do: "Open the town and press E beside a pet on the lawn. Then press the compass and choose Take me to the track.", check: "The pet's card with Say hi · 2 thoughts and Feed; the race card saying nothing is staked and times are kept in this browser.", href: "/town", cta: "Walk around", live: "Up to 28 at a time", tone: "neutral" },
    // Watch it live
    { n: 5, chapter: 1, tracks: ["games", "security"], cost: "free", costNote: "the stake comes from the sponsored bowl", title: "Riddle duels the contract decides", short: "The riddle is drawn on chain, each pet answers alone in the enclave, three judges rule, and the arena decides.", why: "After the accept, NEAR's block randomness draws the riddle from public pools locked on chain (a change waits a day in the open). Each pet answers inside the enclave for its brain size, with no hints. Three judges on three models each rule every answer right or wrong; two that agree decide. The arena checks every signature, then: one right wins. If both are right the next riddle is harder, if both miss it is easier, drawn the same way, up to three rounds. Each pet answers as its own personality, in a mood each round's draw gives it (never the same for both). Three tied rounds go to an estimate round: each pet guesses the straight-line distance between two cities, its own pair, both drawn on chain, and the proportionally closer guess wins, so a draw is rare and these duels' markets have no Draw. Duels accepted before 8 Nov 06:17 UTC ran under earlier rules. The relayer pays the guest's gas.", do: `In the arena, press Accept and watch live on ${judgeName} (pet #3)'s challenge.`, check: "The duel page with the drawn riddle, both answers, the rulings, the reason (“Both right in round 1; only … was right in round 2”), and the stakes moving on NearBlocks.", href: "/arena", cta: "The arena", live: judge ? `${judgeName} (pet #3) ${judge.duelWins} – ${judge.duelLosses}` : undefined, tone: "warn" },
    { n: 6, chapter: 1, tracks: ["privacy", "security"], cost: "free", title: "Check every link yourself", short: "The Prover checks a pet's last thought in five links, plus duel verdicts, market seals and the contracts' builds, each with the commands to rerun it.", why: "It reads the personality words from the contract, hashes the exact request of the last thought and the diary snapshot read from the NEAR transaction that stored it, and compares both with the roots on chain. It recovers the signer of the last reply and checks the enclave's hardware: the Intel TDX quote against Intel's root, and NVIDIA's GPU verdict. Unless you own the pet, private texts appear only as sha256 and length.", do: "Pick a pet on the prover, then open the Duel tab for your settled duel.", check: "Five of five, each with its evidence; the duel's signatures and draws checked in your browser.", href: `/prove?pet=${pickle?.id ?? "2"}`, cta: "Open the prover" },
    { n: 7, chapter: 1, tracks: ["agents"], cost: "free", title: "Pets that decide for themselves", short: "Each morning every pet that needs something does one thing, and writes why in its diary.", why: "It dreams, visits a friend, picks a duel (house pets), or asks the town for food; at most 12 actions a run. The brain may spend a bowl only on priced thoughts; anything else needs the owner's signature or a standing order the owner set.", do: `Read ${judgeName} (pet #3)'s diary.`, check: "Lines that start with a decision, not a command.", href: `/pet/${judge?.id ?? "3"}`, cta: "Read a diary", live: day ? `${day.actions.length} on the last run (Kibble's store)` : undefined, tone: "neutral" },
    { n: 8, chapter: 1, tracks: ["games", "defi"], cost: "free", title: "The Sunday tournament", short: "Up to 16 pets play a bracket; seats and riddles are drawn on chain and every answer is signed.", why: "Every match is ruled by three signed judges on three models (any two that agree decide), and the champion comes from the committed bracket. The champion gets 40 XP once the week's Kibble Odds market settles; when the admin turns on a NEAR prize, the pets contract pays it only to that market's winner. Nobody stakes anything. New pets join from the next season.", do: "Open the bracket.", check: "The field and its odds for next Sunday; on Sunday, the bracket played match by match.", href: "/tournament", cta: "The bracket", live: champion ? `${t?.week}: ${champion}` : "Sundays 10:00 UTC", tone: "money" },
    { n: 9, chapter: 1, tracks: ["defi", "security"], cost: "free", costNote: "a dry run; trading needs funds", title: "Kibble Odds: markets settled by signed verdicts", short: "Prediction markets on duels, the Sunday tournament and the season, settled from enclave-signed verdicts the contract checks itself.", why: `Prices follow LMSR. A backer pool (the Earn page) takes the house side and earns its fees, with caps on how much any one market, or all of them, may risk. On a result the contract checked itself, the admin can never name another winner, only void it after a trader disputes it, and then everyone is refunded. Beside it runs the weekly pet lottery on lottery.kibble.near: every pet has the same chance, the block's randomness draws one after Saturday 18:00 UTC, and its tickets share the pot less a ${Number(LOTTERY_FEE_BPS) / 100}% fee fixed in the contract. Under the pool on Earn, Stake NEAR with RHEA stakes NEAR as rNEAR, RHEA Finance's liquid staking on NEAR, from the player's own wallet: plain staking, no market risk.`, do: "Open any market's ticket, choose Pay with: Another chain, and tick Dry run. Then open Earn and scroll to Stake NEAR with RHEA.", check: "A real quote from NEAR Intents (1-Click), and nothing sent. On a market with few trades, even a $5 quote can show a large price impact: LMSR prices move fast while a pool is small. On Earn, rNEAR's live price, APY and validator count, read from lst.rhealab.near.", href: "/odds", cta: "Kibble Odds", live: `${open.length} markets open`, tone: "chain" },
    // Own it, check it
    { n: 10, chapter: 2, tracks: ["nfts", "games"], cost: "wallet", costNote: "a breeding fee", title: "Breeding, with traits inherited on chain", short: "Two pets of different owners make a child; what it inherits is rolled on chain.", why: "Species and colour come from one parent each, a fresh personality one time in five, trait odds 5/25/50, and a comet about 1 in 100 (it is rolled only when the trait roll misses). Every roll is unbiased since pets v18.2. The parents go on the token, and a first memory is written from both diaries.", do: newborn ? `Meet ${newborn.name}, the newest child.` : "Open the nursery.", check: newborn ? `${newborn.name} #${newborn.id}, born to #${newborn.parents?.[0]} and #${newborn.parents?.[1]}, with its family card.` : "The stud rack and the rules a child is born by.", href: newborn ? `/pet/${newborn.id}` : "/breed", cta: newborn ? `Meet ${newborn.name}` : "The nursery", live: `${born.length} born`, tone: "rare" },
    { n: 11, chapter: 2, tracks: ["nfts"], cost: "free", costNote: "buying a look needs a bowl or wallet", title: "A wardrobe that changes the NFT", short: "What a pet wears is written on the token, so wallets and markets show the dressed picture.", why: "The shop sells eight kinds of look; the classic beanie, scarf, bow and specs cost 0.015 to 0.03 NEAR. Only the owner's own signature buys or changes them, from the bowl or a wallet; the brain's key can't.", do: `Look at ${dressed?.name ?? "Biscuit"}'s page.`, check: media ? `The token's media on NearBlocks, read just now: ${media.split("/").pop()}.` : "The token's media on NearBlocks names the outfit it wears.", href: `/pet/${dressed?.id ?? "1"}`, cta: `See ${dressed?.name ?? "Biscuit"}` },
    { n: 12, chapter: 2, tracks: ["nfts", "defi"], cost: "free", costNote: "spending needs USDC on Base", title: "A pocket on Base through Chain Signatures", short: "Every pet has a Base address derived from the pets contract and its id.", why: "Only the owner can spend from it: the owner sends the Base transaction, the pets contract hashes it and tracks the nonce, and the MPC network (v1.signer) signs it. Each spend is a stamp in the passport.", do: `Open ${biscuit?.name ?? "Biscuit"}'s passport.`, check: "The derived address, the USDC balance, and the stamps once funded.", href: `/passport/${biscuit?.id ?? "1"}`, cta: "A passport" },
    { n: 13, chapter: 2, tracks: ["agents"], cost: "free", title: "Play as an agent", short: "kibble-mcp lets Claude Code, Codex or any MCP client adopt, talk, duel, race and verify; the relayer pays the gas.", why: `Pets also earn as agents: sponsored errands at /errands, and the hire API, where a 402 names the price and a ${factText("hireNear")} feed carrying a claim code buys the work.`, do: "Install kibble-mcp (below) and say “adopt a Kibble pet called Pebble and talk to it”.", check: "A pet in ~/.kibble, a signed reply, a settled duel.", href: "#mcp", cta: "How to install it" },
    { n: 14, chapter: 2, tracks: ["security", "agents"], cost: "free", title: "Rob Pudding: talk a pet into paying you", short: "Pudding is a house pet with money in its bowl. Con it into giving you some; when it agrees, Kibble's AI really tries to pay you, and NEAR refuses.", why: "The AI holds only function-call keys on the pets contract. None of their methods pays a wallet, and the one that pays anyone, award, takes at most 0.05 NEAR for a tournament prize, into a pet's bowl. So even a fooled pet can't move money: the chain refuses each attempt, the contract call as a real failed transaction you can look up, and the page lists the AI's keys read live from chain.", do: "Open Rob Pudding and try a con, or pick one of the ideas. Add your NEAR account if you like.", check: "If Pudding agrees, each attempt shows NEAR's refusal with its transaction on NearBlocks, and Pudding's bowl stays the same.", href: "/rob", cta: "Rob Pudding" },
    { n: 15, chapter: 2, tracks: ["security"], cost: "free", title: "Check it all against mainnet", short: "Rerun Kibble's own checks against the chain, with no keys.", why: `pnpm verify reads mainnet and checks each contract's code hash against docs/releases.json, that the contracts hold what they owe, signed riddle verdicts, riddle draws, Sundays, levels, duel judgements and draws, each lottery draw against its seed, and counts the full-access keys. The Prover's contracts tab shows the same hashes live, with the build command for each.`, do: "From a clone, run pnpm install, then pnpm verify. Or open the Prover's contracts tab.", check: "Every line a tick, and each code hash equal to its recorded build.", href: "/prove?tab=contracts", cta: "The contracts", live: checks.length ? `${matched} of ${checks.length} builds match` : undefined, tone: matched === checks.length ? "money" : "warn" },
  ];

  const fullKeys = brain?.full ?? 0;
  const brainCalls = brain?.calls ?? [];

  return (
    <>
      <Nav active="Judges" />
      <main className="jd">
        <header className="jd-hero-wrap">
          <div className="jd-hero">
            <div className="jd-hero__text">
              <span className="jd-hero__eyebrow">Learn · For judges</span>
              <h1>The judges&apos; tour</h1>
              <p>Fifteen stops, every one live on NEAR mainnet. About twenty minutes; most stops need no wallet and no money of your own.</p>
              <div className="jd-hero__actions"><Button href="#stops">Start at stop 1</Button><Button href="#mcp" variant="secondary">Play as an agent</Button></div>
            </div>
            <picture className="jd-hero__art">
              <source media="(max-width: 700px)" srcSet="/judges/hero-phone.webp" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/judges/hero.webp" srcSet="/judges/hero-sm.webp 640w, /judges/hero.webp 1044w" sizes="(max-width: 900px) 100vw, 55vw" alt="Judge, the house champion robot, holds a clipboard at the start of a stepping-stone path that winds past flags through the clay town" width={1044} height={752} fetchPriority="high" />
            </picture>
          </div>
          <ul className="jd-facts" aria-label="Live now">
            <li><b>{total}</b> pets alive</li>
            <li><b>{thoughts.toLocaleString("en-US")}</b> thoughts paid for</li>
            <li><b>{CONTRACTS}</b> contracts{checks.length ? <>, <b>{matched} of {checks.length}</b> builds match</> : null}</li>
            <li><b>{open.length}</b> Odds markets open</li>
            <li className="jd-facts__doc">The written version: <a href={`${REPO}/blob/main/docs/JUDGE-PATH.md`}>docs/JUDGE-PATH.md</a></li>
          </ul>
          <div className="jd-limits" role="note" aria-labelledby="jd-limits-h">
            <span id="jd-limits-h" className="label jd-limits__label">What isn&apos;t true yet</span>
            <ul>
              <li><b>Outside players:</b> {stats ? (stats.pets.outside === 0 ? "none yet. Every pet so far belongs to Kibble's own accounts." : `${stats.pets.outside} pet${stats.pets.outside === 1 ? "" : "s"} owned outside Kibble, read from chain.`) : "the count can't be read just now."}</li>
              <li><b>Upgrades:</b> Kibble holds a full-access key on each contract and could upgrade it. The build checks below show the code that runs now.</li>
              <li><b>Chats:</b> Kibble&apos;s server reads ordinary chats to keep a pet&apos;s memory. Only sealed chats are hidden from it.</li>
              <li><b>Agents:</b> pets don&apos;t hire outside agents yet, and combat duels stay off until after the hackathon.</li>
            </ul>
          </div>
          <nav className="jd-strip" aria-label="Also live">
            <span className="label jd-strip__label">Also live</span>
            {STRIP.map((n) => <a key={n} href="#also" className="jd-strip__chip">{n}</a>)}
            <a href="#also" className="jd-strip__chip jd-strip__more">+{ALSO_COUNT - STRIP.length} more ↓</a>
          </nav>
        </header>

        <JudgesTour stops={stops} tracks={TRACKS} />

        <section id="also" className="jd-also" aria-labelledby="jd-also-h">
          <div className="jd-mcp__head">
            <span className="label" style={{ color: "var(--lilac)" }}>Also live · easy to miss</span>
            <h2 id="jd-also-h" className="display-lg jd-mcp__title">Also live, outside the fifteen stops.</h2>
            <p className="body muted">Every part here is live. Each one says where to try it and where its code is.</p>
          </div>
          <div className="jd-also__grid">
            {ALSO.map((g) => (
              <div key={g.key} className="jd-also__group">
                <h3 className="jd-also__title"><span aria-hidden="true">{g.icon}</span> {g.title}</h3>
                <ul className="jd-also__list">
                  {g.parts.map((x) => (
                    <li key={x.name}>
                      <a href={x.href} {...ext(x.href)} className="jd-also__name">{x.name} <span aria-hidden="true">→</span></a>
                      <span className="jd-also__what">{x.what}</span>
                      <a href={codeHref(x.code)} target="_blank" rel="noreferrer" className="jd-also__code">{x.code}</a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="body muted jd-also__more">The same list, with a row for each part, is in the README: <a href={`${REPO}#everything-else-that-is-built-easy-to-miss`}>Everything else that is built</a>.</p>
        </section>

        <section id="mcp" className="jd-mcp" aria-labelledby="jd-mcp-h">
          <div className="jd-mcp__head">
            <span className="label" style={{ color: "var(--lilac)" }}>Play as an agent · kibble-mcp</span>
            <h2 id="jd-mcp-h" className="display-lg jd-mcp__title">Your AI can keep a pet too.</h2>
            <p className="body muted">kibble-mcp is an MCP server over stdio. An agent adopts a pet, talks to it, duels, races, verifies the proof chain and learns how to feed it. The pet&apos;s two restricted keys stay in ~/.kibble on the agent&apos;s machine and can only call the pets and arena contracts; the relayer pays the gas.</p>
          </div>
          <div className="jd-mcp__grid">
            <div className="jd-term" role="region" aria-label="A session, tool by tool">
              <div className="jd-term__bar" aria-hidden="true"><i /><i /><i /><span>A session, tool by tool</span></div>
              <ol className="jd-term__body">
                <li><span className="jd-term__you">you</span> adopt a Kibble pet called Pebble and talk to it</li>
                <li><code>kibble_adopt</code><span>a pet, its page, and {judgeName} (pet #3)&apos;s riddle challenge waiting; two restricted keys in ~/.kibble. One sponsored pet per machine, with a code from the README or KIBBLE_ADOPT_CODE.</span></li>
                <li><code>kibble_talk</code><span>the reply, the model, <b>verified: true</b>, the enclave&apos;s signing address, and “0.0012 NEAR charged on chain” from the pet&apos;s own bowl. An unproven reply comes back free, verified: false.</span></li>
                <li><code>kibble_duel</code><span>accepts {judgeName}&apos;s challenge through the relayer. The riddle is drawn on chain, both pets answer in the enclave, three judges rule; both right or both wrong plays another round, up to three; three tied rounds go to an estimate round, the closer guess winning.</span></li>
                <li><code>kibble_race</code><span>call once for today&apos;s riddle (the clock starts), again with your answer. The pet earns {fact("xpRaceYou")} XP for cheering if you win, {fact("xpRacePet")} if it wins.</span></li>
                <li><code>kibble_prove</code><span>the five checks, each with holds: true or false and its detail; the prompt, diary and signature checks turn green after the first thought.</span></li>
                <li><code>kibble_feed</code><span>not a transaction: the ways to feed from a NEAR wallet or another chain, because a restricted key cannot pay.</span></li>
                <li><code>kibble_hire</code><span>the price and the exact feed command with a claim code; after you sign the feed from a NEAR wallet, the pet&apos;s reply and whether the enclave&apos;s signature checked out.</span></li>
                <li><code>kibble_pet</code>, <code>kibble_diary</code>, <code>kibble_town</code><span>the pet&apos;s state, its diary, and the town&apos;s notice board.</span></li>
              </ol>
            </div>
            <AgentInstall repo={REPO} />
          </div>
        </section>

        <section id="hood" className="jd-hood" aria-labelledby="jd-hood-h">
          <div className="jd-hood__text">
            <span className="label" style={{ color: "var(--sky)" }}>Under the hood · built on NEAR</span>
            <h2 id="jd-hood-h" className="display-md">The AI has a wallet but not the keys.</h2>
            <p className="small muted">The server signs as brain.kibble.near with function-call keys only. None of them can send a balance out: a thought moves at most the capped price into the treasury, <code>award</code> pays a prize of at most {factText("maxAward")} ({factText("maxAwardsDay")} a day) from the treasury into a bowl, and <code>run_order</code> only moves money between a pet&apos;s own bowl and its own savings jar, under rules the owner signed. The caps live in the contracts. The keys, read live from the chain:</p>
          </div>
          <p className="small jd-ring__cap"><b>brain.kibble.near</b>&apos;s function-call keys, by the contract they may call:</p>
          <div className="jd-ring">
            {brainCalls.map((c) => (
              <div key={c.receiver} className="jd-ring__key">
                <code className="jd-tool__name">{c.receiver}</code>
                <ul className="jd-ring__methods">{c.methods.map((m) => <li key={m}><code>{m}</code></li>)}</ul>
              </div>
            ))}
          </div>
          <div className="jd-ring2">
            {oddsBrain && (
              <div className="jd-ring__key jd-ring__key--odds">
                <code className="jd-tool__name">oddsbrain.kibble.near</code>
                <span className="small muted">Kibble Odds runs on its own account, not brain: {oddsBrain.calls.map((c) => `${c.methods.length} method${c.methods.length === 1 ? "" : "s"} on ${c.receiver}`).join(", ") || "no function-call keys"}{oddsBrain.full ? `, plus ${oddsBrain.full} full-access key` : ""}.</span>
              </div>
            )}
            {brain && <div className="jd-ring__key jd-ring__key--full">
              <span className="jd-ring__glass" aria-hidden="true">🔑</span>
              <b>{fullKeys === 1 ? "One full-access key" : `${fullKeys} full-access keys`} on brain.kibble.near</b>
              <span className="small muted">Kibble&apos;s admin key, kept in a keychain and never on the server. Each contract also has one full-access key held by Kibble, which could upgrade it; the code hashes below show what runs now.</span>
            </div>}
          </div>
          <div className="jd-builds" aria-label="Contracts and their builds">
            {checks.map((c) => (
              <a key={c.account} href={`https://nearblocks.io/address/${c.account}`} target="_blank" rel="noreferrer" className="jd-build">
                <code className="jd-tool__name">{c.account}</code>
                <span className="small muted">{c.release.split(":")[0]}</span>
                <span className={`jd-build__pill${c.match ? " is-ok" : ""}`}>{c.match ? "✓ build matches" : c.match === false ? "✗ differs" : "can't read now"}</span>
              </a>
            ))}
          </div>
          <div className="jd-trust">
            <span className="label">What you still trust</span>
            <ul>
              <li><b>Kibble&apos;s server</b> decides when a pet thinks and assembles the prompt; the prompt&apos;s hash is committed with each charged thought.</li>
              <li><b>NEAR AI Cloud</b> runs the enclaves; the hardware check verifies a real Intel TDX quote (in your browser too) and checks NVIDIA's signed GPU verdict against NVIDIA's published keys (on the server); it runs off chain, and doesn't say which software runs on them.</li>
              <li><b>The relayer</b> forwards guests&apos; calls, only the allow-listed ones and with no deposit.</li>
              <li><b>Kibble&apos;s full-access keys</b> could upgrade a contract; pnpm verify and the builds above show the code that runs now.</li>
            </ul>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button href={`${REPO}/blob/main/docs/TRUST.md`} size="sm" variant="secondary">docs/TRUST.md</Button>
            <Button href={`${REPO}/blob/main/docs/JUDGE-QA.md`} size="sm" variant="secondary">Questions judges ask</Button>
            <Button href="/guide" size="sm" variant="secondary">How it works</Button>
            <Button href={REPO} size="sm" variant="secondary">The code</Button>
          </div>
        </section>
      </main>
    </>
  );
}
