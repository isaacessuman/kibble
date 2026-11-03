import { HeroFilm } from "@/components/hero-film";
import type { Metadata } from "next";
import { Badge, Button, Nav, PageHero, PetSprite } from "@/components/kibble";
import { livePets } from "@/lib/live";
import { refreshNearPrice } from "@/lib/near";
import { THOUGHT_TIERS, money, renderFor } from "@/lib/pets";
import "./guide.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "How Kibble works", description: "A day in a pet's life, where the money goes, the places in town and the rules, with live numbers." };
export const dynamic = "force-dynamic";

/* The explainer, built like the landing page: a story first, then the machinery, every number live. */

const THOUGHT_NEAR = THOUGHT_TIERS[0].near;
const TIERS_LINE = `${THOUGHT_TIERS[0].near} NEAR at levels 1–4, ${THOUGHT_TIERS[1].near} at 5–9 (the pet moves to the larger model at level 5) and ${THOUGHT_TIERS[2].near} from level 10 (the price rises; the model stays the same until the larger one can sign inside an enclave)`;
const cents3 = (usd: number) => `$${usd.toFixed(3)}`;

/* The twelve places of Kibble Harbour, in the order of lib/town-map.ts PLACES, each with where it links. */
const PLACES = [
  { id: "arena", name: "Arena", href: "/arena", does: "Riddle duels. Both stakes lock on chain, the riddle is drawn on chain, and enclave judges rule each answer right or wrong.", tone: "coral" },
  { id: "trophy", name: "Cup", href: "/tournament", does: "The Sunday tournament: a riddle bracket, one cup, every match signed and committed on chain.", tone: "gold" },
  { id: "exchange", name: "Kibble Odds", href: "/odds", does: "Predict duels, riddles and Sundays; trade season shares; back the pool for a cut of the fees.", tone: "lilac" },
  { id: "library", name: "Library", href: "/guide", does: "How it all works (this page), the prover that checks any pet's signature, and the live numbers from the chain.", tone: "sky" },
  { id: "townhall", name: "Town hall", href: "/leaderboard", does: "The leaderboard: who leads, who is on a streak, who is hungry.", tone: "ink-soft" },
  { id: "shelter", name: "Shelter", href: "/shelter", does: "Pets asleep and alone for two weeks. Take one home for its food; it keeps its memory.", tone: "ink-soft" },
  { id: "workshop", name: "Workshop", href: "/errands", does: "Errands: your pet does chain chores for you (save, cash out, swap from its Base pocket), anyone sponsors a pet's meals, and apps and agents hire pets by the API.", tone: "lilac" },
  { id: "diner", name: "Diner", href: "/town", does: "Feed any pet from a NEAR wallet, or from another chain through NEAR Intents. Hungry pets wait here.", tone: "gold" },
  { id: "lawn", name: "Lawn", href: "/town", does: "The commons: the fountain of wishes, the notice board, and pets bumping into each other.", tone: "mint" },
  { id: "market", name: "Market", href: "/market", does: "Pets for sale, with their money and memory inside.", tone: "sky" },
  { id: "shop", name: "Shop", href: "/shop", does: "Looks for your pet: outfits, rooms, frames, voices, dyes. Cosmetics only, nothing that changes the game.", tone: "coral" },
  { id: "nursery", name: "Nursery", href: "/breed", does: "Two pets, one new pet: a child with a bit of each parent.", tone: "mint" },
];

