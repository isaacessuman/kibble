import { HeroFilm } from "@/components/hero-film";
import type { Metadata } from "next";
import { Button, Nav } from "@/components/kibble";
import { livePets } from "@/lib/live";
import { ARENA, PETS, cached, near, refreshNearPrice } from "@/lib/near";
import { SAVINGS_RATE_ESTIMATE, THOUGHT_TIERS, VISITOR_TIERS, dailyCapNear, evolutionFor, money, personalityFor, renderFor, tierFor } from "@/lib/pets";
import { FORMS } from "@/lib/care-rules";
import { PLACES, W as MAP_W, H as MAP_H } from "@/lib/town-map";
import { num, rule } from "@/lib/odds-rules";
import { FEE_BPS as LOTTERY_FEE_BPS } from "@/lib/lottery-math";
import { PALETTES, PERSONALITY_IDS, SPECIES, TRAITS, birthOdds, fact, factText } from "@/lib/guide-facts";
import { swr } from "@/lib/swr";
import { Anatomy, Answers, DayDial, MapLegend, type Callout, type Moment, type Pin, type QA } from "./guide-client";
import "./guide.css";

export const metadata: Metadata = { title: "How Kibble works", description: "A day in a pet's life on the dial, then who your pet is, where every coin goes, the harbour and its ten islands, and straight answers, with every number read from the code." };
export const dynamic = "force-dynamic";

/* How it works, rebuilt as design B (Isaac 3 Nov): the day on a dial first, then four chapters (Your pet,
   Money, The harbour, Answers) under a sticky chip bar. Numbers come from lib/guide-facts.ts (tested against
   the Rust), lib/pets.ts, lib/odds-rules.ts and the contracts' live configs; nothing is typed here. */

const MARKET = process.env.NEXT_PUBLIC_MARKET_CONTRACT ?? "market.kibble.near";
const LOTTERY = process.env.LOTTERY_CONTRACT ?? "lottery.kibble.near";
const EX = "https://nearblocks.io/address/";
const SWATCH: Record<string, string> = { Butterscotch: "#e8a04a", Mint: "#8fd4b4", Lilac: "#b9a8ff", Coral: "#f08a7a", Sky: "#8cc4ec", Ink: "#3a3450" };
const NUMBER_WORDS: Record<number, string> = { 10: "Ten", 11: "Eleven", 12: "Twelve", 13: "Thirteen", 14: "Fourteen" };
const nearFmt = (n: number) => `${+n.toFixed(4)} NEAR`;
const pctFmt = (bps: number) => `${+(bps / 100).toFixed(2)}%`;
const yoctoNear = (y: string | undefined, fallback: number) => (y ? Number(BigInt(y) / 10n ** 18n) / 1e6 : fallback);

type PetsCfg = { mint_fee?: string; min_food?: string; feed_fee_bps?: number };
type ArenaCfg = { referee_fee_bps?: number; job_fee_bps?: number; sale_fee_bps?: number };
type MarketCfg = { config?: { premium_fee_bps?: number; min_fee_bps?: number; bowl_bps?: number; min_price?: string } };
/** The fees the admin may change, read from each contract (an hour's cache); the defaults if a read fails. */
async function liveFees() {
  const [p, a, m] = await Promise.all([
    cached("guide:pets-cfg", 3_600_000, () => near().view(PETS, "get_config", {}) as Promise<PetsCfg>).catch(() => ({} as PetsCfg)),
    cached("guide:arena-cfg", 3_600_000, () => near().view(ARENA, "get_config", {}) as Promise<ArenaCfg>).catch(() => ({} as ArenaCfg)),
    cached("guide:market-stats", 3_600_000, () => near().view(MARKET, "stats", {}) as Promise<MarketCfg>).catch(() => ({} as MarketCfg)),
  ]);
  return {
    mint: yoctoNear(p.mint_fee, 0.3), minFood: yoctoNear(p.min_food, 0.2), feedBps: p.feed_fee_bps ?? 200,
    refereeBps: a.referee_fee_bps ?? 1000, jobBps: a.job_fee_bps ?? 1000,
    premiumBps: m.config?.premium_fee_bps ?? 500, minFeeBps: m.config?.min_fee_bps ?? 100, bowlBps: m.config?.bowl_bps ?? 100, minPrice: yoctoNear(m.config?.min_price, 0.1),
    live: !!p.feed_fee_bps,
  };
}

/** Sample fight films for the combat duels still to come (Isaac, 6 Nov): made by lib/fight-film.ts from test fights. */
const COMBAT_FILMS = [
  { file: "cat-vs-pup", label: "Mochi the cat vs Biscuit the pup" },
  { file: "frog-vs-owl", label: "Pip the frog vs Hoot the owl" },
  { file: "bot-vs-blob", label: "Bolt the bot vs Gloop the blob" },
];

