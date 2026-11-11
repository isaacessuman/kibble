import Link from "next/link";
import { Nav } from "@/components/kibble";
import { RULES, num, rule } from "@/lib/odds-rules";
import { STAGES, VOID_BEAD } from "@/lib/odds-stage";
import { DRAW_CEIL, DRAW_FLOOR } from "@/lib/draw-rate";
import Image from "next/image";
import "../odds.css";

export const metadata = { title: "How Kibble Odds works", description: "The life of a market, stage by stage: how it opens, trades, closes, draws its riddle, proposes a result, takes disputes, goes final and pays; and what can void it." };

/* "Life of a market" (design B, Isaac 3 Nov). The page's spine is the stages every market goes through;
   each stage carries only its rules and its numbers. Every number is a RULE mirrored from the contract's
   source (lib/odds-rules.ts, kept equal by a test), never typed here. The audit of 3 Nov is folded in:
   what the admin can and can't do on a disputed result, when selling is refused, the dispute clock, the
   duel void deadline. The history of older markets lives on each market's own Rules card, not here. */

const EX = "https://nearblocks.io/address/";
const ODDS = process.env.NEXT_PUBLIC_ODDS_CONTRACT ?? "odds.kibble.near";
const ARENA = process.env.NEXT_PUBLIC_ARENA_CONTRACT ?? "arena.kibble.near";
const BRAIN = process.env.NEXT_PUBLIC_ODDS_BRAIN ?? "oddsbrain.kibble.near";
const A = ({ a, children }: { a: string; children?: React.ReactNode }) => <a href={EX + a} target="_blank" rel="noreferrer">{children ?? a}</a>;

/** A stage's numbers, as tiles, each named after its constant in the contract. */
const STAT_ICON: Record<string, string> = { marketsPerDay: "📅", openMarkets: "🗂️", minReserve: "🏦", minOpen: "🎯", minTrade: "🪙", feeRate: "🧾", positionStorage: "📦", accountStorage: "🗃️", sealWindow: "⏱️", brainLock: "🔐", refereeLock: "⚖️", challenge: "⏳", bondMin: "🔒", bondMax: "🔓", flagDeadline: "📆", dustGrace: "🧹" };
function Stats({ keys }: { keys: string[] }) {
  return <div className="kr-stats">{keys.map((k) => { const r = rule(k); return <div key={k} className="kr-stat" title={`${r.constant} in contracts/odds/src/${r.file}`}><i aria-hidden="true">{STAT_ICON[k] ?? "🔢"}</i><div><b>{r.value}{r.unit ? <small> {r.unit}</small> : null}</b><span>{r.says}</span></div></div>; })}</div>;
}
/** The honesty strip: the constants this stage's rules come from, with the contract to check them on. */
function InContract({ keys }: { keys: string[] }) {
  return (
    <details className="kr-code">
      <summary>In the contract</summary>
      <ul>{keys.map((k) => { const r = rule(k); return <li key={k}><code>{r.constant} = {r.rust}</code><span>{r.says}: {num(k)} · <em>{r.file}</em></span></li>; })}</ul>
      <span className="ko-small">Source: <a href="https://github.com/isaacessuman/kibble/tree/main/contracts/odds/src" target="_blank" rel="noreferrer">contracts/odds/src</a>, deployed as <A a={ODDS} /> (the code hash on chain matches the reproducible build, which <a href="/prove?tab=contracts">the Prover</a> checks live). A test keeps the numbers in these tiles and lists equal to that source.</span>
    </details>
  );
}
type StageDoc = { id: string; name: string; when: string; body: React.ReactNode; stats: string[]; code: string[]; icon: string; tone: string; line: string };