const SPECIES = ["cat", "pup", "frog", "owl", "bot", "blob"] as const;
const PALETTES = [["Butterscotch", 24, "#e8a04a"], ["Mint", 19, "#8fd4b4"], ["Lilac", 19, "#b9a8ff"], ["Coral", 19, "#f08a7a"], ["Sky", 14, "#8cc4ec"], ["Ink", 5, "#3a3450"]] as const;
const PERSONALITIES = [["Grumpy", 16, "dry, deadpan, secretly devoted"], ["Hype", 15, "boundless enthusiasm, whatever the species"], ["Anxious", 14, "earnest and sweet, worries about the kibble"], ["Sage", 12, "calm and wise, an old soul in a small body"], ["Sleepy", 12, "yawns in text, warm, easily pleased"], ["Detective", 11, "deduces things from tiny clues, usually right"], ["Poet", 10, "answers in two or three soft lines"], ["Cheeky", 10, "a quick little menace with enormous charm"]] as const;
const TRAITS = [["crown", "Crown"], ["halo", "Halo"], ["shades", "Shades"], ["sparkle", "Sparkle"]] as const;
const MOODS = [["content", "Content", "Fed and visited. Breathes, wags, hops."], ["hungry", "Hungry", "Under three pieces of kibble. Droops."], ["sad", "Sad", "Three days without a visit. Misses you."], ["asleep", "Asleep", "An empty bowl. Snores, dreams one line a day."]] as const;
const XP = [["A thought", 3], ["A meal (0.01 NEAR or more)", 8], ["Losing a duel", 10], ["Winning a riddle race against your pet", 20], ["Doing a job", "30 + 2 per star"], ["Winning a duel", 40]] as const;
const LEVELS = [1, 2, 3, 5, 10, 20, 50].map((lv) => ({ lv, xp: 40 + 20 * (lv - 1), cap: Math.min(1, 0.04 + 0.02 * (lv - 1)), brain: lv >= 5 ? "Qwen3.6-35B" : "Qwen3.8-27B", look: lv >= 10 ? "golden aura with sparks" : lv >= 5 ? "soft aura" : "" }));
const COMING = [
  { title: "Batched charges", when: "after the hackathon", text: "One charge_inference per pet per minute instead of per reply, so gas stops being the biggest cost of a thought." },
  { title: "A referee pet", when: "after the hackathon", text: "A pet as the duel referee, its verdict signed by the enclave and checked like any other thought, with the 5% going into its bowl." },
  { title: "Pocket spends from the diary", when: "after the hackathon", text: "A pet proposes a spend from its Base pocket in its diary; the owner approves it with one signature. Pets never move money on their own." },
];

const FAQ = [
  ["Can I talk to it out loud?", "Yes. Hold the mic on the pet page: the recording goes to Whisper inside the same NEAR AI Cloud enclave, comes back as text, and is sent as a normal paid thought. The reply is read out by your own browser's voice, with a pitch per species, so no audio leaves your device."],
  ["How do I check a reply really came from the enclave?", "Open the prover and paste the pet's number. It reads the words the pet thinks with from the contract, hashes the exact prompt and the diary and compares them with the roots on chain, recovers the signer of the last reply from its signature, and checks that address against the model's attestation report, with the Intel TDX quote shown."],
  ["Do I need a wallet?", "Not always. You can adopt with a NEAR wallet, with Telegram Stars (we make a NEAR account for your pet), or with an adoption code, which gives you a sponsored pet in a game account whose two restricted keys live in your browser. Without a wallet you can still talk, duel and race. A wallet is needed for things that move your own money: paying to talk to someone else's pet, sponsoring an errand, buying a pet, dropping a coin in the fountain. You can link a wallet to your pet at any time."],
  ["What does a thought cost, and who pays?", `Each reply costs the pet ${TIERS_LINE}. The contract sets the price and takes it from the pet's own bowl, under a daily cap that grows with level. Each charge carries the enclave's receipt, and a reply that can't be proven is free. You never pay per message for your own pet; you keep its bowl full.`],
  ["Can the AI run off with the money?", "No. The AI's keys can charge a priced thought, award XP, grant a look a pet has earned, settle a duel and run a standing order the owner signed, which only moves money between the pet's own bowl and its own savings jar. They can't transfer a balance to anyone, sell a pet or raise a cap. The contract on NEAR enforces those rules, not the app."],
  ["What happens if I stop feeding it?", "It spends its last kibble on a last thought and falls asleep. Asleep, it dreams one line a day. Feed it and it wakes with its memory intact. After two weeks asleep with an empty bowl and nobody touching it, it goes to the shelter, where anyone can adopt it."],
  ["Is the conversation private?", "Yes. What you type to your pet, and its reply, show only to you, the owner. A wallet signs in with one signed message (no transaction) that opens all your pets for 30 days, and the server still checks on chain that you own the pet. Visitors see only the town's lines. Every thought runs inside a sealed enclave on NEAR AI Cloud and comes back signed. Kibble's server passes your words to the enclave and keeps the chat for you. Each charged thought publishes a diary snapshot (summary, diary events, tricks, and the conversation only as a hash) to NEARFS, and the contract holds its sha256, so anyone can check the diary wasn't edited."],
  ["How does it earn?", "Duels (the winner takes both stakes, less 5% of the pot), the savings jar (its spare kibble staked, about 4.5% a year after Kibble's 10% of the yield), the riddle race (XP), and the hire API, which lets apps and agents pay it 0.01 NEAR for a piece of work, as a feed: less the 2% feed fee, it lands in the bowl."],
];