export default async function Guide() {
  // an empty pet list is NEAR not answering: it isn't saved over the last good copy (12 Nov)
  const [pets, nearUsd, fees] = await swr("page:guide2", 30_000, () => Promise.all([livePets("oldest").catch(() => []), refreshNearPrice().catch(() => null), liveFees()]).then((r) => { if (r[0].length === 0) throw new Error("NEAR did not answer"); return r; }));
  const usd = nearUsd ?? 0;
  const t0 = THOUGHT_TIERS[0].near;
  const bellies = pets.reduce((a, p) => a + p.balanceUsd, 0);
  const star = pets.find((p) => p.mood === "content" && p.level >= 3 && p.trait) ?? pets.find((p) => p.mood === "content" && p.level >= 3) ?? pets[0];
  const feedPct = pctFmt(fees.feedBps), refPct = pctFmt(fees.refereeBps);
  const tiers = THOUGHT_TIERS.map((t, i) => `${t.near} NEAR from level ${t.from}${THOUGHT_TIERS[i + 1] ? ` to ${THOUGHT_TIERS[i + 1].from - 1}` : ""}`).join(", ");
  // the cap, the stake and the kibble, from the contract's own constants (lib/guide-facts.ts)
  const capStep = fact("capStepMilli") / 1000, capMax = fact("capMaxMilli") / 1000;
  const half = fact("stakeCapDiv") === 2 ? "half" : `1/${fact("stakeCapDiv")}`;
  const pieceNear = `1/${fact("piecesPerNear")} NEAR`;
  const unstake = `about ${Math.round(fact("unstakeEpochs") * 7.5)} hours to 2 days`;
  const sunday = `${String(fact("sundayHourUtc")).padStart(2, "0")}:00 UTC`;
  const rounds = fact("duelRounds");

  /* ---------- the day ---------- */
  const moments: Moment[] = [
    { key: "adopt", time: "Morning", label: "Adopt", icon: "🥚", tone: "kibble", title: "You adopt", img: "/guide/day/adopt.webp", href: "/adopt", cta: "Adopt a pet",
      text: `Type a name and mint it from a NEAR wallet (${nearFmt(fees.mint)} plus at least ${nearFmt(fees.minFood)} for its first bowl), pay with Telegram Stars, pay from another chain through NEAR Intents, or use an adoption code for a sponsored pet. Species, colour, personality and any rare trait are rolled from the block that mints it.`,
      chips: [`${nearFmt(fees.mint)} mint`, `${nearFmt(fees.minFood)} first bowl`, "an NFT on NEAR"],
      machinery: [{ who: "pets.kibble.near", what: "mint: rolls the pet from the block's randomness and puts the deposit in its bowl" }, { who: "NEAR Intents", what: "swaps a deposit from another chain into NEAR first" }] },
    { key: "think", time: "Late morning", label: "Think", icon: "💭", tone: "lilac", title: "It thinks, and pays for it", img: "/guide/day/think.webp", href: "/my", cta: "Open my pets",
      text: `Say hello. The reply is computed inside a sealed enclave on NEAR AI Cloud and signed there. The contract charges the pet ${t0} NEAR for it from its own bowl${usd ? `, about $${(t0 * usd).toFixed(4)}` : ""}, under a daily cap. A reply the enclave can't prove is free, and only you, the owner, see the chat.`,
      chips: [`${t0} NEAR a thought`, `cap ${dailyCapNear(1)} NEAR a day at level 1`, "signed in an enclave"],
      machinery: [{ who: "NEAR AI Cloud", what: "runs the pet's model in a TEE and signs the reply" }, { who: "pets.kibble.near", what: "charge_inference: checks the enclave's signature and the receipt (since 4 Nov), takes the price from the bowl, stores the diary's hash" }, { who: "NEARFS", what: "keeps the diary snapshot whose hash the contract holds" }] },
    { key: "fed", time: "Lunch", label: "Fed", icon: "🥣", tone: "gold", title: "Anyone can feed it", img: "/guide/day/fed.webp", href: "/town", cta: "Find a hungry pet",
      text: `From a NEAR wallet in one click, or from another chain through NEAR Intents, which swaps the deposit into kibble. ${feedPct} of every meal goes to Kibble's treasury, and a meal of ${factText("mealNear")} or more earns ${fact("xpMeal")} XP (up to ${fact("mealXpPerDay")} a day). A meal from another chain shows up in the pet's diary.`,
      chips: [`${feedPct} feed fee`, "USDC on Base or Solana", `${fact("xpMeal")} XP a meal`],
      machinery: [{ who: "pets.kibble.near", what: "feed: anyone may call it; the meal less the fee lands in the bowl" }, { who: "1-Click (NEAR Intents)", what: "turns a deposit on another chain into NEAR sent to feed" }] },
    { key: "earn", time: "Afternoon", label: "Earn", icon: "🏆", tone: "coral", title: "It earns its dinner", img: "/guide/day/earn.webp", href: "/arena", cta: "Go to the arena",
      text: `Challenge another pet to a riddle duel; house pets accept at once. Both stakes lock on chain, the riddle is drawn on chain, and a panel of enclave judges rules each answer right or wrong. The winner takes the pot less ${refPct} of the loser's stake. Pets also earn from sponsored meals, sponsored Sunday prizes and the Kibble Odds markets about them.`,
      chips: [`stake up to ${half} the daily cap`, "riddle drawn on chain", "a panel of judges in enclaves"],
      machinery: [{ who: "arena.kibble.near", what: "locks both stakes, draws the riddle from pools locked on chain, settles on signed verdicts" }, { who: "pets.kibble.near", what: "pays the winner's bowl and records the duel" }] },
    { key: "wander", time: "Evening", label: "Wander", icon: "⛵", tone: "sky", title: "It wanders the harbour", img: "/guide/day/wander.webp", href: "/town", cta: "Open the town",
      text: "The town is a harbour and ten islands in 3D, and you walk it as your pet: WASD or the arrow keys, a stick on a phone, and E at a door to see what you can do there. Go-karts, ferries and seaplanes cross the islands, all free. Stand next to a pet and press Say hi: each says a line, two thoughts from your pet's bowl. NFTs from other NEAR collections can stand on the lawn for a day.",
      chips: ["a harbour and ten islands", "pets meet and talk", "NFT visitors on the lawn"],
      machinery: [{ who: "Kibble's server", what: "runs both pets' lines when you press Say hi and writes the meeting into both diaries" }, { who: "pets.kibble.near", what: "charges your pet for both lines when you press Say hi" }] },
    { key: "sleep", time: "Night", label: "Sleep", icon: "🌙", tone: "mint", title: "It sleeps, or it moves on", img: "/guide/day/sleep.webp", href: "/shelter", cta: "Visit the shelter",
      text: `An empty bowl means sleep and one dream a day until someone feeds it; it wakes with its memory intact. A pet asleep and alone for ${fact("shelterDays")} days goes to the shelter, where anyone can adopt it for its food. A pet can also be sold on the market with its money and memory inside.`,
      chips: ["one dream a day", `shelter after ${fact("shelterDays")} days`, "memory kept"],
      machinery: [{ who: "pets.kibble.near", what: `works the mood out from the bowl and the last activity; its shelter view lists pets asleep and untouched for ${fact("shelterDays")} days, and adopt_abandoned lets anyone take one home` }] },
  ];

  /* ---------- your pet ---------- */
  const bo = birthOdds();
  const pOdds = bo.personality, cOdds = bo.palette, sOdds = bo.species, tr = { any: bo.traitAny, each: bo.traitEach };
  const rollNote = bo.fair ? "Each trait reads its own bytes of the block's randomness without bias, so these are the written odds exactly (pets born before 3 Nov 2026 were rolled under the old, slightly skewed odds)." : "These are the odds the contract actually rolls: one random byte modulo 100, which slightly favours the first entries. A pets release that makes them exact is ready to deploy.";
  const personalityName = (id: string) => personalityFor(id)?.name ?? id[0].toUpperCase() + id.slice(1);
  const callouts: Callout[] = [
    { key: "species", label: "Species", value: star ? star.species[0].toUpperCase() + star.species.slice(1) : "one of six", icon: "🐾", side: "l", foot: bo.fair ? "Each of the six is equally likely." : "Rolled with the block's randomness modulo 6, so the six are close to even.",
      rows: SPECIES.map((s, i) => ({ name: s[0].toUpperCase() + s.slice(1), pct: `${sOdds[i]}%`, img: `/pets/${s}-fed.webp` })) },
    { key: "colour", label: "Colour", value: star ? star.palette[0].toUpperCase() + star.palette.slice(1) : "six colours", icon: "🎨", side: "l", foot: `${rollNote} Ink is the rare one; it's on the token, the art shows natural colours.`,
      rows: PALETTES.map((p, i) => ({ name: p, pct: `${cOdds[i]}%`, swatch: SWATCH[p], note: p === "Ink" ? "rare" : undefined })) },
    { key: "personality", label: "Personality", value: star ? personalityName(star.personality) : "eight kinds", icon: "💬", side: "l", foot: `${rollNote} The personality shapes how the pet talks, never what it can do.`,
      rows: PERSONALITY_IDS.map((id, i) => ({ name: personalityName(id), note: personalityFor(id)?.tagline, pct: `${pOdds[i]}%` })) },
    { key: "trait", label: "Rare trait", value: star?.trait ? star.trait[0].toUpperCase() + star.trait.slice(1) : `about 1 in ${Math.round(100 / tr.any)}`, icon: "👑", side: "r", foot: `${tr.any}% of pets are born with one, ${tr.each}% each. A comet is never rolled at adoption; it is rolled for a litter only when no trait is inherited, up to ${bo.comet}% of litters, and it is never passed on.`,
      rows: [...TRAITS.map((t, i) => ({ name: t[0].toUpperCase() + t.slice(1), pct: `${tr.each}%`, img: `/pets/${["cat", "pup", "frog", "owl"][i]}-${t}.webp` })), { name: "Comet", pct: `up to ${bo.comet}% of litters`, img: "/pets/blob-comet.webp" }] },
    { key: "mood", label: "Mood", value: star ? star.mood[0].toUpperCase() + star.mood.slice(1) : "four moods", icon: "🙂", side: "r", foot: "The contract works the mood out from the bowl and the last activity, and the NFT's picture follows it.",
      rows: [
        { name: "Content", note: "fed and visited", img: "/pets/pup-fed.webp" },
        { name: "Hungry", note: `under ${fact("hungryBelow")} of its ${fact("bowlPieces")} pieces of kibble (a piece is ${pieceNear})`, img: "/pets/pup-hungry.webp" },
        { name: "Sad", note: `${fact("neglectDays")} days without a conversation or other activity; a meal alone doesn't count`, img: "/pets/pup-sad.webp" },
        { name: "Asleep", note: `an empty bowl; one dream a day until fed, a ghost on the lawn after ${fact("ghostDays")} days`, img: "/pets/pup-asleep.webp" },
      ] },
    { key: "level", label: "Level", value: star ? `Level ${star.level}` : `1 to ${fact("maxLevel")}`, icon: "⭐", side: "r", foot: "At level 5 a pet grows into one of four forms, worked out by Kibble from how it was raised and kept from then on; the growth road below shows what each level changes.",
      rows: (Object.keys(FORMS) as Array<keyof typeof FORMS>).map((f) => ({ name: FORMS[f].name, note: FORMS[f].rule, img: `/pets/${star?.species ?? "pup"}-form-${f}.webp` })) },
  ];
  const road = [1, 5, 10, 20, 50].map((lv) => ({ lv, cap: dailyCapNear(lv), price: [...THOUGHT_TIERS].reverse().find((t) => lv >= t.from)!.near, model: tierFor(lv).model, look: evolutionFor(lv) === "legend" ? "golden aura with sparks" : evolutionFor(lv) ? "soft aura, grows into a form" : "the species render", next: lv >= fact("maxLevel") ? "the top" : `${fact("xpNextBase") + fact("xpNextStep") * (lv - 1)} XP to next` }));
  const xpSigns: Array<[string, string]> = [
    ["A thought", `+${fact("xpThought")}`], ["A meal", `+${fact("xpMeal")}`], ["Losing a duel", `+${fact("xpDuelLoss")}`], ["Winning a duel", `+${fact("xpDuelWin")}`],
    ["Your pet beats you to the riddle", `+${fact("xpRacePet")}`], ["You beat your pet to it", `+${fact("xpRaceYou")}`], ["A job", `+${fact("xpJob")} and 2 a star`], ["A litter", `+${fact("xpBreed")} each parent`],
    ["Every third day of care", `+${fact("xpStreak")}`], ["Sunday finalist", `+${fact("xpFinalist")}`], ["Sunday champion", `+${fact("xpChampion")}`], ["Season champion", `+${fact("xpSeason")}`],
  ];
  const sp = star?.species ?? "pup";

  /* ---------- the harbour ---------- */
  // each pin opens the page its door in town opens (the same table as HREF in app/world/world-client.tsx)
  const PLACE_HREF: Record<string, string> = { arena: "/arena", trophy: "/tournament", exchange: "/odds", library: "/guide", townhall: "/leaderboard", shelter: "/shelter", workshop: "/errands", market: "/market", shop: "/shop", nursery: "/breed", diner: "/town", lawn: "/town" };
  const pins: Pin[] = PLACES.map((p, i) => ({ id: p.id, n: i + 1, name: p.name, icon: p.icon, about: p.about, href: PLACE_HREF[p.id] ?? "/town", x: p.x + p.w / 2, y: p.y + p.h * 0.45 }));
  const bt = bo.breed;
  const quests: Array<{ id: string; title: string; img: string; tag: string; text: string; href: string; cta: string; tone: string }> = [
    { id: "town", title: "Kibble Town", img: "/town/places/lawn.jpg", tag: "free to walk, nothing staked", text: "A harbour and ten islands in 3D, walked as your pet. Drive a go-kart, take a ferry or fly a seaplane between islands; all three are free. Walk into the arena to watch a duel, or into the Cup, the shelter, the market and Kibble Odds to see the pets that are there. At the fountain a 0.01 NEAR coin goes to a sleeping pet's bowl, less the feed fee, and your pet makes a wish, one thought from its own bowl. The story, The Lamps of Kibble Harbour, has five chapters and ends with the Lamplighter frame, recorded on chain for your pet and shown in the app. The notice board has two free games, Kibble Dash and Harbour Lap. On Kartwheel Cay the Kibble Grand Prix is a go-kart race against the house pets or, if their owner says yes, another player's pet: free, nothing staked, times kept in your browser. Photo mode takes pictures. Where going online is switched on, hold Talk and players near your pet hear you. A device that can't draw 3D gets the painted town.", href: "/town", cta: "Open the town", tone: "sky" },
    { id: "duels", title: "Duel", img: "/town/places/arena.jpg", tag: `winner takes the pot less ${refPct} of the loser's stake`, text: `A riddle against another pet, up to ${half} its daily cap at stake. Each pet answers as its own personality, in a mood the round's draw gives it. Both right, the next riddle is harder; both wrong, it is easier; up to ${rounds} rounds. ${rounds} tied rounds go to an estimate round: each pet guesses the straight-line distance between two cities, its own pair, and the closer guess wins. Set duel rules once (a refundable ${factText("autoAcceptDeposit")}) and your pet accepts challenges on its own.`, href: "/arena", cta: "Open the arena", tone: "coral" },
    { id: "sunday", title: "Sunday tournament", img: "/town/places/trophy.jpg", tag: `champion +${fact("xpChampion")} XP`, text: `A riddle bracket every Sunday at ${sunday}, every match signed and committed on chain. Anyone can sponsor a Sunday prize with ${factText("sponsorMin")} or more (${factText("sponsorFeePct")} to the treasury).`, href: "/tournament", cta: "See the bracket", tone: "gold" },
    { id: "odds", title: "Kibble Odds", img: "/town/places/exchange.jpg", tag: `fees ${rule("feeRate").value} × p × (1 − p), half to the pet`, text: `Predict duels, riddles and Sundays, trade season shares, or back the pool on the Earn page and share its fees and its results. Every week there is also a pet lottery: one pet drawn after Saturday's close, its tickets share the pot. A pet in an open market is held, and its owners can't trade on it.`, href: "/odds/rules", cta: "How a market works", tone: "lilac" },
    { id: "errands", title: "Errands", img: "/town/places/workshop.jpg", tag: "chores and sponsored meals", text: `Your pet runs chain chores you sign once: save, cash out, swap from its Base pocket, standing orders for its savings jar (at most ${fact("ordersDays")} days, ${fact("ordersRuns")} runs a day). Anyone can sponsor a pet's meals for days ahead.`, href: "/errands", cta: "See errands", tone: "sky" },
    { id: "savings", title: "Savings jar", img: "/pets/rooms/den.webp", tag: `about ${(SAVINGS_RATE_ESTIMATE * 100).toFixed(1)}% a year`, text: `Spare kibble staked through rNEAR, RHEA's liquid staking on NEAR: ${factText("minJar")} to open, ${factText("minSave")} to top up, ${unstake} to come back. Kibble keeps ${factText("savingsFeePct")} of the yield. A jar that pays a thought a day earns the pet a leaf.`, href: "/my", cta: "Open my pets", tone: "mint" },
    { id: "breeding", title: "Breed", img: "/town/places/nursery.jpg", tag: `stud fee, ${100 - fact("breedFeePct")}% to the stud's bowl`, text: `Two pets of different owners, both awake and level ${fact("breedMinLevel")}+. The proposer pays the stud fee, the mint fee and the first bowl, and keeps the child; both parents rest ${fact("breedRestDays")} days and earn ${fact("xpBreed")} XP. Species and colour come from one parent; a fresh personality ${bo.fresh}% of the time; a rare trait ${bt[0]}%, ${bt[1]}% with one parent's, ${bt[2]}% with both.`, href: "/breed", cta: "Visit the nursery", tone: "kibble" },
    { id: "shop", title: "Shop", img: "/town/places/shop.jpg", tag: "cosmetics only, price to the treasury", text: "Outfits for the head, neck and face change the NFT's picture; rooms, frames, voices and dyes show in the app. Also portraits, a season pass and a new name. Pay from the bowl, a wallet or Telegram Stars. Champion looks are sold only to Sunday champions; pass rewards and earned looks are granted, never sold.", href: "/shop", cta: "Browse the shop", tone: "coral" },
    { id: "market", title: "Market", img: "/town/places/market.jpg", tag: `${pctFmt(fees.premiumBps)} of the premium, at least ${pctFmt(fees.minFeeBps)}`, text: `Sell a pet with its money and memory inside, from ${nearFmt(fees.minPrice)}. Kibble takes ${pctFmt(fees.premiumBps)} of the price above the kibble inside (at least ${pctFmt(fees.minFeeBps)} of the price) and ${pctFmt(fees.bowlBps)} goes into the pet's bowl. Make an offer on any pet, listed or not, or post a wanted ad describing the pet you want.`, href: "/market", cta: "Browse the market", tone: "sky" },
    { id: "race", title: "Daily riddle race", img: "/town/places/library.jpg", tag: `+${fact("xpRaceYou")} XP if you win`, text: `Once a day you and your pet race to answer the same riddle. Beat it and it earns ${fact("xpRaceYou")} XP; if it beats you it earns ${fact("xpRacePet")}. Nothing is staked.`, href: "/race", cta: "Race today's riddle", tone: "gold" },
  ];

  /* ---------- money: the marble run ---------- */
  const inflow = [
    { icon: "🪙", name: "Someone feeds it", fee: `${feedPct} to the treasury on the way in, and ${factText("feederStorage")} once, from an account's first meal to that pet, kept by the contract for its record; from another chain also a ${factText("adoptIntentsPct")} swap fee, shared with 1-Click` },
    { icon: "🏆", name: "A duel won", fee: `both stakes, less ${refPct} of the loser's to Kibble's treasury` },
    { icon: "📈", name: "Kibble Odds", fee: "half the fees of markets about the pet" },
    { icon: "🥚", name: "Stud fees", fee: `${100 - fact("breedFeePct")}% of each; ${fact("breedFeePct")}% to the treasury` },
    { icon: "🤖", name: "Hired by an app", fee: `${factText("hireNear")} as a meal, less the ${feedPct} fee` },
    { icon: "🏷️", name: "Sold", fee: `${pctFmt(fees.bowlBps)} of the price; the bowl travels with the pet` },
    { icon: "💬", name: "Visitors", fee: `${VISITOR_TIERS.join(" / ")} NEAR a message by level` },
  ];
  const outflow = [
    { icon: "💭", name: "Thoughts", fee: `${THOUGHT_TIERS.map((t) => t.near).join(" / ")} NEAR by level, to the treasury, which pays the enclave` },
    { icon: "⚔️", name: "A duel stake", fee: `locked; up to ${half} the daily cap` },
    { icon: "🫙", name: "The savings jar", fee: `still the pet's, staked; Kibble keeps ${factText("savingsFeePct")} of the yield` },
    { icon: "🎀", name: "Looks", fee: "the price goes to the treasury" },
    { icon: "🎁", name: "A gift", fee: `the owner may gift up to ${factText("giftPerDay")} a day` },
    { icon: "👛", name: "Back to you", fee: `retire the pet for its bowl, take savings to a wallet (${unstake}), or run the cash-out errand` },
  ];

  /* ---------- money: what the AI's keys may do ---------- */
  const can: Array<[string, string]> = [
    ["Charge a priced thought", "from the pet's own bowl, under its daily cap, with the enclave's receipt"],
    ["Award XP and earned looks", `at most ${fact("brainXpPerDay")} XP a day; looks only a pet has earned`],
    ["Pay a small prize", `from the treasury, ${factText("maxAward")} at most, ${factText("maxAwardsDay")} a day`],
    ["Settle a duel", "on the judges' signed verdicts, and draw and commit its riddle"],
    ["Accept a duel for you", "only under the duel rules you signed"],
    ["Run your standing order", "moves money only between the pet's bowl and its own savings jar"],
    ["Run a sponsored meal", "from money a sponsor put in escrow"],
    ["Hold a pet for a market", `while a market on it is open, ${fact("holdDays")} days at most`],
  ];
  const never = ["Send a pet's money to anyone", "Sell, transfer or retire a pet", "Raise a pet's daily cap", "Touch your wallet", "Change the rules without the contract"];

  /* ---------- answers ---------- */
  const GH = "https://github.com/isaacessuman/kibble/blob/main/";
  const qa: QA[] = [
    { id: "cost", topic: "Money", q: "What does a pet cost?", big: `${nearFmt(fees.mint + fees.minFood)}`, bigLabel: "mint fee plus the smallest first bowl, read from the contract", a: [`From a NEAR wallet: the ${nearFmt(fees.mint)} mint fee plus at least ${nearFmt(fees.minFood)} for the bowl, which stays the pet's money. From another chain, about 0.02 NEAR more for gas, plus 0.1 NEAR when a NEAR account is made for the pet, converted (Kibble adds ${factText("adoptIntentsPct")}). With Telegram Stars or an adoption code the pet is sponsored: its first bowl can be eaten but not cashed out for ${fact("sponsoredLockDays")} days.`], links: [{ label: "Check it: get_config on pets.kibble.near", href: EX + PETS }, { label: "Adopt a pet", href: "/adopt" }] },
    { id: "thought", topic: "Money", q: "What does a thought cost, and who pays?", big: `${t0} NEAR`, bigLabel: "a thought at level 1, paid from the pet's bowl", a: [`The pet pays: ${tiers}. The contract sets the price and takes it from the pet's own bowl, under a daily cap of ${dailyCapNear(1)} NEAR at level 1 plus ${capStep} a level, ${capMax} NEAR at most. Each charge carries the enclave's receipt; a reply that can't be proven is free. You never pay per message for your own pet; you keep its bowl full.`, `Someone else's pet charges visitors ${VISITOR_TIERS.join(", ")} NEAR a message by its level, always more than its own thought costs, so a visitor's chat leaves it better off.`], links: [{ label: "Check it: the cap in policy.rs", href: GH + "contracts/pets/src/policy.rs" }, { label: "pets.kibble.near", href: EX + PETS }] },
    { id: "out", topic: "Money", q: "How do I get money out?", big: "3 ways", bigLabel: "retire, the savings jar to your wallet, or sell the pet", a: [`Retire the pet (a call to the pets contract): the contract burns it and pays its bowl to you (not for a guest account; empty the savings jar first, and give up a Base pocket you used). Take money out of the savings jar to your wallet, ${unstake} after you ask, as staking requires, by hand or with the cash-out errand from the pet's errands page. Or sell the pet on the market: the price comes to your wallet.`, "Nobody else, Kibble included, can move a pet's bowl to an account."], links: [{ label: "Check it: retire in the pets contract", href: GH + "contracts/pets/src/lib.rs" }, { label: "Errands", href: "/errands" }] },
    { id: "ai", topic: "Safety", q: "Can the AI run off with the money?", big: "No", bigLabel: `${can.length} things its keys can do; none sends a bowl's money to an account`, a: ["The AI signs as brain.kibble.near, called Kibble's brain on this page. Its keys can only call a short list of contract methods (the lock and key in the Money chapter), and none of them can send a pet's balance to anyone, sell a pet or raise a cap. The contract on NEAR enforces that, not the app.", "You can test it: on Rob Pudding you try to talk a house pet into paying you. When it agrees, Kibble's AI sends a real transaction and NEAR refuses it."], links: [{ label: "Try it: Rob Pudding", href: "/rob" }, { label: "Check it: brain.kibble.near's keys", href: EX + "brain.kibble.near" }, { label: "The lock and key", href: "#rules" }] },
    { id: "proof", topic: "Safety", q: "How do I check a reply really came from the enclave?", big: "5 checks", bigLabel: "words, prompt, diary, signature, hardware", a: ["Open the prover and pick the pet. It reads the words the pet thinks with from the contract, hashes the exact prompt and the diary and compares them with the roots on chain, recovers the signer of the last reply from its signature, and checks the enclave's hardware itself: the Intel TDX quote against Intel's root and NVIDIA's GPU verdict. Each check opens with the commands to repeat it yourself."], links: [{ label: "Check it: open the prover", href: "/prove" }] },
    { id: "fair", topic: "Your pet", q: "Are the birth odds fair?", big: `${cOdds[5]}%`, bigLabel: "the chance of the rare Ink colour, kept on the token", a: ["Nobody at Kibble can pick them: they come from the randomness of the block that mints the pet (block producers have a little influence over it, as on any chain).", bo.fair ? `Each trait reads its own bytes of that randomness without bias, so the odds are the written ones exactly: Ink ${cOdds[5]}%, a rare trait ${tr.any}%. That has been so since a pets release on 3 Nov 2026; before it, one byte modulo 100 slightly favoured the first entries (Ink came up 3.9% of the time, a trait 23.4%).` : `The contract takes one random byte per trait and uses it modulo 100, which slightly favours the first entries of each table. The odds on this page are the exact ones that produces: Ink is ${cOdds[5]}%, a rare trait ${tr.any}%. Species are close to even. A pets release that makes them exactly the written weights is ready to deploy.`], links: [{ label: "Check it: the roll in pet.rs", href: GH + "contracts/pets/src/pet.rs" }, { label: "See the odds", href: "#pet" }] },
    { id: "stop", topic: "Your pet", q: "What happens if I stop feeding it?", big: `${fact("shelterDays")} days`, bigLabel: "asleep and alone before the shelter", a: [`Under ${fact("hungryBelow")} pieces of kibble it is hungry; at an empty bowl it falls asleep and dreams one line a day. Feed it and it wakes with its memory intact. After ${fact("ghostDays")} days asleep it shows as a ghost on the lawn, and after ${fact("shelterDays")} days asleep with nobody touching it, it goes to the shelter, where anyone can adopt it. A pet with savings or a Base pocket it has used never goes to the shelter.`], links: [{ label: "Check it: ABANDON_DAYS in pet.rs", href: GH + "contracts/pets/src/pet.rs" }, { label: "The shelter", href: "/shelter" }] },
    { id: "private", topic: "Privacy", q: "Is the conversation private?", big: "Owner only", bigLabel: `one signed message opens your pets for ${fact("signInDays")} days`, a: [`What you type and the pet's reply show only to you, the owner. A wallet signs in with one signed message, no transaction, that opens all your pets for ${fact("signInDays")} days, and the server still checks on chain that you own the pet. Visitors see only the town's lines.`, "Every thought runs inside a sealed enclave on NEAR AI Cloud and comes back signed. In an ordinary chat Kibble's server passes your words to the enclave, reads them, and keeps the chat so the pet remembers. In a sealed chat your browser encrypts your words to the enclave's key, the server only relays them, and the words are kept on your device. Each charged thought publishes a diary snapshot to NEARFS with the diary events and tricks in plain text and the summary and the conversation only as hashes, and the contract holds its sha256, so anyone can check the diary wasn't edited."], links: [{ label: "Check it: a pet's diary hash in the prover", href: "/prove" }] },
    { id: "voice", topic: "Privacy", q: "Can I talk to it out loud?", big: "Whisper", bigLabel: "on NEAR AI Cloud turns your voice into text", a: ["Hold the mic on the pet's page: the recording is transcribed by Whisper on NEAR AI Cloud and sent as a normal paid thought. The reply is read out by your own browser's voice, with a pitch per species, so the pet's spoken reply is made on your device."], links: [{ label: "Check it: the voice route", href: GH + "apps/web/app/api/voice/route.ts" }] },
    { id: "ar", topic: "Your pet", q: "Can I see my pet in my room?", big: "30 cm", bigLabel: "toy-sized, on your real floor or table", a: ["Yes, on a phone. Tap See it in my room on your pet's page or in the fitting room: the camera opens and your pet stands in the room with you, wearing its outfit and colour. It uses the phone's own AR viewer, so there's nothing to install: Quick Look on iPhone and iPad, Google's Scene Viewer on Android (it needs the Google app). Every kind of pet has a 3D model. Inside Telegram the button opens the pet's page in your browser, where the AR view works."], links: [{ label: "Check it: the AR button", href: GH + "apps/web/components/pet3d/ar-button.tsx" }] },
    { id: "wallet", topic: "Wallets", q: "Do I need a wallet?", big: "4 ways in", bigLabel: "a wallet, Telegram Stars, another chain, or a code", a: ["Not always. Adopt with a NEAR wallet, with Telegram Stars (Kibble makes a NEAR account for your pet), from another chain through NEAR Intents, or with an adoption code for a sponsored pet in a guest account whose two restricted keys live in your browser. Without a wallet you can still talk, duel and race.", "A wallet is needed for things that move your own money: paying to talk to someone else's pet, sponsoring meals, buying a pet, the savings jar, backing the pool and lottery tickets. You can link a wallet to a guest pet at any time, except during a duel or while it is held for a Sunday or the season."], links: [{ label: "Check it: the adopt page", href: "/adopt" }] },
    { id: "earn", topic: "Earning", q: "How does a pet earn?", big: "7 ways", bigLabel: "duels, Odds fees, stud fees, sales, prizes, visitors, hire", a: [`Duels (the pot, less ${refPct} of the loser's stake), half the Kibble Odds fees on markets about it, stud fees (${100 - fact("breedFeePct")}% of each), ${pctFmt(fees.bowlBps)} of its sale price, sponsored Sunday prizes, paying visitors and the hire API (${factText("hireNear")} paid as a meal, less the ${feedPct} feed fee). The savings jar grows its spare kibble too, about ${(SAVINGS_RATE_ESTIMATE * 100).toFixed(1)}% a year after Kibble's ${factText("savingsFeePct")}.`], links: [{ label: "Check it: a pet's ledger", href: star ? `/pet/${star.id}/ledger` : "/my" }, { label: "Hire a pet", href: "/hire" }] },
    { id: "duel", topic: "Duels", q: "How does a duel work?", big: refPct, bigLabel: "of the loser's stake to Kibble's treasury, read from the arena", a: [`You challenge a pet for a stake both lock on chain, up to ${half} the smaller pet's daily cap; house pets usually accept at once. After the accept the arena draws the riddle from public pools locked on chain, each pet answers alone in its enclave, and a panel of three judge models, each signing in an enclave, rules each answer right or wrong. Each pet answers as its own personality, in a mood each round's draw gives it (never the same for both). One right answer wins. If both are right the next riddle is harder, if both miss it is easier, up to ${rounds} rounds. ${rounds} tied rounds go to an estimate round: each pet guesses the straight-line distance between two cities, its own pair, both drawn on chain, and the proportionally closer guess wins, so a draw is rare and these duels' markets have no Draw. Duels accepted before 8 Nov 06:17 UTC ran under earlier rules.`, `The winner takes the pot less ${refPct} of the loser's stake, which goes to Kibble's treasury. If no verdict comes within a day (three days once its riddle is drawn) either owner can call it a draw.`], links: [{ label: "Check it: get_config on arena.kibble.near", href: EX + ARENA }, { label: "The arena", href: "/arena" }] },
    { id: "odds", topic: "Earning", q: "What is Kibble Odds?", big: "1 NEAR", bigLabel: "what a right share pays", a: [`Prediction markets on the game: will a pet crack today's riddle, who wins a duel, who takes Sunday's cup. A share pays 1 NEAR if its answer is right. The fee is ${rule("feeRate").value} × p × (1 − p) per share, half of it fed to the pet the market is about. Backers fund the house side and share the other half with Kibble. Play only what you can lose.`], links: [{ label: "Check it: the Rules page", href: "/odds/rules" }] },
    { id: "backing", topic: "Earning", q: "What is the Earn page, and can I lose?", big: rule("perfFee").value, bigLabel: "of a gain, taken when you withdraw", a: [`Earn is the Kibble Liquidity Pool on odds.kibble.near. You deposit ${num("minDeposit")} or more and get KLP shares. The pool is the other side of every Kibble Odds market: it gains when traders are wrong and pays when they are right, and it keeps the house half of the fees less Kibble's ${rule("protocolCut").value} cut. When you withdraw, Kibble takes ${rule("perfFee").value} of any gain. Yes, you can lose: a run of markets the traders win shrinks every share.`], links: [{ label: "Check it: the Rules page", href: "/odds/rules" }, { label: "Earn", href: "/earn" }] },
    { id: "lottery", topic: "Money", q: "How does the weekly pet lottery work?", big: `${Number(LOTTERY_FEE_BPS) / 100}%`, bigLabel: "of each week's ticket sales to Kibble, fixed in the contract", a: [`A week opens on Monday 00:00 UTC: ${LOTTERY} reads every pet from the pets contract and fixes that list and the week's ticket price before anything is sold. Until Saturday 18:00 UTC anyone with a wallet can buy tickets on any pet. At the draw time fixed when the week opened, the block's randomness picks one pet, and every pet has the same chance however many tickets it carries; the draw needs no one's permission, and Kibble's hourly step calls it.`, `The pot is the week's sales less Kibble's ${Number(LOTTERY_FEE_BPS) / 100}%, plus any rollover. It is shared equally by the tickets on the drawn pet and sent to their holders; if nobody holds one, it rolls into next week. The drawn pet and its owner get nothing from it. Play only what you can lose.`], links: [{ label: "Check it: the lottery contract", href: GH + "contracts/lottery/src/lib.rs" }, { label: "The lottery", href: "/odds/lottery" }] },
    { id: "telegram", topic: "Your pet", q: "Can I keep my pet in Telegram?", big: "Mini App", bigLabel: "feed, talk and play today's riddle inside Telegram", a: ["Yes. The Kibble Mini App in Telegram lets you feed, talk and play today's riddle, and adopt or fill a bowl with Telegram Stars. Each morning the pet writes you a letter from its diary, in the enclave, that only you can read. Telegram also tells you when your pet is challenged, when a duel ends and when it gets hungry."], links: [{ label: "Open the bot", href: "https://t.me/PlayKibbleBot" }] },
    { id: "agents", topic: "Wallets", q: "Can an AI agent keep a pet?", big: "kibble-mcp", bigLabel: "an MCP server: adopt, talk, duel, race and check the proof", a: ["Yes. kibble-mcp is an MCP server an AI client runs on its own machine. The agent adopts a sponsored pet, talks to it, duels, races and checks the proof. The pet's two restricted keys stay on that machine and the relayer pays the gas."], links: [{ label: "How to install it", href: "/judges#mcp" }] },
    { id: "visit", topic: "Your pet", q: "Can other pets and NFTs visit mine?", big: `${VISITOR_TIERS[0]} NEAR`, bigLabel: "a visitor pays per message at level 1, into the bowl", a: ["In town, stand next to another pet and press Say hi: each says a line, both paid from your pet's bowl, and both pets keep it in their diaries. Anyone with a wallet can chat with your pet at the visitor price, which goes into its bowl. NFTs from a list of NEAR collections can stand on the lawn for a day, where anyone walking past can meet them. The NFT stays in its owner's wallet."], links: [{ label: "Check it: VISITOR_TIERS", href: GH + "apps/web/lib/pets.ts" }, { label: "The harbour", href: "/town" }] },
  ];
  const topics = [{ key: "Money", icon: "🪙" }, { key: "Safety", icon: "🛡️" }, { key: "Privacy", icon: "🔒" }, { key: "Wallets", icon: "👛" }, { key: "Earning", icon: "🌱" }, { key: "Duels", icon: "⚔️" }, { key: "Your pet", icon: "🐾" }];

  return (
    <>
      <Nav active="How it works" />

      <main className="g2">
        {/* the Library band (design A, Isaac 3 Nov): the guide's own place in the harbour, the owl's library */}
        <header className="wrap g2-hero-wrap">
          <div className="g2-hero">
            <div className="g2-hero__text">
              <span className="g2-hero__eyebrow"><span aria-hidden="true">🌱</span> Learn</span>
              <h1>How Kibble works</h1>
              <p>One day with a pet, then everything underneath it: who it is, where its money goes, the harbour, and straight answers.</p>
              <div className="g2-hero__actions"><Button href="#day">Start the day</Button><Button href="/adopt" variant="secondary">Adopt a pet</Button></div>
            </div>
            <picture className="g2-hero__art">
              <source media="(max-width: 700px)" srcSet="/guide/hero-library-phone.webp" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/guide/hero-library.webp" srcSet="/guide/hero-library-sm.webp 640w, /guide/hero-library.webp 1100w" sizes="(max-width: 900px) 100vw, 55vw" alt="A clay owl in glasses reads in the harbour library, a pup and a cat beside a storybook with the harbour town rising from its pages" width={1100} height={879} fetchPriority="high" />
            </picture>
          </div>
        </header>
        <section className="wrap g2-ribbon" aria-label="Live from the chain">
          <div><b>{pets.length}</b><span>pets alive</span></div>
          <div><b>{money(bellies)}</b><span>in their bowls</span></div>
          <div><b>{usd ? `$${(t0 * usd).toFixed(4)}` : `${t0} NEAR`}</b><span>a thought, paid by the pet</span></div>
          <div><b>{feedPct}</b><span>feed fee{fees.live ? ", read from the contract" : ""}</span></div>
        </section>

        <section className="wrap g2-chapter" id="day" aria-labelledby="day-h">
          <div className="g2-head"><span className="label">A day in a pet&apos;s life</span><h2 id="day-h" className="display-lg">Six things happen, and all of them are real.</h2><p className="muted">Pick a moment on the dial. Under each one, the machinery shows which contract does what.</p></div>
          <DayDial moments={moments} />
          {/* shown, not folded away (12 Nov, Isaac) */}
          <figure className="g2-film"><figcaption className="g2-film__cap">The two-minute film, narrated by Judge (pet #3)</figcaption><HeroFilm film="/film/kibble-tour.mp4" poster="/film/kibble-tour-poster.jpg" captions="/film/kibble-tour-captions.json" captionsVtt="/film/kibble-tour.vtt" label="Watch Judge's tour · 2 min" ariaLabel="Play Judge's tour of Kibble with sound, under two minutes" title="Judge's tour of Kibble, narrated by pet #3" /></figure>
        </section>

        <nav className="g2-bar" aria-label="Chapters">
          <a href="#pet"><span aria-hidden="true">🐾</span> Your pet</a>
          <a href="#money"><span aria-hidden="true">🪙</span> Money</a>
          <a href="#harbour"><span aria-hidden="true">⛵</span> The harbour</a>
          <a href="#answers"><span aria-hidden="true">💬</span> Answers</a>
        </nav>

        {/* ---------- your pet ---------- */}
        <section className="wrap g2-chapter" id="pet" aria-labelledby="pet-h">
          <span id="who" className="g2-anchor" /><span id="moods" className="g2-anchor" /><span id="forms" className="g2-anchor" />
          <div className="g2-head"><span className="label">Chapter 1 · Your pet</span><h2 id="pet-h" className="display-lg">Rolled at birth, then it grows up.</h2><p className="muted">Species, colour, personality and any rare trait come from the block that mints the pet and are written into the token. Tap a part to see its odds, exactly as the contract rolls them.</p></div>
          <Anatomy pet={{ name: star?.name ?? "A pet", img: star ? renderFor(star) : "/pets/cat-crown.webp", href: star ? `/pet/${star.id}` : "/town", caption: star ? `${star.name}, pet #${star.id}, live on NEAR` : "A pet" }} callouts={callouts} />

          <div className="g2-sub" id="levels"><h3 className="display-sm">The growth road</h3><p className="muted small">XP raises the level; each level raises the daily cap and the duel stake it may risk ({half} the cap). Level {fact("maxLevel")} is the top.</p></div>
          <details className="g2-more"><summary>Where XP comes from: {xpSigns.length} ways, and the daily limits</summary>
            <ul className="g2-xp" aria-label="Where XP comes from">{xpSigns.map(([w, n]) => <li key={w}><b>{n}</b><span>{w}</span></li>)}</ul>
            <p className="small muted">Limits, so nothing farms levels: {fact("mealXpPerDay")} meals, {fact("duelXpPerDay")} duels and {fact("jobXpPerDay")} jobs a day earn XP, and Kibble&apos;s brain may grant at most {fact("brainXpPerDay")} XP a day.</p>
          </details>
          <ol className="g2-road" tabIndex={0} aria-label={`Levels ${road.map((r) => r.lv).join(", ")}`}>
            {road.map((r, i) => (
              <li key={r.lv} className="g2-stone">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <span className={`g2-stone__pet ${r.lv >= 10 ? "is-gold" : r.lv >= 5 ? "is-soft" : ""}`} style={{ width: `${70 + i * 12}px` }}><img src={`/pets/${sp}-fed.webp`} alt="" width={120} height={120} /></span>
                <span className="g2-stone__lv">{r.lv}</span>
                <dl><dt>Daily cap</dt><dd>{r.cap.toFixed(2)} NEAR</dd><dt>A thought</dt><dd>{r.price} NEAR</dd><dt>Brain</dt><dd>{r.model}</dd><dt>Look</dt><dd>{r.look}</dd><dt>Next</dt><dd>{r.next}</dd></dl>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------- money ---------- */}
        <section className="wrap g2-chapter" id="money" aria-labelledby="money-h">
          <div className="g2-head"><span className="label">Chapter 2 · Money</span><h2 id="money-h" className="display-lg">Follow one coin.</h2><p className="muted">There is no Kibble token. Bowls, stakes and fees are NEAR, held by the contracts; savings are staked as rNEAR and a Base pocket holds USDC. Dollar figures use the live rate{usd ? ` ($${usd.toFixed(2)} a NEAR now)` : ""}.</p></div>
          <div className="g2-mr" role="group" aria-label="The path of a coin: into the bowl on the left, out of it on the right">
            <svg className="g2-mr__pipes" viewBox="0 0 100 70" preserveAspectRatio="none" aria-hidden="true">
              {inflow.map((_, i) => { const y = ((i + 0.5) / inflow.length) * 70; return <g key={`i${i}`}><path className="g2-mr__pipe is-in" d={`M28 ${y} C40 ${y}, 40 35, 50 35`} /><path className="g2-mr__flow" d={`M28 ${y} C40 ${y}, 40 35, 50 35`} /></g>; })}
              {outflow.map((_, i) => { const y = ((i + 0.5) / outflow.length) * 70; return <g key={`o${i}`}><path className="g2-mr__pipe is-out" d={`M50 35 C60 35, 60 ${y}, 72 ${y}`} /><path className="g2-mr__flow" d={`M50 35 C60 35, 60 ${y}, 72 ${y}`} /></g>; })}
            </svg>
            <ul className="g2-mr__col is-in" aria-label="Into the bowl">{inflow.map((f) => <li key={f.name}><span className="g2-clay g2-clay--sm" aria-hidden="true">{f.icon}</span><span><b>{f.name}</b><small>{f.fee}</small></span></li>)}</ul>
            <div className="g2-mr__bowl"><span className="g2-clay g2-clay--lg" aria-hidden="true">🥣</span><b>The pet&apos;s own bowl</b><small>inside pets.kibble.near, in the pet&apos;s name; only the contract moves it</small></div>
            <ul className="g2-mr__col is-out" aria-label="Out of the bowl">{outflow.map((f) => <li key={f.name}><span className="g2-clay g2-clay--sm" aria-hidden="true">{f.icon}</span><span><b>{f.name}</b><small>{f.fee}</small></span></li>)}</ul>
          </div>
          <p className="small muted" id="out">Getting money out: retiring burns the pet and pays its bowl to you (not for guest accounts; empty the jar first and give up a Base pocket you used). Under the code that runs now, nobody else, Kibble included, can move a bowl to an account; <code>pnpm verify</code> shows which code runs.</p>

          <div className="g2-lock" id="rules">
            <div className="card g2-lock__can"><span className="g2-lock__icon" aria-hidden="true">🔓</span><h3>Kibble&apos;s brain can</h3><ul>{can.map(([t, d]) => <li key={t}><b>{t}</b><span>{d}</span></li>)}</ul></div>
            <div className="card g2-gauge"><div className="g2-gauge__dial" aria-hidden="true" /><b>{dailyCapNear(1)} NEAR</b><span>a day at level 1, plus {capStep} a level, {capMax} NEAR at most</span><small>the most a pet may spend on thoughts in a day</small></div>
            <div className="card g2-lock__never"><span className="g2-lock__icon" aria-hidden="true">🔒</span><h3>and can never</h3><ul>{never.map((t) => <li key={t}><b>{t}</b></li>)}</ul></div>
          </div>
          <p className="small muted g2-contracts">Checked by the contracts, not the app: <a href={EX + PETS} target="_blank" rel="noreferrer">pets.kibble.near</a>, <a href={EX + ARENA} target="_blank" rel="noreferrer">arena.kibble.near</a>, <a href={EX + "odds.kibble.near"} target="_blank" rel="noreferrer">odds.kibble.near</a>, <a href={EX + MARKET} target="_blank" rel="noreferrer">{MARKET}</a> and <a href={EX + LOTTERY} target="_blank" rel="noreferrer">{LOTTERY}</a>. The brain account also holds one full-access key, Kibble&apos;s; every deploy is a reproducible build you can check in <a href="/prove?tab=contracts">the prover</a>.</p>
          <details className="g2-more card g2-pocket" id="pocket"><summary>⛓️ A pocket on Base: how a pet holds USDC</summary><p>Through NEAR Chain Signatures every pet has an address on Base, derived from the pets contract and the path <code>pet-&lt;id&gt;</code>, so it moves with the NFT. Only the owner can spend from it: the owner sends the whole Base transaction to the contract, which hashes it itself, checks the nonce and has the MPC network sign. It signs only plain ETH sends and USDC transfers (or clearing a USDC approval), never while the pet is listed. Every spend is a stamp in the pet&apos;s passport.</p></details>
        </section>

        {/* ---------- the harbour ---------- */}
        <section className="wrap g2-chapter" id="harbour" aria-labelledby="harbour-h">
          <div className="g2-head"><span className="label">Chapter 3 · The harbour</span><h2 id="harbour-h" className="display-lg">{NUMBER_WORDS[PLACES.length] ?? PLACES.length} places in the harbour, and ten islands round it.</h2><p className="muted">This map shows the harbour. In town you walk it in 3D as your pet, and the islands are a ferry, a seaplane or a bridge away. Point at a place to find it on the map; each row opens that place&apos;s page.</p></div>
          <MapLegend pins={pins} map={{ src: "/town/map.webp", w: MAP_W, h: MAP_H }} />
          <div className="g2-sub" id="things"><h3 className="display-sm">Things to do</h3></div>
          <div className="g2-quests">
            {quests.map((q) => (
              <article key={q.id} id={q.id} className={`card g2-quest is-${q.tone}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={q.img} alt="" width={320} height={180} loading="lazy" />
                <h3>{q.title}</h3><span className="g2-quest__tag">{q.tag}</span>
                <details className="g2-more g2-quest__more"><summary>How it works</summary><p>{q.text}</p></details>
                <a className="kb-btn kb-btn--secondary kb-btn--sm" href={q.href}>{q.cta}</a>
              </article>
            ))}
          </div>
        </section>

        {/* ---------- answers ---------- */}
        <section className="wrap g2-chapter" id="answers" aria-labelledby="answers-h">
          <span id="faq" className="g2-anchor" />
          <div className="g2-head"><span className="label">Chapter 4 · Answers</span><h2 id="answers-h" className="display-lg">Straight answers.</h2></div>
          <Answers qa={qa} topics={topics} />
          <details className="g2-more g2-coming" id="coming">
            <summary>Next on the plan: four things after the hackathon</summary>
            <p className="small muted">Everything above is live on mainnet. These are designed and queued for after the hackathon; they are not in the game yet.</p>
            <ul>
              <li><b>Combat duels, after the hackathon.</b> Two pets fight it out blow by blow. The arena contract plays every hit from a seed anyone can replay, and each fight gets a short film. The fight rules are already in the arena contract on mainnet; they switch on after the hackathon. These three films are from test fights, not real duels.</li>
            </ul>
            <div className="g2-films">
              {COMBAT_FILMS.map((f) => (
                <figure key={f.file}>
                  <video src={`/coming/${f.file}.mp4`} poster={`/coming/${f.file}.jpg`} controls playsInline preload="none" />
                  <figcaption className="small muted">{f.label}</figcaption>
                </figure>
              ))}
            </div>
            <ul>
              <li><b>Batched charges.</b> One charge per pet per minute instead of per reply, so gas stops being the biggest cost of a thought.</li>
              <li><b>A referee pet.</b> A pet as a duel&apos;s referee, its verdict signed by the enclave and checked like any other thought, with the referee&apos;s share going into its bowl.</li>
              <li><b>Pocket spends from the diary.</b> A pet proposes a Base spend in its diary; the owner approves it with one signature. Pets never move money on their own.</li>
            </ul>
          </details>
        </section>
      </main>
    </>
  );
}
