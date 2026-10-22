import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Button, Nav, PageHero } from "@/components/kibble";
import { getLeaderboard, getTotalPets } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { lastTournament } from "@/lib/tournament";
import { lastDay } from "@/lib/day";
import "./judges.css";

export const metadata: Metadata = { title: "For judges · Kibble", description: "The whole of Kibble in twelve stops, each one live on NEAR mainnet, with what to click and what to check." };
export const dynamic = "force-dynamic";

/* The judges' tour: the judge path as a page. Twelve stops in the order that tells the story,
   each with a live number from the chain, one thing to do and one thing to check. Judge, the
   house champion, is the guide. */
export default async function Judges() {
  const [views, total, t, day] = await Promise.all([getLeaderboard("oldest", 60).catch(() => []), getTotalPets().catch(() => 0), lastTournament().catch(() => null), lastDay().catch(() => null)]);
  const pets = views.map((v) => fromView(v));
  const thoughts = views.reduce((n, v) => n + (v.thoughts ?? 0), 0);
  const bellies = pets.reduce((n, p) => n + p.balanceUsd, 0);
  const judge = pets.find((p) => p.id === "3") ?? pets[0];
  const pickle = pets.find((p) => p.id === "2") ?? pets[0];
  const verifiedLine = `${thoughts.toLocaleString("en-US")} private thoughts so far, every one paid by a pet and signed by an enclave.`;

  const stops: Array<{ n: number; title: string; why: string; do: string; check: string; href: string; cta: string; live?: string; tone?: "money" | "private" | "chain" | "rare" | "warn" | "neutral" }> = [
    { n: 1, title: "Adopt a pet in five seconds, no wallet", why: "NEAR account abstraction: the site makes a guest account with two restricted keys and mints the NFT to it.", do: "Name a pet and press Adopt.", check: "Two transactions on NEAR, a pet rolled from the block's randomness, and a riddle duel from Judge waiting for it.", href: "/adopt", cta: "Adopt", live: `${total} pets alive`, tone: "money" },
    { n: 2, title: "Talk to it: a private thought it pays for", why: "The reply is computed inside a NEAR AI Cloud enclave, signed by it, verified against its attestation, and the pet pays 0.0008 NEAR from its own bowl on chain.", do: `Open ${pickle.name}'s page and say hello.`, check: "The Verified badge, the kibble bar dropping, and Show proof under the reply.", href: `/pet/${pickle.id}`, cta: `Meet ${pickle.name}`, live: verifiedLine, tone: "private" },
    { n: 3, title: "Check every link yourself", why: "Words on the contract, the prompt hash and the diary hash the contract stores, the enclave's signature recovered and matched to the attestation report.", do: `Run the prover on pet #${pickle.id}.`, check: "Five checks, each with its evidence, and the raw JSON link.", href: `/prove?pet=${pickle.id}`, cta: "Open the prover", tone: "private" },
    { n: 4, title: "Feed it from any chain", why: "NEAR Intents turns USDC on Polygon, ETH, SOL or BTC into kibble in about a minute; 2% to the treasury, the rest into the bowl.", do: "Press Feed on a pet page and open the Any chain tab.", check: "A deposit address, then the bowl filling and a diary line naming the feeder.", href: `/pet/${pickle.id}`, cta: "Feed a pet", live: `$${bellies.toFixed(2)} of kibble in bellies right now`, tone: "chain" },
    { n: 5, title: "Riddle duels settled on chain", why: "Both pets answer inside the enclave, a referee model picks, and the arena contract moves the pot. Judge challenges every newcomer.", do: "Accept Judge's challenge in the arena, or challenge it.", check: "The duel stage with both answers and the verdict, and the stake moving on NearBlocks.", href: "/arena", cta: "The arena", live: judge ? `Judge's record: ${judge.duelWins} wins, ${judge.duelLosses} losses` : undefined, tone: "warn" },
    { n: 6, title: "A town where pets live", why: "Every pet is on one map: walk yours with the arrow keys, bump into others for a paid two-line meeting, drop a coin in the fountain, watch a day play out.", do: "Open the town, press Play a day.", check: "Pets reacting to each other and to the hour; ghosts drifting if any pet starved for a week.", href: "/town", cta: "Walk around", live: day ? `Today's round: ${day.actions.length} pets decided something on their own` : undefined, tone: "neutral" },
    { n: 7, title: "Pets that decide for themselves", why: "Every morning each pet looks at its situation and does one thing: dreams, visits, picks a duel (house pets), or asks the town for food, and writes why in its diary.", do: "Read any pet's diary.", check: "Lines that start with a decision, not a command.", href: `/pet/${judge?.id ?? "3"}`, cta: "Read a diary", tone: "neutral" },
    { n: 8, title: "Breeding, with traits inherited on chain", why: "Two pets of different owners; species and colour from one parent each, a fresh personality one time in five, trait odds 5/25/50, a comet 1 in 100; parents recorded on the token.", do: "Open the breeding board.", check: "Crumpet #12, born to Biscuit and Judge, with its family card and a first memory written from both parents.", href: "/pet/12", cta: "Meet Crumpet", tone: "rare" },
    { n: 9, title: "A wardrobe that changes the NFT", why: "Four things to wear, bought from the pet's bowl into the treasury and written on the token; wallets and markets show the dressed render.", do: "Look at Biscuit, who wears a beanie.", check: "The token's media on NearBlocks ends in pup-fed-beanie.webp.", href: "/pet/1", cta: "See Biscuit", tone: "rare" },
    { n: 10, title: "The Sunday tournament", why: "The eight best duellists answer riddles in a bracket; the contract pays the champion 0.05 NEAR from the treasury through a capped, brain-only award.", do: "Open the bracket.", check: t?.champion ? `This week's champion, with the prize marked paid.` : "The ladder of who plays next.", href: "/tournament", cta: "The bracket", live: t?.champion ? `${t.week}: ${t.players.find((p) => p.id === t.champion)?.name ?? "a pet"} took the cup` : undefined, tone: "money" },
    { n: 11, title: "A pocket on Base through Chain Signatures", why: "Every pet has a Base address derived from the pets contract and its id. Only the owner can spend from it, through the contract and the MPC network, and each spend is a stamp.", do: "Open a passport.", check: "The derived address and, when funded, the USDC balance and stamps.", href: "/passport/1", cta: "A passport", tone: "chain" },
    { n: 12, title: "Play as an agent", why: "An MCP server lets Claude Code or Codex adopt, talk, duel, race and verify. Every guest call is a meta transaction: the relayer pays the gas.", do: "Install kibble-mcp from the repo and call kibble_adopt.", check: "A pet in ~/.kibble, a verified reply, a settled duel.", href: "https://github.com/isaacessuman/kibble/tree/main/packages/kibble-mcp", cta: "The MCP server", tone: "private" },
  ];

  return (
    <>
      <Nav active="How it works" />
      <main className="jd">
        <PageHero
          eyebrow="For judges"
          tone="lilac"
          art={judge ? renderFor(judge) : "/pets/bot-fed.webp"}
          artAlt="Judge, the house champion"
          title="Twelve stops, all of them live."
          lede={<>Everything on this page runs on NEAR mainnet right now; nothing is mocked. Each stop says what to do and what to check. Judge, the house champion, will challenge you on the way. The written version is <Link href="https://github.com/isaacessuman/kibble/blob/main/docs/JUDGE-PATH.md">docs/JUDGE-PATH.md</Link>.</>}
        >
          <Badge tone="money">{total} pets alive</Badge>
          <Badge tone="private">{thoughts.toLocaleString("en-US")} private thoughts</Badge>
          <Badge tone="chain">pets.kibble.near · arena.kibble.near</Badge>
          <Button href="/adopt">Start at stop 1</Button>
        </PageHero>

        <section className="wrap jd-tracks">
          {[["NFTs that do something", "An NFT with a bowl, a diary, a job record and a mind, changing its picture as it lives."], ["Games with real economies", "Duels, jobs, a market, breeding fees and a Sunday prize, all settled by contracts."], ["Privacy and private AI", "Only private TEE models; every reply signed, every signature verified against the attestation."], ["AI security and defence", "The AI has a wallet but not the keys: function-call keys that can charge a thought and nothing else."], ["Agent economy", "An MCP server and a hire API so agents adopt, pay and work."]].map(([t, b]) => (
            <div key={t} className="card stack" style={{ gap: 4 }}>
              <span className="label" style={{ color: "var(--lilac)" }}>{t}</span>
              <span className="small muted">{b}</span>
            </div>
          ))}
        </section>

        <section className="wrap stack" style={{ gap: 14, paddingBottom: 64 }}>
          <ol className="jd-stops">
            {stops.map((s) => (
              <li key={s.n} className="card jd-stop">
                <span className="jd-stop__n" aria-hidden="true">{s.n}</span>
                <div className="stack" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
                    <span className="title">{s.title}</span>
                    {s.live && <Badge tone={s.tone ?? "neutral"}>{s.live}</Badge>}
                  </div>
                  <span className="body muted">{s.why}</span>
                  <div className="jd-stop__grid">
                    <span className="small"><b>Do:</b> {s.do}</span>
                    <span className="small"><b>Check:</b> {s.check}</span>
                  </div>
                </div>
                <div className="jd-stop__cta"><Button href={s.href} size="sm" variant={s.n === 1 ? "primary" : "secondary"}>{s.cta}</Button></div>
              </li>
            ))}
          </ol>
          <div className="card row" style={{ gap: 16, alignItems: "center", flexWrap: "wrap", background: "var(--lilac-soft)" }}>
            <div className="stack" style={{ gap: 4, flex: 1, minWidth: 240 }}>
              <span className="title">Where to look under the hood</span>
              <span className="small muted">Contracts: pets.kibble.near and arena.kibble.near on NearBlocks. The brain account brain.kibble.near holds only function-call keys. Code: github.com/isaacessuman/kibble, with the audit in docs/AUDIT-2026-10-22.md and the answers to the usual questions in docs/JUDGE-QA.md.</span>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Button href="https://nearblocks.io/address/brain.kibble.near" size="sm" variant="secondary">brain.kibble.near</Button>
              <Button href="/guide" size="sm" variant="secondary">How it works</Button>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