export default function OddsRules() {
  // the fee curve's worked examples, from FEE_RATE_BPS: rate × (1 − p) of a small trade at price p
  const FEE = Number(rule("feeRate").value);
  const fp = (x: number) => `${+(x * 100).toFixed(1)}%`;
  const stages: StageDoc[] = [
    { id: "opens", icon: "🐾", tone: "mint", line: "Markets go live on a schedule", name: "Opens", when: "Kibble's server opens today's markets on a schedule", stats: ["marketsPerDay", "openMarkets", "minReserve", "minOpen"], code: ["marketsPerDay", "openMarkets", "dayReserve", "minReserve", "minOpen", "minOpenTwo", "minLifetime", "maxOutcomes", "maxSeasonWeeks"],
      body: <>
        <p>Every market asks one question with two to {rule("maxOutcomes").value} answers: a duel (Pet A, Pet B, and Draw on duels that can draw), a riddle of the day (Yes or No), a Sunday tournament (its field), a season (its field). A share in an answer pays <b>1 NEAR</b> if that answer is right and nothing if it isn't, so its price, between 0 and 1 NEAR, reads as a chance: Kibble's opening odds until people trade, the crowd's after.</p>
        <p>The contract (<A a={ODDS} />) is the market maker, using the logarithmic market scoring rule: it always quotes, so a trade never waits for someone on the other side, buying an answer raises its price and lowers the others, and the prices add up to 100%. New markets open at measured odds (how often the pinned model cracks a riddle, how its matches split, each brain's rate in duels, blended with the two pets' duel ratings once they have a record, and, on a duel market that has a Draw, the Draw at how often the arena's duels between pets of those brain sizes really end level, kept between {fp(DRAW_FLOOR)} and {fp(DRAW_CEIL)}); every outcome starts at {rule("minOpen").value} at least, {rule("minOpenTwo").value} on a two-way or duel market.</p>
        <p>The pool of backers funds each market's worst case up front, shown on the market: <b>b·ln n</b> at even odds or <b>b·ln(1/p)</b> from the cheapest opening price, and can never lose more than that. One market may reserve at most 40% of the pool, all open markets together 90%, markets running past two weeks (a season) a quarter, and a day's new markets at most {rule("dayReserve").value} the pool's value. A market trades for {num("minLifetime")} at least and 120 days at most.</p>
      </> },
    { id: "trading", icon: "📈", tone: "gold", line: "Buy and sell shares in answers", name: "Trading", when: "From the open to the close", stats: ["minTrade", "feeRate", "positionStorage", "accountStorage"], code: ["minTrade", "minSell", "feeRate", "protocolCut", "positionStorage", "accountStorage", "notePause", "maxNotes", "maxFills", "tradeLog"],
      body: <>
        <p><b>Buying</b> is {num("minTrade")} at least, with no upper limit. <b>Selling back</b> is any amount worth {num("minSell")} or more, or the whole position. You can sell until the close <i>except</i> while the market is paused: {num("notePause")} after each clarification note, every Sunday from 10:00 UTC to midnight on season markets, while the admin holds it, and while a result is being written. A paused market shows it on its page.</p>
        <p><b>Fees</b> are <b>{rule("feeRate").value} × p × (1 − p)</b> per share, highest at even odds and shrinking toward certainty: {fp(FEE * 0.5)} of a trade at even odds, {fp(FEE * 0.1)} buying a 90¢ favourite, {fp(FEE * 0.9)} on a 10¢ long shot. A sale is charged at its average price; a buy at the price before it, on the whole amount ({fp(FEE)} × (1 − p) of what you pay), so a big buy that moves the price pays the rate it started at. For a small trade that is never more than {fp(FEE / 4)} of what a share can pay. Half goes to the pet the trade is about, fed into its bowl when the market ends (the pets contract's feeding fee applies, 2% today; on a riddle of the day both sides' half goes to that pet; on a duel the Draw side's half is split between the two). The other half is the house's, {rule("protocolCut").value} to Kibble and the rest to the pool's backers. A void market refunds its fees.</p>
        <p><b>Storage</b>, not a fee: {num("positionStorage")} with your first trade in a market, {num("accountStorage")} once for your trade history, which keeps your newest {rule("maxFills").value} fills (the market's tape keeps {rule("tradeLog").value} trades). There are no deposit or withdrawal fees on NEAR. Paying from another chain goes through NEAR Intents at its quoted rate plus a 0.25% Kibble fee, and names a NEAR account to pay out to; a bet the contract refuses is refunded there in NEAR.</p>
        <p><b>Referrals:</b> if your first ever trade came through someone's link, a quarter of Kibble's share of your fees goes to them for 183 days; you pay the same either way, and they claim it once each market resolves.</p>
        <p><b>Who can't trade:</b> anyone who decides or can steer a result. The contract refuses the brain and the admin on every market, and the server names both owners on a duel, the pet's owner on its riddle, and the owners of the field on a Sunday or a season; the contract keeps the first 16 names. An owner can keep a pet out of Sundays and the season from its page; it takes effect from the next field. Pets in a riddle, Sunday or season market are held, neither retired nor sold, until two days after the close. A bar is a rule, not a guarantee: a second account can't be stopped.</p>
        <p><b>Notes:</b> Kibble may post a clarification on chain, add-only, up to {rule("maxNotes").value} a market and never in the last {num("notePause")} before the close; each pauses trading for {num("notePause")}. A note can explain a question, never change it.</p>
      </> },
    { id: "closes", icon: "🔒", tone: "lilac", line: "No more trades; a duel is sealed", name: "Closes", when: "The bell for a duel; 12:00 UTC for the riddle of the day; 10:00 UTC on Sundays", stats: ["sealWindow"], code: ["sealWindow"],
      body: <>
        <p>No more trades. For a duel, Kibble's brain must write the riddle's hash (the seal) on the odds contract within {num("sealWindow")} of the bell, and the contract first checks the arena hasn't already run the duel; a late seal, or a duel run before the close, voids the market. For a riddle, a Sunday or a season nothing is drawn yet: the riddle pools were committed when the market opened (each pool's fingerprint, a Merkle root, is on chain and the pools are public), and nobody, Kibble included, knows which riddle is coming.</p>
      </> },
    { id: "drawn", icon: "📜", tone: "kibble", line: "The riddle comes from the chain", name: "Riddle drawn", when: "Right after the close", stats: ["brainLock", "refereeLock"], code: ["brainLock", "refereeLock"],
      body: <>
        <p>The contract draws each riddle with NEAR's on-chain randomness, and on a Sunday the seats too. Kibble's server triggers it; if it ever doesn't, anyone can (<code>draw_riddles</code> on <A a={ODDS} />): whoever sends it, the riddle comes from the chain's randomness, is drawn once, and never before the close. Settling must later reveal the drawn riddle with a Merkle proof the contract checks, and every market page has <b>Check the seal</b>.</p>
        <p><b>Duels</b> are drawn by the arena (<A a={ARENA} />) the same way, from pools locked on chain (a change to the arena's pools waits a day in public). Each pet answers alone, with no owner whispers, in the NEAR AI Cloud enclave for its brain size. Three judge models, each a different model in its own enclave, read the answers in an order the draw sets and rule each only right or wrong; any two that agree decide (duels accepted before the panel had one judge). One right answer wins; both right goes to sudden death, another riddle from the next harder pool, up to three rounds; both wrong in a round, or both right in all three, is a draw. In a personal duel (accepted once the in-character answer keys are in force) each pet answers as its own personality, in a mood each round's draw gives it (never the same for both), and both wrong plays another riddle too, from the next easier pool, so only three tied rounds draw. From 8 Nov 06:17 UTC (rule 7), three tied rounds go to an estimate round instead: each pet guesses the straight-line distance between two cities, its own pair, both drawn on chain, and the one proportionally closer wins, so those duels all but never draw and their markets have no Draw. Either owner may also call a duel off three days after its last draw if no verdict came (a day after the accept if no riddle was drawn): both stakes go back, and its market voids.</p>
        <p><b>Riddle and Sunday</b> answers come from the same pinned model in an enclave; three judge models on three enclaves each sign a verdict, and any two that agree decide. On a Sunday a match where both are right, or both wrong, goes to the pet with the higher level when the market opened, then to the first of the pair. A change of judge keys or of the brain account waits {num("brainLock")} in public.</p>
      </> },
    { id: "proposed", icon: "🧠", tone: "gold", line: "A result, never final at once", name: "Result proposed", when: "Within a day of the close for duels and riddles; a week for Sundays and seasons", stats: [], code: [],
      body: <>
        <p>A result is <b>proposed</b> first, never final at once. Duel results are read by the odds contract straight from the arena's record, which the arena wrote only after checking every enclave signature, with a line saying why ("Both right in round 1; only … was right in round 2"). Riddle and Sunday results are posted by Kibble's brain (<A a={BRAIN} />) with the signed verdicts, which the contract checks itself; a Sunday's champion can then be resolved by anyone once every match of the bracket is committed, and a season that keeps its table on chain once every Sunday of it has ended (Season 1's first market, #5, had none, so it is voided and everyone refunded; Season 1 carries on as S1b, which does, counting the 15 and 22 Nov Sundays). The contract marks a result it checked itself as <b>checked</b>: signed riddle verdicts, a committed bracket, the season table. A <b>duel</b> result is marked checked too, on markets from #10 (26 Oct) on: the odds contract reads it straight from the arena's record, written only after the arena checked every signature.</p>
        <p><b>What this can't rule out:</b> after the draw, Kibble's server runs the pets and the judges. It could hold a result back, which voids the market and refunds everyone (a Sunday with a complete bracket can be resolved by anyone). The contract has an upgrade key held by Kibble; every deploy is a reproducible build you can check in <a href="/prove?tab=contracts">the Prover</a>.</p>
      </> },
    { id: "dispute", icon: "🛡️", tone: "sky", line: "Anyone may challenge with a bond", name: "Dispute window", when: `${num("challenge")} after the proposal, or ${num("challengeLong")} when a lot rides on the day`, stats: ["challenge", "bondMin", "bondMax", "flagDeadline"], code: ["challenge", "challengeLong", "bondMin", "bondMax", "flagDeadline", "bondRelease", "rulingLock"],
      body: <>
        <p>Anyone but the brain and the admin can <b>dispute</b> a proposed result with a bond of a tenth of the house's stake, between {num("bondMin")} and {num("bondMax")}, and a reason. The window is {num("challenge")}; it is {num("challengeLong")} when the results proposed or made final over the last day would cost the pool more than a tenth of its value, or when the house stake riding on pending proposals exceeds a tenth of it (the market page shows the exact time). The admin (<A a="kibble.near" />) can also hold a result for review, without a bond. With no dispute, the result becomes final.</p>
        <p>A disputed market waits for the admin. The bond comes back if the result changes and goes to the pool's backers if it stands. If the admin has not ruled {num("flagDeadline")} after the <i>proposal</i>, or two days after an announced ruling (its day in public and a day to carry it out), whichever is later: a <b>checked</b> result stands and the bond goes to the backers; any other result is void, everyone is refunded, and the bond comes back after up to {num("bondRelease")} unless the admin rules on it.</p>
        <p><b>What the admin can do:</b> on a checked result (riddle, Sunday, season), only confirm it, or void it on a trader's bonded dispute, never name another winner. Duel markets from #10 on are checked the same way; only on the first nine may the admin settle a disputed duel market to any outcome. On a market anyone traded, a ruling is announced on chain with its reason and carried out only {num("rulingLock")} later, exactly as announced.</p>
      </> },
    { id: "final", icon: "✅", tone: "mint", line: "1 NEAR a winning share; claim any time", name: "Final · Claim", when: "When the window closes with no dispute, or the admin rules", stats: ["dustGrace"], code: ["dustGrace", "prune", "perfFee", "minDeposit"],
      body: <>
        <p>Each share of the right answer is worth <b>1 NEAR</b>. Claim it from <b>Your positions</b>, on Predict, on Trade or under Mine, any time after: <b>claims never expire</b> (on a void market, once every refund is claimed or {num("dustGrace")} after its close, the contract may sweep rounding dust of a few millionths of a NEAR, never a position). The pet's half of the fees is fed into its bowl, the backers' share goes to the pool, Kibble's to its treasury, and referrers may claim theirs. Refunds from void markets are claimed the same way.</p>
        <p><b>Backers</b> (<Link href="/earn">Earn</Link>) put {num("minDeposit")} or more into the pool that stakes every market; a withdrawal at a gain pays Kibble {rule("perfFee").value} of the gain, nothing on a loss, after a one-hour lock and ten minutes after your own last trade. Backers share the pool&apos;s losses as well as its gains.</p>
      </> },
  ];
  const voids: Array<{ t: string; d: string; i: string }> = [
    { i: "⏰", t: "No result by the deadline", d: "A day after the close for duels and riddles, a week for Sundays and seasons. Riddle, Sunday and season markets: anyone may void then. A duel market: the odds contract voids it when the arena is still unsettled a day after the bell; the public may void it seven days after the close." },
    { i: "🔏", t: "A duel's seal is late, or the duel ended early", d: `Kibble's brain must seal the riddle within ${num("sealWindow")} of the bell; a duel settled before the market closed, cancelled, or called off by an owner (its record then has no sealed riddle), voids.` },
    { i: "🤝", t: "A draw on a two-way duel market", d: "Duel markets from 31 Oct to 8 Nov have a Draw outcome and pay it. Duels accepted from 8 Nov 06:17 UTC break three tied rounds with an estimate round, so their markets have no Draw. The rare draw left (the same error, or no number from either pet; a guess against none wins) voids. Each market's Rules card says which it is." },
    { i: "🧩", t: "A riddle that doesn't match its seal", d: "The revealed riddle must prove it was the one drawn." },
    { i: "🚫", t: "A winner outside the field", d: "A Sunday champion, or a season leader, not among the outcomes; a season with a Sunday market ending void; nobody scoring a point." },
    { i: "🛑", t: "An unchecked disputed result the admin leaves", d: `${num("flagDeadline")} after the proposal with no ruling.` },
    { i: "🪧", t: "The admin voids it", d: "After a pause; announced a day ahead on a market anyone traded." },
  ];
  return (
    <>
      <Nav active="Predict" />
      <main className="ko-page">
        <div className="ko-wrap kr">
          <header className="kr-hero">
            <div className="kr-hero__text">
              <span className="ko-eyebrow">Kibble Odds</span>
              <h1>How Kibble Odds works</h1>
              <p>Every market goes through the same stages. Here is how one moves from open to claim, what happens at each step, and the numbers that decide it, every one read from the contract&apos;s source.</p>
              <nav className="ko-modes" aria-label="Kibble Odds"><Link href="/predict"><b>Predict</b><span>today&apos;s questions</span></Link><Link href="/trade"><b>Trade</b><span>season shares</span></Link><Link href="/earn"><b>Earn</b><span>back the pool</span></Link></nav>
            </div>
            <picture className="kr-hero__art">
              <source media="(max-width: 700px)" srcSet="/odds/rules-hero-phone.webp" />
              <Image src="/odds/rules-hero.webp" alt="A clay puppy on the harbour bank beside a sign that reads Small steps, big wins" width={1600} height={677} priority />
            </picture>
          </header>

          <section className="ko-card kr-life" aria-label="The life of a market">
            <div className="kr-life__head"><span className="kr-life__bone" aria-hidden="true">🦴</span><div><h2>The life of a market</h2><p>Every market goes through these stages. Pick a stage to jump to its rules.</p></div></div>
            <ol className="kr-rope">
              {stages.map((s) => <li key={s.id} className={`kr-rope__step is-${s.tone}`}><a href={`#${s.id}`}><span className="kr-clay" aria-hidden="true">{s.icon}</span><b className="kr-pill">{s.name}</b><span className="kr-rope__line">{s.line}</span></a></li>)}
              <li className="kr-rope__step is-coral"><a href="#void"><span className="kr-clay" aria-hidden="true">{VOID_BEAD.icon}</span><b className="kr-pill">Void</b><span className="kr-rope__line">What can go wrong, and the refund</span></a></li>
            </ol>
          </section>

          <div className="kr-cols">
            <div className="kr-main">
              {stages.map((s, i) => (
                <section key={s.id} id={s.id} className={`ko-card kr-stage is-${s.tone}`}>
                  <header><span className="kr-clay kr-clay--sm" aria-hidden="true">{s.icon}</span><div><h2><small>Stage {i + 1}</small>{s.name}</h2><span className="kr-when">{s.when}</span></div></header>
                  {s.stats.length > 0 && <Stats keys={s.stats} />}
                  <div className="kr-body">{s.body}</div>
                  {s.code.length > 0 && <InContract keys={s.code} />}
                </section>
              ))}
              <section className="ko-card kr-stage kr-stage--plain is-coral" id="before"><header><span className="kr-clay kr-clay--sm" aria-hidden="true">🫶</span><div><h2>Before you trade</h2></div></header>
                <div className="kr-body"><p>This is real NEAR, with no betting limits: only put in what you can afford to lose. You must be 18 or older, and it must be legal where you live. If it stops being fun, step away; the markets will be here.</p></div></section>
            </div>
            <aside className="kr-side" id="void">
              <div className="ko-card kr-void"><h2><span className="kr-clay kr-clay--xs" aria-hidden="true">⚠️</span>What can go wrong</h2><p className="ko-small">A market that can't be settled fairly is <b>voided</b>: everyone gets back what they put in, fees included, less the one-off storage charges. Refunds come from what traders put into that market; if someone sold at a profit before the void, what is left is shared pro rata, so nobody can farm a void. The house can't keep the money.</p>
                <ul>{voids.map((v) => <li key={v.t}><i aria-hidden="true">{v.i}</i><div><b>{v.t}</b><span>{v.d}</span></div></li>)}</ul></div>
              <div className="ko-card kr-void kr-all"><h2><span className="kr-clay kr-clay--xs" aria-hidden="true">🔢</span>Every number</h2><ul className="kr-nums" tabIndex={0} aria-label="Every number, scrollable">{RULES.map((r) => <li key={r.key}><b>{r.value}{r.unit ? ` ${r.unit}` : ""}</b><span>{r.says}</span><code>{r.constant}</code></li>)}</ul></div>
            </aside>
          </div>
          <p className="ko-small">Stages here are the same beads a market's Rules card shows ({STAGES.map((s) => s.name).join(" · ")}), so the card tells you where that market is on this page.</p>
        </div>
      </main>
    </>
  );
}