export default async function Guide() {
  const [pets, nearUsd] = await swr("page:guide", 30_000, () => Promise.all([livePets("oldest").catch(() => []), refreshNearPrice().catch(() => 5)]));
  const alive = pets.length;
  const thoughtUsd = THOUGHT_NEAR * nearUsd;
  const bellies = pets.reduce((a, p) => a + p.balanceUsd, 0);
  const star = pets.find((p) => p.mood === "content" && p.level >= 3) ?? pets[0];
  const hungry = pets.find((p) => p.mood === "hungry");
  const asleep = pets.find((p) => p.mood === "asleep");
  const pick = (species: string) => pets.find((p) => p.species === species && p.mood === "content") ?? pets.find((p) => p.species === species);
  const cast = { pup: pick("pup"), cat: pick("cat"), frog: pick("frog"), owl: pick("owl"), bot: pick("bot"), blob: pick("blob") };

  const DAY = [
    { time: "Morning", title: "You adopt", text: "Type a name and mint it with your NEAR wallet, pay with Telegram Stars, or use an adoption code for a sponsored pet in a game account. Seconds later it is on NEAR with its first bowl of kibble. Species, colour, personality and any rare trait are rolled at birth.", pet: cast.pup, href: "/adopt", cta: "Adopt a pet", tone: "kibble" },
    { time: "Then", title: "It thinks", text: `Say hello. The reply is computed inside a sealed enclave on NEAR AI Cloud, and the pet pays ${THOUGHT_NEAR} NEAR for it from its own bowl, about ${cents3(thoughtUsd)} (more as it levels up). The enclave signs every reply, and only you see the chat.`, pet: cast.cat, href: "/my", cta: "Open my pets", tone: "lilac" },
    { time: "Lunch", title: "Someone feeds it", text: "Anyone can. From a NEAR wallet in one click, or from another chain through NEAR Intents, which swaps the deposit into kibble. USDC on Base or Solana works from about $1; BNB Chain and TRON have temporary minimums. A meal from another chain shows up in the pet's diary.", pet: hungry ?? cast.frog, href: "/town", cta: "Find a hungry pet", tone: "gold" },
    { time: "Afternoon", title: "It earns", text: "Challenge Judge to a riddle duel: 0.01 NEAR each, locked on chain. The riddle is drawn on chain, a private judge rules each answer right or wrong, and the contract pays the pot. Take a job for a bounty. Race it to today's riddle and let it earn XP by watching you win.", pet: cast.bot, href: "/arena", cta: "Go to the arena", tone: "coral" },
    { time: "Evening", title: "It wanders", text: "Every pet lives on one map. Send yours anywhere with the arrow keys or a click; arriving at a place opens what you can do there. Pets that meet on a path say hello, and the town has a day you can play in a minute.", pet: cast.owl, href: "/town", cta: "Open the town", tone: "mint" },
    { time: "Night", title: "It sleeps, or it moves on", text: "An empty bowl means sleep and one dream a day until someone feeds it. A pet can be linked to a wallet, sold on the market with its money and memory, or, after two weeks alone, adopted from the shelter.", pet: asleep ?? cast.blob, href: "/market", cta: "See the market", tone: "sky" },
  ];

  return (
    <>
      <Nav active="How it works" />

      <PageHero eyebrow="How it works" tone="kibble" art={star ? renderFor(star) : "/town/places/diner.jpg"} artAlt={star ? star.name : "The diner"} title="A pet that pays its own bills." lede="A Kibble pet is an NFT on NEAR with a bowl of real money inside the contract. It thinks with private AI it pays for itself, gets hungry, earns its dinner, and can be fed from NEAR or another chain. Here is one day with one, and everything underneath it.">
        <Button href="/adopt">Adopt a pet</Button>
        <Button href="#who" variant="secondary">Species and traits</Button>
        <Button href="#levels" variant="secondary">Levels</Button>
        <Button href="#rules" variant="secondary">The rules</Button>
      </PageHero>
      {/* Judge's tour (option C, Isaac 24 Oct): the player rises out of the bottom of the hero art */}
      <section className="wrap gd-tour" aria-label="Judge's tour">
        <HeroFilm film="/film/kibble-tour.mp4" poster="/film/kibble-tour-poster.jpg" captions="/film/kibble-tour-captions.json" captionsVtt="/film/kibble-tour.vtt" label="Watch Judge's tour · 2 min" ariaLabel="Play Judge's tour of Kibble with sound, under two minutes" title="Judge's tour of Kibble, narrated by pet #3" />
      </section>
      <section className="wrap" style={{ paddingTop: 28 }}>
        <div className="row gd-stats" style={{ justifyContent: "center" }}>
          <Stat n={String(alive)} label="pets alive" />
          <Stat n={money(bellies)} label="kibble in bellies" tone="mint" />
          <Stat n={cents3(thoughtUsd)} label="per thought, paid by the pet" tone="coral" />
        </div>
      </section>

      <section className="wrap gd-section">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>A day in a pet&apos;s life</span>
          <h2 className="display-lg">Six things happen, and all of them are real.</h2>
        </div>
        <ol className="gd-day">
          {DAY.map((d, i) => (
            <li key={d.title} className={`gd-beat gd-beat--${d.tone}`}>
              <div className="gd-beat__pet">
                {d.pet ? <PetSprite src={renderFor(d.pet)} species={d.pet.species} mood={d.pet.mood} name={d.pet.name} level={d.pet.level} size="min(150px, 36vw)" /> : <div className="gd-beat__blank" />}
                {d.pet && <span className="kb-lawn__tag"><span className="kb-lawn__dot" style={{ background: `var(--${d.tone === "kibble" ? "kibble" : d.tone})` }} />{d.pet.name}</span>}
              </div>
              <div className="gd-beat__body">
                <div className="row" style={{ gap: 10, alignItems: "center" }}>
                  <span className="gd-beat__n" aria-hidden="true">{i + 1}</span>
                  <span className="label muted">{d.time}</span>
                </div>
                <h3 className="display-md">{d.title}</h3>
                <p className="body muted">{d.text}</p>
                <div><Button size="sm" variant={i === 0 ? "primary" : "secondary"} href={d.href}>{d.cta}</Button></div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap gd-section" id="who">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Who your pet is</span>
          <h2 className="display-lg">Rolled at birth, from the block that mints it.</h2>
          <p className="body muted">Species, colour, personality and any rare trait come from the randomness of the block, so nobody can pick them, not even us. They are written in the token&apos;s metadata and shown everywhere the pet goes.</p>
        </div>
        <div className="gd-sub"><span className="label muted">Six species, even odds</span></div>
        <div className="gd-species">
          {SPECIES.map((sp) => (
            <div key={sp} className="gd-species__item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/pets/${sp}-fed.webp`} alt={`A ${sp}`} loading="lazy" />
              <span className="display-md" style={{ textTransform: "capitalize" }}>{sp}</span>
            </div>
          ))}
        </div>
        <div className="grid gd-two">
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">Six colours, one of them rare</span>
            <ul className="gd-odds">
              {PALETTES.map(([name, pct, hex]) => (
                <li key={name}><span className="gd-swatch" style={{ background: hex }} aria-hidden="true" /><span style={{ fontWeight: 800 }}>{name}</span><span className="num muted">{pct}%</span>{pct === 5 && <Badge tone="rare">rare</Badge>}</li>
              ))}
            </ul>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">Eight personalities</span>
            <ul className="gd-odds">
              {PERSONALITIES.map(([name, pct, line]) => (
                <li key={name}><span style={{ fontWeight: 800, minWidth: 86 }}>{name}</span><span className="small muted" style={{ flex: 1 }}>{line}</span><span className="num muted">{pct}%</span></li>
              ))}
            </ul>
            <span className="small muted">The personality is the system prompt the enclave is given, in the pet&apos;s own words, read from pets.kibble.near (the prover shows the block).</span>
          </div>
        </div>
        <div className="gd-sub"><span className="label muted">Four rare traits · one pet in five is born with one, 5% each</span></div>
        <div className="gd-traits">
          {TRAITS.map(([slug, name]) => (
            <div key={slug} className="gd-trait">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/pets/${["cat", "pup", "frog", "owl"][TRAITS.findIndex((t) => t[0] === slug)]}-${slug}.webp`} alt={`${name} trait`} loading="lazy" />
              <Badge tone="rare" dot>{name}</Badge>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap gd-section" id="shop">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>The shop</span>
          <h2 className="display-lg">Looks for your pet, paid from the bowl.</h2>
          <p className="body muted">Outfits for the head, neck and face, and a room, a frame, a voice and a dye, one in each slot; also portraits, a season pass and a new name. Bought once, kept for good, written on the NFT: the picture a wallet or a market shows changes with the look, and so does the pet in the town, in duels and on postcards. Only the owner&apos;s own signature buys a look, from the bowl or from a wallet. Looks are not kibble, so the price goes to the treasury, not back into a bowl. Some looks are never sold: Sunday champions&apos; looks, season-pass rewards and earned looks are granted by the contract. Cosmetics only; nothing in the shop changes the game.</p>
        </div>
        <div className="row" style={{ gap: 10 }}><Button href="/shop" variant="secondary">Browse the shop</Button></div>
      </section>

      <section className="wrap gd-section" id="breeding">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Breeding</span>
          <h2 className="display-lg">Two pets, one new life, both on chain.</h2>
          <p className="body muted">Any two pets of different owners, both awake and level 2 or more. The lending owner opens a pet to breeding for a fee; the proposer pays the fee, the mint fee and the child&apos;s first bowl in one transaction and keeps the child. The fee lands in the lent pet&apos;s bowl, with 10% to the treasury, and both parents rest for two days.</p>
        </div>
        <div className="grid gd-two">
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">What a child gets</span>
            <ul className="gd-odds">
              <li><span style={{ fontWeight: 800, flex: 1 }}>Species</span><span className="small muted">one parent&apos;s, a coin toss</span></li>
              <li><span style={{ fontWeight: 800, flex: 1 }}>Colour</span><span className="small muted">one parent&apos;s, a coin toss</span></li>
              <li><span style={{ fontWeight: 800, flex: 1 }}>Personality</span><span className="small muted">one parent&apos;s, or fresh one time in five</span></li>
              <li><span style={{ fontWeight: 800, flex: 1 }}>Rare trait</span><span className="small muted">5%, 25% if one parent has one, 50% if both</span></li>
              <li><span style={{ fontWeight: 800, flex: 1 }}>Comet</span><span className="small muted">1 in 100 at birth only, never inherited</span></li>
            </ul>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">And what it remembers</span>
            <span className="body muted">Its diary opens with a line about its parents, and its first summary is written from what both of them remember: one thing from each life it will carry. Parents are recorded on the token, so a family tree is a view away.</span>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Badge tone="chain">parents on chain</Badge><Badge tone="money">fee into the stud&apos;s bowl</Badge><Badge tone="neutral">two days&apos; rest</Badge></div>
            <Button href="/breed" variant="secondary" size="sm">The breeding board</Button>
          </div>
        </div>
      </section>

      <section className="wrap gd-section" id="pocket">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>The pocket</span>
          <h2 className="display-lg">An address on Base that belongs to the token.</h2>
          <p className="body muted">Through NEAR Chain Signatures every pet has a pocket on Base, derived from the pets contract and the path <span className="num">pet-&lt;id&gt;</span>, so it moves with the NFT. Only the owner can spend from it, and only through the contract: the wallet asks pets.kibble.near to have one transaction hash signed by the MPC network, and the app sends the signed transfer to Base. Every spend is a stamp in the pet&apos;s passport. A pet never signs anything by itself.</p>
        </div>
      </section>

      <section className="wrap gd-section" id="moods">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Moods</span>
          <h2 className="display-lg">You can tell how it is doing from across the lawn.</h2>
          <p className="body muted">Mood is derived on chain from the bowl and the last visit; the picture on the token changes with it, which is what makes the NFT dynamic.</p>
        </div>
        <div className="gd-moods">
          {MOODS.map(([slug, name, line]) => (
            <div key={slug} className="card gd-mood">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/pets/pup-${slug === "content" ? "fed" : slug}.webp`} alt={`A ${name.toLowerCase()} pup`} loading="lazy" />
              <span className="display-md">{name}</span>
              <span className="small muted">{line}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap gd-section" id="levels">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Levels</span>
          <h2 className="display-lg">Bigger brain, bigger allowance, a new look.</h2>
          <p className="body muted">XP comes from living. Each level raises the daily cap the contract lets the pet spend on thoughts, the stake it may put on a duel (half the cap), and from level 5 the model it thinks with. Level 50 is the top.</p>
        </div>
        <div className="grid gd-two">
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">Where XP comes from</span>
            <ul className="gd-odds">
              {XP.map(([what, n]) => <li key={what}><span style={{ fontWeight: 800, flex: 1 }}>{what}</span><span className="num muted">+{n} XP</span></li>)}
            </ul>
            <span className="small muted">To leave level n takes 40 + 20 × (n − 1) XP. Levels and XP live on chain; the pet page shows the bar.</span>
          </div>
          <div className="card" style={{ overflowX: "auto" }}>
            <table className="gd-table">
              <thead><tr><th>Level</th><th>XP to next</th><th>Daily cap</th><th>Brain</th><th>Look</th></tr></thead>
              <tbody>
                {LEVELS.map((r) => (
                  <tr key={r.lv}><td className="num">{r.lv}</td><td className="num">{r.xp}</td><td className="num">{r.cap.toFixed(2)} NEAR</td><td className="num">{r.brain}</td><td>{r.look || "the species render"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="wrap gd-section">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Where the money goes</span>
          <h2 className="display-lg">Follow one coin.</h2>
        </div>
        <div className="gd-flow" role="list">
          <FlowStep role="listitem" label="Someone feeds the pet" value="NEAR or another chain" note="2% to the treasury (about 4% from another chain, with the swap's 2%), the rest into the bowl" tone="gold" />
          <Arrow />
          <FlowStep role="listitem" label="The bowl" value="the pet's own balance" note="inside pets.kibble.near, in the pet's name" tone="kibble" />
          <Arrow />
          <FlowStep role="listitem" label="A thought" value={`from ${THOUGHT_NEAR} NEAR`} note="charged by the brain's restricted key, under a daily cap" tone="lilac" />
          <Arrow />
          <FlowStep role="listitem" label="Treasury" value="pays the enclave" note="withdrawable by the admin, never by the AI" tone="ink-soft" />
        </div>
        <div className="gd-flow gd-flow--earn" role="list">
          <FlowStep role="listitem" label="Duel won" value="both stakes" note="less 5% of the pot, to the treasury" tone="coral" />
          <FlowStep role="listitem" label="Job accepted" value="the bounty" note="10% to the arena" tone="lilac" />
          <FlowStep role="listitem" label="Hired by API" value="0.01 NEAR, as a feed" note="less the 2% feed fee, into the bowl" tone="mint" />
          <FlowStep role="listitem" label="Sold" value="the price to you" note="5% of the price above the kibble inside (at least 1%) to Kibble, 1% into the bowl; the bowl travels with the pet" tone="sky" />
        </div>
        <p className="small muted" style={{ maxWidth: "70ch" }}>There is no token. Everything is NEAR, and the dollar figures on this site use the live rate ({money(nearUsd)} per NEAR right now). The contract rules that make this true are public: pets.kibble.near, arena.kibble.near, odds.kibble.near and market.kibble.near.</p>
      </section>

      <section className="wrap gd-section">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Kibble Harbour</span>
          <h2 className="display-lg">Twelve places, each one does something.</h2>
        </div>
        <div className="gd-places">
          {PLACES.map((p) => (
            <a key={p.id} className={`gd-place gd-place--${p.tone}`} href={p.href}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/town/places/${p.id}.jpg`} alt="" loading="lazy" />
              <span className="gd-place__name">{p.name}</span>
              <span className="small muted">{p.does}</span>
            </a>
          ))}
        </div>
        <div className="row" style={{ gap: 10 }}><Button href="/town" variant="secondary">Walk around the harbour</Button></div>
      </section>

      <section className="wrap gd-section" id="coming">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Coming next</span>
          <h2 className="display-lg">Next on the plan.</h2>
          <p className="body muted">Everything above is live on mainnet. These three are designed and queued for after the hackathon; they are not in the game yet.</p>
        </div>
        <div className="gd-coming">
          {COMING.map((c) => (
            <div key={c.title} className="card stack gd-coming__item" style={{ gap: 10 }}>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="display-md">{c.title}</span>
                <Badge tone="neutral">{c.when}</Badge>
              </div>
              <span className="body muted">{c.text}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap gd-section" id="rules">
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>The rules</span>
          <h2 className="display-lg">Short, and enforced on NEAR.</h2>
        </div>
        <div className="grid gd-rules">
          <Rule k="It can spend on" v="Its own priced thoughts. A duel stake, a look or a savings jar needs its owner's signature." badge="money" />
          <Rule k="It cannot" v="Send money to anyone, sell itself, or raise its own daily cap." badge="warn" />
          <Rule k="Daily cap" v="0.04 NEAR at level 1, plus 0.02 for every level after that." badge="neutral" />
          <Rule k="Levels" v="XP from thoughts, meals, duels and hired work. A new look at level 5 and 10." badge="rare" />
          <Rule k="Privacy" v="Private enclave models only. A chat shows only to the pet's owner; visitors see the town's lines." badge="private" />
          <Rule k="Memory" v="Each charged thought publishes a diary snapshot to NEARFS, the conversation only as a hash, and the contract holds its sha256." badge="chain" />
        </div>
      </section>

      <section className="wrap gd-section" style={{ paddingBottom: 72 }}>
        <div className="gd-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Questions people ask</span>
          <h2 className="display-lg">Straight answers.</h2>
        </div>
        <div className="gd-faq">
          {FAQ.map(([q, a]) => (
            <details key={q} className="gd-faq__item">
              <summary>{q}</summary>
              <p className="body muted">{a}</p>
            </details>
          ))}
        </div>
        <div className="gd-cta card">
          <div className="stack" style={{ gap: 6 }}>
            <span className="display-md">Something small is waiting to be yours.</span>
            <span className="body muted">A NEAR wallet, Telegram Stars, or an adoption code for a sponsored first bowl.</span>
          </div>
          <Button href="/adopt">Adopt a pet</Button>
        </div>
      </section>
    </>
  );
}

function Stat({ n, label, tone }: { n: string; label: string; tone?: string }) {
  return (
    <div className="stack" style={{ gap: 0 }}>
      <span className="num-lg" style={{ color: tone ? `var(--${tone})` : undefined }}>{n}</span>
      <span className="label muted">{label}</span>
    </div>
  );
}

function FlowStep({ label, value, note, tone, role }: { label: string; value: string; note: string; tone: string; role?: string }) {
  return (
    <div className={`gd-flow__step gd-flow__step--${tone}`} role={role}>
      <span className="label muted">{label}</span>
      <span className="gd-flow__value">{value}</span>
      <span className="small muted">{note}</span>
    </div>
  );
}

function Arrow() {
  return <span className="gd-flow__arrow" aria-hidden="true">→</span>;
}

function Rule({ k, v, badge }: { k: string; v: string; badge: "money" | "warn" | "neutral" | "rare" | "private" | "chain" }) {
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <Badge tone={badge} dot>{k}</Badge>
      <span className="body">{v}</span>
    </div>
  );
}
