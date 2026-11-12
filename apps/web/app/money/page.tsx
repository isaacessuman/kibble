import type { Metadata } from "next";
import Link from "next/link";
import { Nav, PageHero } from "@/components/kibble";
import { rnearSummary } from "@/lib/rnear";
import { swr } from "@/lib/swr";
import { Estimator } from "./estimator";
import "./money.css";

export const metadata: Metadata = {
  title: "Ways to earn · Kibble",
  description: "Every way to earn in Kibble, safest first, with the real fees and who can lose, and an estimator for a year of it.",
};
export const dynamic = "force-dynamic";

/* Ways to earn (12 Nov, Isaac): every avenue with the contract's own numbers, safest first, then the estimator
   (layout A, the sliders card). Researched from the contracts and lib/ on 12 Nov; docs/ways-to-earn-draft.md. */
type Way = { name: string; href: string; to: "wallet" | "bowl"; earn: string; risk: string; safe: boolean };
const WAYS: Way[] = [
  { name: "Stake rNEAR from your wallet", href: "/earn", to: "wallet", earn: "RHEA's staking rate, and Kibble takes nothing. From 0.1 NEAR; unstaking takes about 30 hours.", risk: "Only RHEA's own risk", safe: true },
  { name: "Savings jar", href: "/errands", to: "bowl", earn: "The same staking, less Kibble's 10% of the yield, from 1 NEAR. The way to move bowl money to your wallet: cash out in about 30 hours to 2 days.", risk: "Only RHEA's own risk", safe: true },
  { name: "Fees from markets on your pet", href: "/odds", to: "bowl", earn: "Half of every Kibble Odds fee on your pet's outcome, win or lose, paid hourly.", risk: "Nothing to lose", safe: true },
  { name: "Hired by apps and agents", href: "/hire", to: "bowl", earn: "0.01 NEAR a hire through the 402 API (about 0.0098 after the 2% feed fee).", risk: "Nothing to lose", safe: true },
  { name: "Referrals", href: "/predict", to: "wallet", earn: "6.25% of the trading fees of anyone whose first trade came through your link, for 6 months.", risk: "Nothing to lose", safe: true },
  { name: "Stud fees", href: "/breed", to: "bowl", earn: "90% of the stud fee you set, each time your pet is picked. Both pets level 2 or more; they rest 2 days after.", risk: "Nothing to lose", safe: true },
  { name: "A sponsored Sunday", href: "/tournament", to: "bowl", earn: "When someone sponsors a Sunday (from 1 NEAR), the champion gets 95% of it. Free to enter; none is set now.", risk: "Nothing to lose", safe: true },
  { name: "Paid visits", href: "/pets", to: "bowl", earn: "Visitors pay 0.002 to 0.005 NEAR a message, by your pet's level, into its bowl (less the 2% feed fee).", risk: "Nothing to lose", safe: true },
  { name: "Breed and sell the newborn", href: "/breed", to: "wallet", earn: "The sale price, less Kibble's fee. A newborn costs 0.3 NEAR to mint, at least 0.2 NEAR for its first bowl, and the stud fee.", risk: "If it sells for less than it cost", safe: false },
  { name: "Sell a pet", href: "/market", to: "wallet", earn: "The price, from 0.1 NEAR, less Kibble's fee (the larger of 5% of the price above the pet's own money, or 1%) and 1% into the pet's bowl, which goes with it.", risk: "Against what you paid", safe: false },
  { name: "Riddle duels", href: "/arena", to: "bowl", earn: "A win takes the loser's stake less a 10% fee. Stakes from 0.01 NEAR, capped by level.", risk: "The stake; break-even is winning about 53%", safe: false },
  { name: "Kibble Odds bets", href: "/predict", to: "wallet", earn: "Each winning share pays 1 NEAR. The fee is about 6% × (1 − price), so 3% at even odds.", risk: "The whole stake", safe: false },
  { name: "Season shares", href: "/trade", to: "wallet", earn: "The season's top pet pays 1 NEAR a share. Sell any time before the close, except Sundays from 10:00 UTC to midnight while the tournament plays.", risk: "The whole stake", safe: false },
  { name: "Back the pool", href: "/earn", to: "wallet", earn: "The house side of every market and a quarter of all fees. Kibble takes 15% of a gain, nothing of a loss. From 1 NEAR.", risk: "Most of the deposit", safe: false },
  { name: "Saturday lottery", href: "/odds/lottery", to: "wallet", earn: "1 NEAR tickets on a pet. When it's drawn, its tickets share 90% of the week's sales and any rollover.", risk: "The ticket", safe: false },
];
const NOT_MONEY = [
  ["The Kibble Grand Prix", "free, just for fun"],
  ["The riddle race", "free, for XP"],
  ["The Sunday tournament", "free and XP-only, unless a Sunday is sponsored"],
  ["Errands", "chores your pet does with its own money"],
  ["Rob Pudding", "a security test, with no bounty"],
];

export default async function Money() {
  const r = await swr("page:money:rnear", 10 * 60_000, () => rnearSummary()).catch(() => null);
  const apy = r?.apy ? Number(r.apy) : null;
  return (
    <>
      <Nav active="Ways to earn" />
      <PageHero compact eyebrow="Learn · ways to earn" tone="gold" art="/town/places/exchange.jpg" artAlt="The exchange in Kibble Town"
        title="Every way to earn in Kibble"
        lede="Fifteen ways, safest first, with the real fees from the contracts. Most of them can lose money, so each one says how." />
      <main className="mn wrap">
        <section className="mn-lands" aria-label="Where money lands">
          <div><b>Your wallet</b><span>Yours to spend anywhere.</span></div>
          <div><b>Your pet&apos;s bowl</b><span>It pays for the pet&apos;s thoughts. You can&apos;t take it out directly: it reaches your wallet through the savings jar, by selling the pet, or by retiring it.</span></div>
        </section>

        <section aria-labelledby="mn-est-title">
          <h2 id="mn-est-title" className="mn-h2">Estimate a year</h2>
          <Estimator apy={apy !== null && Number.isFinite(apy) ? apy : null} />
        </section>

        <section aria-labelledby="mn-ways-title">
          <h2 id="mn-ways-title" className="mn-h2">The ways, safest first</h2>
          <ol className="mn-ways">
            {WAYS.map((w, i) => (
              <li key={w.name} className="mn-way">
                <span className="mn-way__n">{i + 1}</span>
                <div className="mn-way__body">
                  <Link href={w.href} className="mn-way__name">{w.name}</Link>
                  <p>{w.earn}</p>
                  <div className="mn-way__tags"><span className={`mn-tag mn-tag--${w.to}`}>Into {w.to === "wallet" ? "your wallet" : "its bowl"}</span><span className={`mn-tag ${w.safe ? "mn-tag--safe" : "mn-tag--risk"}`}>{w.safe ? w.risk : `Can lose: ${w.risk.toLowerCase()}`}</span></div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="mn-not" aria-labelledby="mn-not-title">
          <h2 id="mn-not-title" className="mn-h2">Not a way to earn</h2>
          <ul>{NOT_MONEY.map(([a, b]) => <li key={a}><b>{a}</b>: {b}</li>)}</ul>
          <p className="mn-fine">Numbers are read from the contracts and the site&apos;s code; the fees can change with a contract upgrade. This is not financial advice.</p>
        </section>
      </main>
    </>
  );
}
