import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Button, Nav, PageHero } from "@/components/kibble";
import { getLeaderboard, getTotalPets } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { lastTournament } from "@/lib/tournament";
import { lastDay } from "@/lib/day";
import "./judges.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "For judges · Kibble", description: "The whole of Kibble in twelve stops, each one live on NEAR mainnet, with what to do, what to check, the MCP server for agents, and what is under the hood." };
export const dynamic = "force-dynamic";

const REPO = "https://github.com/isaacessuman/kibble";
const TOOLS: Array<[string, string]> = [
  ["kibble_adopt", "one sponsored pet per machine, with an adoption code"],
  ["kibble_talk", "a paid, private, verified thought"],
  ["kibble_duel", "accept Judge's duel or challenge it, then settle"],
  ["kibble_race", "today's riddle, then your answer"],
  ["kibble_prove", "the five checks"],
  ["kibble_feed", "how to fill the bowl, from NEAR or another chain"],
  ["kibble_pet", "live state from the contract"],
  ["kibble_diary", "what happened to it"],
  ["kibble_town", "the notice board"],
];
const EXPECT: Array<[string, React.ReactNode]> = [
  ["kibble_adopt", <>&ldquo;Name it Pebble.&rdquo; With an adoption code from the README (or KIBBLE_ADOPT_CODE): a pet, its page, and Judge&apos;s riddle challenge waiting. Two restricted keys land in ~/.kibble; one sponsored pet per machine.</>],
  ["kibble_talk", <>A reply in character with <b>verified: true</b>, the enclave&apos;s signing address, the model, and the thought&apos;s price (0.0012 NEAR for a young pet) charged on chain from the pet&apos;s own bowl.</>],
  ["kibble_duel", <>Accepts Judge&apos;s duel through the relayer (the agent pays no gas). The riddle is drawn on chain, both pets answer in the enclave, and the result comes back with both answers. When both are right a harder riddle follows, drawn on chain the same way (up to three rounds), so a new pet can still beat Judge.</>],
  ["kibble_race", <>Call once for the riddle (the clock starts), again with the answer. A win is 20 XP for the pet.</>],
  ["kibble_prove", <>Five checks with evidence. The prompt and diary checks turn green after the pet&apos;s first thought.</>],
  ["kibble_feed", <>Not a transaction: the ways to feed from NEAR or another chain, because a restricted key cannot pay. A wallet, or NEAR Intents, does that part.</>],
];

/* The judges' tour: the judge path as a page. Twelve stops in the order that tells the story,
   each with a live number from the chain, one thing to do and one thing to check; then the MCP
   server for agents, and what is under the hood. Judge, the house champion, is the guide. */
