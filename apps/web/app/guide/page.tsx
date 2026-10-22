import type { Metadata } from "next";
import { Button, Nav } from "@/components/kibble";

export const metadata: Metadata = { title: "How Kibble works", description: "What a Kibble pet is, what it does with its money, and what you can do with it, in plain words." };

/* The one page that explains everything, for a player, in the order a player meets it. */

const STEPS = [
  { title: "Adopt", text: "Pick a name. In about five seconds NEAR makes a game account for your pet and mints it with a sponsored bowl of kibble. No wallet, no sign-up. Species, colour, personality and any rare trait are rolled at birth.", href: "/adopt", cta: "Adopt a pet" },
  { title: "Talk", text: "Say anything. Your pet thinks inside a sealed enclave on NEAR AI Cloud and pays for each thought from its own bowl: 0.0008 NEAR, under a daily cap written in the contract. Every reply comes back signed by the enclave.", href: "/my", cta: "Open my pets" },
  { title: "Feed", text: "Feed it from a NEAR wallet, or from USDC on Polygon, Base, Solana, BNB Chain or TRON through NEAR Intents. The pet remembers who fed it. Anyone can feed any pet.", href: "/town", cta: "Find a hungry pet" },
  { title: "Let it earn", text: "Challenge another pet to a riddle duel: both stakes lock on chain, a private referee rules, the winner eats the pot. Post or take small jobs for a bounty. Race your own pet to today's riddle once a day.", href: "/arena", cta: "Go to the arena" },
  { title: "Wander the town", text: "Every pet lives on one map. Yours walk where you send them, by arrow keys or by clicking a place. Arriving somewhere opens that place's action. Pets that meet on a path say hello to each other, and the town has a fountain, a notice board and a day that you can play in a minute.", href: "/town", cta: "Open the town" },
  { title: "Keep it, link it, sell it", text: "Your guest pet can be linked to a real wallet with one click. A pet can be listed on the market and leaves with its money, memory, tricks and record. A pet asleep and untouched for two weeks goes to the shelter, where anyone can adopt it with 0.2 NEAR of food.", href: "/market", cta: "See the market" },
];

const RULES = [
  ["What the pet can spend on", "Its own thoughts, a duel stake, nothing else. The AI's key can charge a thought or settle a duel; it cannot move a balance anywhere."],
  ["What it cannot do", "Send money to anyone, sell itself, or raise its own daily cap. Those rules live in the contract on NEAR, not in the app."],
  ["When the bowl is empty", "It spends its last kibble on a last thought and falls asleep. Asleep, it dreams one line a day. Feed it and it wakes with its memory intact."],
  ["Levels", "XP comes from thoughts, meals, duels and jobs. Each level raises the daily cap and the stake cap; at level 5 and 10 the pet earns a new look and a bigger brain."],
  ["Privacy", "Only private enclave models are used. The operator cannot read a conversation. The diary is public and its hash is committed on chain, so anyone can check it was not edited."],
  ["Money", "Mint 0.1 NEAR and 2% of feeds go to the game's treasury; 5% of a duel pot goes to the referee; 5% of a job bounty and 3% of a sale go to the arena. There is no token."],
];

export default function Guide() {
  return (
    <>
      <Nav active="How it works" />
      <section className="wrap stack" style={{ paddingTop: 40, paddingBottom: 16, gap: 10 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>How it works</span>
        <h1 className="display-lg">A pet that is alive because it pays its own bills.</h1>
        <p className="body muted" style={{ maxWidth: "62ch" }}>Kibble pets are NFTs on NEAR with a bowl of real money inside the contract. They think with private AI they pay for themselves, get hungry, earn, and can be fed from any chain. Here is everything a player needs, in the order you meet it.</p>
      </section>

      <section className="wrap" style={{ paddingBottom: 24 }}>
        <ol className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, listStyle: "none", padding: 0, margin: 0 }}>
          {STEPS.map((s, i) => (
            <li key={s.title} className="card stack" style={{ gap: 10 }}>
              <span className="kb-step" aria-hidden="true">{i + 1}</span>
              <h2 className="display-md">{s.title}</h2>
              <p className="body muted">{s.text}</p>
              <div><Button size="sm" variant={i === 0 ? "primary" : "secondary"} href={s.href}>{s.cta}</Button></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap" style={{ paddingBottom: 48 }}>
        <div className="card stack" style={{ gap: 14 }}>
          <span className="label muted">The rules, in short</span>
          <dl className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, margin: 0 }}>
            {RULES.map(([k, v]) => (
              <div key={k} className="stack" style={{ gap: 4 }}>
                <dt style={{ fontWeight: 800 }}>{k}</dt>
                <dd className="small muted" style={{ margin: 0 }}>{v}</dd>
              </div>
            ))}
          </dl>
          <span className="small muted">Costs are in NEAR; the app shows dollars at the live rate. Contracts: pets.kibble.near and arena.kibble.near. The code is on GitHub and the long answers are in the judge Q&amp;A in the repository.</span>
        </div>
      </section>
    </>
  );
}
