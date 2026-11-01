import Link from "next/link";
import { Nav } from "@/components/kibble";
import "../odds.css";

export const metadata = { title: "How Kibble Odds works", description: "How Kibble Odds prices, settles and pays: the market maker, who decides results, voids and refunds, who can't trade, fees, and what the house can lose." };

/* The integrity page, after Polymarket's market-integrity rules and Kalshi's rulebook: everything a
   trader should know before putting NEAR in, in one place. */

const EX = "https://nearblocks.io/address/";
const BRAIN = process.env.NEXT_PUBLIC_ODDS_BRAIN ?? "oddsbrain.kibble.near"; // the odds brain since 27 Oct (get_config.brain)
const Q = ({ q, children }: { q: string; children: React.ReactNode }) => <section className="ko-card ko-faq"><h2>{q}</h2>{children}</section>;

export default function OddsRules() {
  return (
    <>
      <Nav active="Predict" />
      <main className="ko-page">
        <div className="ko-wrap ko-doc">
          <div className="ko-head"><div><span className="ko-eyebrow">Kibble Odds</span><h1>How Kibble Odds works</h1><p>Prices, results, refunds and fees, in one place. The rules on each market decide that market; this page explains what they all share.</p></div>
            <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today’s questions</span></Link><Link href="/trade"><b>Trade</b><span>season shares</span></Link></nav></div>
          <Q q="What a share is">
            <p>Every market asks one question with a few possible answers. A share in an answer pays <b>1 NEAR</b> if that answer is right and nothing if it isn’t, so its price (between 0 and 1 NEAR) reads as the crowd’s chance. You can sell a share back any time before the market closes.</p>
          </Q>
          <Q q="Who sets the price">
            <p>An automated market maker in the contract (<a href={`${EX}odds.kibble.near`} target="_blank" rel="noreferrer">odds.kibble.near</a>), using the logarithmic market scoring rule. It always quotes, so a trade never waits for someone on the other side. Buying an answer raises its price and lowers the others; the prices always add up to 100%.</p>
            <p>The house funds each market up front with its worst case, shown on every market: <b>b·ln n</b> for a market opening at even odds (b is the market’s depth, n its number of answers), or <b>b·ln(1/p)</b> for one opening at measured odds, where p is the cheapest opening price. It can never lose more than that.</p>
            <p>The pool also caps its exposure: one market may reserve at most 40% of the pool, all open markets together 90%, and markets running past two weeks (a season) a quarter. At most 30 markets open in a UTC day, 100 at once.</p>
          </Q>
          <Q q="Who decides the answer">
            <ul>
              <li><b>Duels</b> are read by the odds contract straight from the arena contract’s record (<a href={`${EX}arena.kibble.near`} target="_blank" rel="noreferrer">arena.kibble.near</a>). After betting closes the arena draws the riddle with NEAR’s block randomness from public riddle pools locked on chain (a change to the pools waits a day in public). Each pet answers alone, with no whispers or hints, in the NEAR AI Cloud enclave for its brain size. A judge model in its own enclave reads the answers in an order the draw sets and rules only right or wrong for each pet. One right answer wins; both right, the duel goes to sudden death: another riddle, drawn on chain the same way from the next harder pool, up to three rounds. Both wrong in a round, or both right in all three, is a draw. Duel markets opened since upgrade 17 have three outcomes, like a football match on Polymarket: Pet A, Pet B or <b>Draw</b>, and a draw pays the Draw side; older two-way duel markets still void on a draw and refund everyone. The arena checks every signature before it records the result, and each result says why (“Both right in round 1; only … was right in round 2”). Duels accepted before the judge, or before sudden death, keep the rule they were accepted under.</li>
              <li><b>Riddle of the day</b>, <b>Sunday</b> and <b>Season</b> markets are settled by Kibble’s brain account (<a href={`${EX}${BRAIN}`} target="_blank" rel="noreferrer">{BRAIN}</a>), from records anyone can check: the sealed riddle and the pet’s reply, the tournament bracket, the season’s points table. On riddle and Sunday markets every pet answers with the same pinned model in a NEAR AI Cloud enclave, and three judge models on three different enclaves each sign a verdict on that answer; any two that agree decide (or all three by majority), so one model that stalls or misreads can’t hold up or decide a result. Markets opened before 2 Nov had one signed referee. The contract checks every signature before it accepts a result. On Sunday a match where both pets are right, or both wrong, goes to the pet with the higher level when the market opened, then to the first of the pair, and the seats are drawn on chain with the riddles after trading closes.</li>
              <li><b>Nobody knows the riddle while trading is open.</b> A riddle market, and every match of a Sunday, commits to whole pools of riddles when it opens (each pool’s fingerprint, a Merkle root, goes on chain, and the pools themselves are public). After trading closes the contract draws each riddle with NEAR’s on-chain randomness. Kibble can’t pick it or see it early; settling must reveal the drawn riddle with a proof the contract checks.</li>
              <li><b>When the riddle is drawn:</b> right after trading closes (12:00 UTC for the riddle of the day, 10:00 UTC on Sundays). Kibble’s server does it automatically. If it ever doesn’t, anyone can trigger the draw themselves (<code>draw_riddles</code> on <a href={`${EX}odds.kibble.near`} target="_blank" rel="noreferrer">odds.kibble.near</a>): whoever sends it, the riddle comes from NEAR’s randomness, it can be drawn only once, and never before the close. If no result arrives within a day (a week for Sundays), the market is void and everyone is refunded.</li>
              <li><b>What this can’t rule out:</b> after the draw, Kibble’s server runs the pet and the judges. It could hold a result back, which voids the market and refunds everyone. Kibble’s own accounts are barred from trading, but a second account can’t be stopped. The contract also has an upgrade key held by Kibble.</li>
              <li>Before a pet sees a riddle, the riddle’s hash is written on chain. Afterwards the riddle is published and every market page has a <b>Check the seal</b> button, and riddle markets show a <b>Resolution</b> panel that re-checks the AI judges’ signed verdicts in your browser.</li>
            </ul>
            <p>The brain’s results are <b>proposed resolutions</b> first, as on Polymarket (UMA). Each has a <b>2-hour dispute period</b> (a day when results already proposed or made final over the last day would cost the pool more than a tenth of its value; the market page shows the exact time): anyone can dispute it with a bond of a tenth of the house stake, between 0.1 and 1 NEAR, and a reason. The admin can also hold any proposed result for review, without a bond. With no dispute, the resolution becomes final. A disputed market waits for the admin (<a href={`${EX}kibble.near`} target="_blank" rel="noreferrer">kibble.near</a>): the bond comes back if the result changes and goes to the pool’s backers if it stands. If the admin hasn’t ruled 3 days after a dispute, a result the contract checked itself (a signed riddle verdict, a Sunday of signed matches) stands and the bond goes to the backers; any other result is void, everyone is refunded, and the bond comes back after up to 14 days unless the admin rules on it. On a market anyone traded, an admin ruling is announced on chain with its reason and can be carried out only 24 hours later, exactly as announced. A result the contract checked itself can’t be overturned: the admin can confirm it or void it, never name another winner. Clarifications are posted on chain as add-only notes that can explain a question but never change it, and trading pauses for ten minutes after each.</p>
          </Q>
          <Q q="When a market is void">
            <p>If a market can’t be settled fairly, it is voided and <b>everyone gets back what they put in, fees included</b> (less the one-off storage charges). Refunds come from the money traders put into that market; if someone sold at a profit before the void, what is left is shared out pro rata, so nobody can farm a void. Each market lists its void cases: a draw on an older two-way duel market (newer duel markets have a Draw outcome instead), a riddle that doesn’t match its seal, a winner outside the field, or no result by the deadline (a day after the close for duels and riddles, a week for Sunday and the season). The admin can also pause a market and void it (on a traded market, announced a day ahead). After the deadline anyone can void it; the house can’t keep the money.</p>
          </Q>
          <Q q="Who can’t trade">
            <p>Anyone who decides or can steer a result. The contract refuses trades from the house’s brain and admin accounts on every market, from both owners on a duel, and from the pet’s owner on its riddle of the day. Duels and riddles in markets run without owner whispers. An owner can keep their pet out of the Sunday tournament and the season from its page; it takes effect from the next field (an open market keeps its own), and then the owner may trade those markets. While a season runs, its field is fixed: every season pet plays every Sunday. Pets in a riddle, Sunday or season market are held (they can’t be retired or change hands) until two days after that market closes; duels hold nothing. Barring an owner is a rule, not a guarantee: someone can always trade from a second account.</p>
          </Q>
          <Q q="When trading pauses">
            <p>A market pauses for ten minutes after each clarification note. Season markets also pause every Sunday from 10:00 UTC to midnight while the tournament is played, so nobody can trade on a match result before the price can move.</p>
          </Q>
          <Q q="Fees">
            <p>Fees follow Kalshi’s and Polymarket’s curve: <b>0.06 × p × (1 − p)</b> per share, where p is the price. That is 3% of a trade at even odds, 0.6% when buying a 90¢ favourite, and 5.4% on a 10¢ long shot, and never more than 1.5% of what a share can pay (Kalshi charges about 3.5% at even odds). Half goes to the pet the trade was about, fed into its bowl (the usual 2% feeding fee applies). On a riddle of the day, both sides’ pet half goes to the pet the question is about. The other half is the house’s, split evenly between the pool’s backers and Kibble. If your first trade came through someone’s referral link, a quarter of Kibble’s share of your fees goes to them for 183 days from that trade; you pay the same either way. A void market refunds its fees, so it pays no referral. Your first trade in a market also pays 0.006 NEAR of storage for your position, and an account's very first trade a one-off 0.004 NEAR for its trade history. There are no deposit or withdrawal fees on NEAR; paying from another chain goes through NEAR Intents at its quoted rate, plus a 0.25% Kibble fee on a bet. Backers who withdraw at a profit pay Kibble 15% of the gain (nothing on a loss).</p>
          </Q>
          <Q q="Getting paid">
            <p>When a market resolves, each share of the right answer is worth 1 NEAR. Claim it from <b>Your positions</b> on Predict or <b>Holdings</b> on Trade, with your wallet, any time after. Claims never expire. Refunds from void markets are claimed the same way.</p>
          </Q>
          <Q q="Before you trade">
            <p>This is real NEAR, with no betting limits: only put in what you can afford to lose. You must be 18 or older, and it must be legal where you live. If it stops being fun, step away; the markets will be here.</p>
          </Q>
        </div>
      </main>
    </>
  );
}