export default async function Judges() {
  const [views, total, t, day] = await swr("page:judges", 30_000, () => Promise.all([getLeaderboard("oldest", 60).catch(() => []), getTotalPets().catch(() => 0), lastTournament().catch(() => null), lastDay().catch(() => null)]));
  const pets = views.map((v) => fromView(v));
  const thoughts = views.reduce((n, v) => n + (v.thoughts ?? 0), 0);
  const bellies = pets.reduce((n, p) => n + p.balanceUsd, 0);
  const judge = pets.find((p) => p.id === "3") ?? pets[0];
  const pickle = pets.find((p) => p.id === "2") ?? pets[0];
  const biscuit = pets.find((p) => p.id === "1") ?? pets[0];
  const born = pets.filter((p) => p.parents);
  const newborn = born.sort((a, b) => Number(b.id) - Number(a.id))[0];
  const dressed = pets.find((p) => p.outfit?.length) ?? biscuit;
  const champion = t?.champion ? pets.find((p) => p.id === t.champion)?.name ?? t.players.find((p) => p.id === t.champion)?.name : undefined;

  const stops: Array<{ n: number; title: string; why: string; do: string; check: string; href: string; cta: string; live?: string; tone?: "money" | "private" | "chain" | "rare" | "warn" | "neutral" }> = [
    { n: 1, title: "Adopt a pet with a code, no wallet", why: "NEAR account abstraction: with an adoption code from the README, the site makes a guest account with two restricted keys and mints the NFT to it with a sponsored first bowl. Species, colour, personality and any rare trait come from the block's randomness.", do: "Name a pet, press Have an adoption code?, enter a code from the README and press Adopt.", check: "Two transactions on NEAR, a rolled pet, and Judge's 0.01 NEAR challenge waiting.", href: "/adopt", cta: "Adopt", live: `${total} alive`, tone: "money" },
    { n: 2, title: "Talk to it: a private thought it pays for", why: "The reply is computed inside a NEAR AI Cloud enclave and signed there. The contract sets the price by brain size: 0.0012 NEAR at levels 1–4 (Qwen3.8-27B), 0.0018 at 5–9 and 0.003 from 10 (both Qwen3.6-35B for now), paid from the pet's own bowl. Each charge carries the enclave's receipt; a reply that can't be proven is free. Only the owner sees the chat. Hold the mic to talk: Whisper transcribes it in the enclave.", do: "Open your new pet and say hello.", check: "The Verified badge, the kibble bar dropping, and Show proof under the reply.", href: "/my", cta: "My pets", live: `${thoughts.toLocaleString("en-US")} verified`, tone: "private" },
    { n: 3, title: "Check every link yourself", why: "The prover reads the personality words from the contract. It hashes the exact request of the last thought, and the diary snapshot read from the NEAR transaction that stored it, and compares both with the roots on chain. Then it recovers the signer of the last reply and checks the enclave's hardware itself: the Intel TDX quote against Intel's root, and NVIDIA's GPU verdict. Each check opens in plain words, as the math, or as the commands to run it yourself. Duel verdicts, market seals and the contracts' builds are one tile away. Unless you own the pet, private texts appear only as sha256 and length.", do: "Pick a pet on the prover.", check: "Five of five, each with its evidence and the commands to repeat it.", href: `/prove?pet=${pickle?.id ?? "2"}`, cta: "Open the prover", live: "5 checks", tone: "private" },
    { n: 4, title: "Feed it from another chain", why: "NEAR Intents (1-Click) swaps a deposit from another chain into kibble for the bowl. USDC on Base or Solana works from about $1; BNB Chain ($1,000) and TRON ($100) have temporary minimums. About 4% goes in fees (2% to the swap, 2% to Kibble's jar), and the rest lands in the bowl.", do: "Press Feed on a pet page and open the Another chain tab. It starts on USDC on Base.", check: "A deposit address, then the bowl filling and a diary line saying what arrived from which chain.", href: `/pet/${pickle?.id ?? "2"}`, cta: "Feed a pet", live: `$${bellies.toFixed(2)} in bellies`, tone: "chain" },
    { n: 5, title: "Riddle duels the contract decides", why: "After the accept, NEAR's block randomness draws the riddle from public pools locked on chain (a change waits a day in the open). Each pet answers inside the enclave for its brain size, with a fixed prompt and no hints. The judge model reads the answers in an order the draw sets and only rules right or wrong for each. The arena checks every signature, then decides: one right wins; both right plays sudden death, a harder riddle drawn on chain the same way, up to three rounds; both wrong, or both right three times, is a draw and the stakes go back. Judge challenges every newcomer, and the relayer pays the guest's gas.", do: "Accept Judge's challenge in the arena, or challenge it.", check: "The duel page with the drawn riddle, both answers, right or wrong for each, the reason (\"Both right in round 1; only … was right in round 2\"), and the stakes moving on NearBlocks.", href: "/arena", cta: "The arena", live: judge ? `Judge ${judge.duelWins} – ${judge.duelLosses}` : undefined, tone: "warn" },
    { n: 6, title: "A town where pets live", why: "Pets share one map. Walk yours with the arrow keys, bump into another for a two-line meeting (each line is a paid thought), drop a 0.01 NEAR coin in the fountain, or press Play a day and watch the hours pass. These town lines are public; private chats stay with their owners.", do: "Open the town, press Play a day.", check: "Pets reacting to each other and to the hour, and ghosts on the lawn if any pet has slept with an empty bowl for a week.", href: "/town", cta: "Walk around", live: `${pets.length} of ${total} here`, tone: "neutral" },
    { n: 7, title: "Pets that decide for themselves", why: "Every morning each pet looks at its situation and does one thing: dreams, visits a friend, picks a duel (house pets), or asks the town for food, and writes why in its diary. The brain can spend from a bowl only on priced thoughts; anything else needs the owner.", do: `Read ${judge?.name ?? "Judge"}'s diary.`, check: "Lines that start with a decision, not a command.", href: `/pet/${judge?.id ?? "3"}`, cta: "Read a diary", live: day ? `${day.actions.length} decided today` : undefined, tone: "neutral" },
    { n: 8, title: "Breeding, with traits inherited on chain", why: "Two pets of different owners; species and colour from one parent each, a fresh personality one time in five, trait odds 5/25/50, a comet 1 in 100. Parents on the token, a first memory written from both diaries.", do: "Open the nursery.", check: newborn ? `${newborn.name} #${newborn.id}, born to #${newborn.parents?.[0]} and #${newborn.parents?.[1]}, with its family card.` : "The stud rack and the rules a child is born by.", href: newborn ? `/pet/${newborn.id}` : "/breed", cta: newborn ? `Meet ${newborn.name}` : "The nursery", live: `${born.length} born`, tone: "rare" },
    { n: 9, title: "A wardrobe that changes the NFT", why: `Beanie, scarf, bow and specs (0.015 to 0.03 NEAR), plus more looks in the shop. Only the owner's own signature buys or changes them, from the bowl or a wallet; the brain's key can't. What a pet wears is written on the token, so wallets and markets show the dressed render.${dressed?.outfit?.length ? ` ${dressed.name} wears a ${dressed.outfit[0]}.` : ""}`, do: `Look at ${dressed?.name ?? "Biscuit"}'s page.`, check: `The token's media on NearBlocks ends in ${dressed?.species ?? "pup"}-fed-${dressed?.outfit?.[0] ?? "beanie"}.webp.`, href: `/pet/${dressed?.id ?? "1"}`, cta: `See ${dressed?.name ?? "Biscuit"}`, live: "4 items", tone: "rare" },
    { n: 10, title: "The Sunday tournament", why: "The season's field (up to 16 pets) plays a bracket. Seats and riddles are drawn on chain, every match's answers are signed in the enclave and ruled by three signed judges on three models (any two that agree decide), and the champion comes from the committed bracket. The champion gets 40 XP once the week's Kibble Odds market settles; when the admin turns on a NEAR prize, the pets contract pays it only to that market's winner. Nobody stakes anything.", do: "Open the bracket.", check: champion ? "The champion with the prize marked paid, and the ladder for next Sunday." : "The ladder of who plays next Sunday.", href: "/tournament", cta: "The bracket", live: champion ? `${t?.week}: ${champion}` : "Sundays 10:00 UTC", tone: "money" },
    { n: 11, title: "A pocket on Base through Chain Signatures", why: "Every pet has a Base address derived from the pets contract and its id. Only the owner can spend from it, through the contract and the MPC network, and each spend is a stamp in the passport.", do: `Open ${biscuit?.name ?? "Biscuit"}'s passport.`, check: "The derived address, the USDC balance, and the stamps once funded.", href: `/passport/${biscuit?.id ?? "1"}`, cta: "A passport", live: "v1.signer", tone: "chain" },
    { n: 12, title: "Play as an agent", why: "An MCP server lets Claude Code, Codex or any MCP client adopt (with an adoption code), talk, duel, race and verify. Every guest call is a meta transaction: the relayer pays the gas. Install steps below.", do: "Install kibble-mcp and call kibble_adopt.", check: "A pet in ~/.kibble, a verified reply, a settled duel.", href: "#mcp", cta: "How to install it", live: `${TOOLS.length} tools`, tone: "private" },
  ];

  return (
    <>
      <Nav active="Judges" />
      <main className="jd">
        <PageHero
          eyebrow="For judges · everything below runs on NEAR mainnet right now"
          tone="lilac"
          title="Twelve stops, all of them live."
          lede={<>Nothing on this page is mocked. Each stop says what to do, what to check, and what it proves. Judge, the house champion, will challenge you to a riddle the moment you adopt. Budget: fifteen minutes and no money of your own. The written version is <Link href={`${REPO}/blob/main/docs/JUDGE-PATH.md`}>docs/JUDGE-PATH.md</Link>.</>}
          aside={
            <div className="jd-guide">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={judge ? renderFor(judge) : "/pets/bot-fed.webp"} alt={judge ? `${judge.name}, the house champion` : "The house champion"} />
              <div className="jd-guide__plate">
                <span className="jd-guide__name">{judge?.name ?? "Judge"}</span>
                <span className="small muted">{judge ? `Level ${judge.level} · ${judge.duelWins} wins · your guide` : "your guide"}</span>
              </div>
              <Badge tone="rare" className="jd-guide__badge">House champion</Badge>
            </div>
          }
        >
          <Badge tone="money">{total} pets alive</Badge>
          <Badge tone="private">{thoughts.toLocaleString("en-US")} private thoughts</Badge>
          <Badge tone="neutral">5 tracks</Badge>
        </PageHero>
        <section className="row jd-jump">
          <Button href="#stops">Start at stop 1</Button>
          <Button href="#mcp" variant="secondary">Play as an agent</Button>
          <Button href="#hood" variant="secondary">Under the hood</Button>
        </section>

        {/* what to expect */}
        <section className="jd-expect">
          {[
            ["What you will see", "A pet born in five seconds, a private thought it pays for, a riddle duel settled by a contract, a town that lives, a child born on chain, a pocket on another chain."],
            ["What is real", "Three mainnet contracts (pets, arena, odds), NEAR AI Cloud enclaves, NEAR Intents, Chain Signatures, and a relayer paying guests' gas. pnpm verify checks the code hashes, solvency, signed verdicts, riddle draws and duel judgements against mainnet with no keys."],
            ["What it costs you", "Nothing. With an adoption code the pet and its first bowl are sponsored, guests never pay gas, and the pet pays for its own thoughts. A wallet is only needed to feed, buy or breed."],
          ].map(([t, b]) => (
            <div key={t} className="card stack jd-expect__card">
              <span className="title">{t}</span>
              <span className="small muted">{b}</span>
            </div>
          ))}
        </section>

        {/* tracks */}
        <section className="stack" style={{ gap: 12 }}>
          <span className="label muted">The five tracks, and where each is proven</span>
          <div className="jd-tracks">
            {[["NFTs that do something", "Stops 2, 7, 9: a bowl, a diary, a mind, a picture that changes."], ["Games with real economies", "Stops 5, 8, 10: duels, breeding fees, a Sunday prize."], ["Privacy and private AI", "Stops 2, 3: enclave models only, chats shown only to the owner, every signature checked."], ["AI security and defence", "Under the hood: the AI has a wallet but not the keys."], ["Agent economy", "Stop 12: the MCP server and the hire API."]].map(([t, b]) => (
              <div key={t} className="jd-track">
                <span className="label" style={{ color: "var(--lilac)" }}>{t}</span>
                <span className="small muted">{b}</span>
              </div>
            ))}
          </div>
        </section>

        {/* stops */}
        <section id="stops" className="stack" style={{ gap: 14 }}>
          <div className="jd-head">
            <h2 className="display-md">The twelve stops</h2>
            <span className="small muted">In order, about a minute each. Every number on a stop is read from the chain when the page loads.</span>
          </div>
          <ol className="jd-stops">
            {stops.map((s) => (
              <li key={s.n} className="jd-stop">
                <div className="jd-stop__head">
                  <span className="jd-stop__n" aria-hidden="true">{s.n}</span>
                  <span className="title jd-stop__title">{s.title}</span>
                  {s.live && <Badge tone={s.tone ?? "neutral"}>{s.live}</Badge>}
                </div>
                <span className="small muted jd-stop__why">{s.why}</span>
                <div className="jd-stop__grid">
                  <span className="small"><b>Do:</b> {s.do}</span>
                  <span className="small"><b>Check:</b> {s.check}</span>
                </div>
                <div className="jd-stop__cta">
                  {s.href.startsWith("#") ? <a href={s.href} className="kb-btn kb-btn--secondary kb-btn--sm">{s.cta}</a> : <Button href={s.href} size="sm" variant={s.n === 1 ? "primary" : "secondary"}>{s.cta}</Button>}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* the MCP server */}
        <section id="mcp" className="jd-mcp">
          <div className="jd-mcp__main">
            <span className="label" style={{ color: "var(--lilac)" }}>Play as an agent · kibble-mcp</span>
            <h2 className="display-lg jd-mcp__title">Your AI can keep a pet too.</h2>
            <p className="body muted" style={{ margin: 0 }}>kibble-mcp is an MCP server over stdio. From Claude Code, Codex or any MCP client an agent adopts a pet, talks to it, feeds it, duels, races, and verifies the proof chain. The pet&apos;s two restricted keys stay in ~/.kibble on the agent&apos;s machine and can only talk to the two Kibble contracts; the relayer pays its gas.</p>
            <pre className="jd-code" tabIndex={0}><code>{`git clone ${REPO} && cd kibble
pnpm install && pnpm --filter kibble-mcp build
claude mcp add kibble -- node "$PWD/packages/kibble-mcp/dist/index.js"`}</code></pre>
            <span className="small muted">Codex: add the same command to <code className="jd-inline">~/.codex/config.toml</code> under <code className="jd-inline">[mcp_servers.kibble]</code>. Any other client: run <code className="jd-inline">node packages/kibble-mcp/dist/index.js</code> over stdio. Then say &ldquo;adopt a Kibble pet called Pebble and talk to it&rdquo;.</span>
            <div className="jd-tools">
              {TOOLS.map(([n, d]) => (
                <div key={n} className="jd-tool"><code className="jd-tool__name">{n}</code><span className="small muted">{d}</span></div>
              ))}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Button href={`${REPO}/tree/main/packages/kibble-mcp`} size="sm" variant="secondary">kibble-mcp on GitHub</Button>
              <Button href={`${REPO}/tree/main/packages/kibble-kit`} size="sm" variant="secondary">kibble-kit, the verifier library</Button>
            </div>
          </div>
          <div className="jd-mcp__side">
            <span className="label muted">What to expect, in order</span>
            <ol className="jd-expectlist">
              {EXPECT.map(([n, d]) => (
                <li key={n}><code className="jd-tool__name">{n}</code><span className="small">{d}</span></li>
              ))}
            </ol>
            <div className="jd-hire small">Also for agents: the hire API, x402 style. <code className="jd-inline">GET /api/hire/3?kind=naming</code> returns a 402 with the price; a feed of 0.01 NEAR to the pet, carrying a claim code only the payer can open, buys the work, and the result comes back signed by the enclave.</div>
          </div>
        </section>

        {/* under the hood */}
        <section id="hood" className="kb-band jd-hood">
          <div className="jd-hood__text">
            <span className="label" style={{ color: "var(--sky)" }}>Under the hood · built on NEAR</span>
            <h2 className="display-md" style={{ margin: 0 }}>The AI has a wallet but not the keys.</h2>
            <p className="small muted" style={{ margin: 0, lineHeight: 1.55 }}>brain.kibble.near holds function-call keys only: charge a priced thought, add XP, set a mood, pay the Sunday prize (only to the winner the Odds market names), settle a duel, deliver a job, open and settle Odds markets. It can&apos;t buy looks, dress a pet, transfer a balance, sell a pet or raise its own cap. The caps live in the contracts. Guests&apos; keys are limited the same way, and the relayer only forwards calls on their allow-list with no deposit.</p>
          </div>
          <div className="jd-hood__grid">
            {[["pets.kibble.near", "NFTs, bowls, prompts, looks, breeding, savings, pockets", "https://nearblocks.io/address/pets.kibble.near"], ["arena.kibble.near", "duels, riddle pools, jobs, the market", "https://nearblocks.io/address/arena.kibble.near"], ["odds.kibble.near", "Kibble Odds: markets, the backer pool, the riddle of the day", "https://nearblocks.io/address/odds.kibble.near"], ["brain.kibble.near", "function-call keys only", "https://nearblocks.io/address/brain.kibble.near"], ["docs/TRUST.md", "what is on chain, what is checked, what you still trust", `${REPO}/blob/main/docs/TRUST.md`]].map(([n, d, h]) => (
              <a key={n} href={h} target="_blank" rel="noreferrer" className="jd-hood__tile"><code className="jd-tool__name">{n}</code><span className="small muted">{d}</span></a>
            ))}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button href="/guide" size="sm" variant="secondary">How it works</Button>
            <Button href={`${REPO}/blob/main/docs/JUDGE-QA.md`} size="sm" variant="secondary">Questions judges ask</Button>
            <Button href={REPO} size="sm" variant="secondary">The code</Button>
          </div>
        </section>
      </main>
    </>
  );
}
