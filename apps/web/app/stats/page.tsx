import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "@/components/kibble";
import { readStats, type Stats } from "@/lib/stats";
import "./stats.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "Stats · Kibble", description: "Live usage and money for Kibble, read from NEAR mainnet: pets, the newcomer's path from no wallet to a wallet, and how Kibble pays for itself." };
export const dynamic = "force-dynamic";

const NB = "https://nearblocks.io/address/pets.kibble.near";
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const near = (n: number, digits = 2) => `${n.toFixed(digits)} NEAR`;

/* Stats (design C, "the newcomer's trail"): the pets walk the path a newcomer takes, from a
   sponsored pet with no wallet to a linked wallet, every step counted on chain; then a jar that pays
   for its own thinking, and the money in and out. Numbers come from the hourly index (lib/stats.ts). */
export default async function StatsPage() {
  const s = await swr("page:stats", 5 * 60_000, () => readStats()).catch(() => null);
  return (
    <>
      <Nav active="Stats" />
      <main className="st">{s ? <Body s={s} /> : <p className="st-empty">The numbers are being counted. Try again in a minute.</p>}</main>
    </>
  );
}

function Body({ s }: { s: Stats }) {
  const f = s.funnel;
  const stops: Array<{ sp: string; v: number; title: string; note: string }> = [
    { sp: "owl", v: f.adopted, title: "Adopted, no wallet", note: "a sponsored guest pet" },
    { sp: "pup", v: f.cameBack, title: "Came back another day", note: "talked to it or fed it" },
    { sp: "cat", v: f.saved, title: "Saved in the jar", note: "staked NEAR for the pet" },
    { sp: "frog", v: f.crossChain, title: "Fed from another chain", note: "through NEAR Intents" },
    { sp: "bot", v: f.linked, title: "Linked a real wallet", note: "the pet moved to a wallet" },
  ];
  const income: Array<[string, number]> = [
    ["Feeding fees", s.money.feeding],
    ["Thoughts paid by pets", s.money.thoughts],
    ["Shop (looks)", s.money.shop],
    ["Adoption fees", s.money.adoption],
    ["Breeding", s.money.breeding],
    ["Market fees, house treasury", s.money.markets],
  ];
  const costs: Array<[string, number]> = [["Sponsored guest pets", s.money.sponsored]];
  const inTotal = income.reduce((n, [, v]) => n + v, 0);
  const outTotal = costs.reduce((n, [, v]) => n + v, 0);
  const max = Math.max(inTotal, outTotal, 0.0001);
  const perDay = (s.jar.saved * (s.jar.rate || 0.045)) / 365 / s.thoughtNear;
  const pace = perDay >= 1 ? `${perDay.toFixed(1)} thoughts a day` : perDay > 0 ? `one thought every ${Math.round(1 / perDay)} days` : "nothing yet";
  const jars = s.jar.pets === 1 ? "1 jar holds" : `${s.jar.pets} jars hold`;
  const tiles: Array<[string, string, string]> = [
    [String(s.pets.alive), "pets alive", `${s.pets.active7d} active this week`],
    [s.thoughts.toLocaleString("en-US"), "thoughts paid for", "each one a signed AI reply"],
    [String(s.feeds.total), "meals", `${s.feeds.crossChain} from other chains`],
    [`${s.bets.volume.toFixed(2)} Ⓝ`, "volume", `${s.bets.trades} trades on pets`],
    [String(s.shop.sales), "looks sold", near(s.shop.near)],
    [String(s.pets.born), "pets born", "by breeding, traits on chain"],
  ];
  return (
    <>
      <header className="st-head">
        <span className="st-lbl">Kibble stats · live from NEAR mainnet</span>
        <h1>From &ldquo;what&apos;s NEAR?&rdquo; to a wallet.</h1>
        <p>Follow everyone who adopted a pet with no wallet. Every step is counted from transactions on chain.</p>
      </header>

      <section className="st-trail" aria-label="The newcomer's path">
        <svg className="st-trail__path" viewBox="0 0 1300 120" preserveAspectRatio="none" aria-hidden="true">
          <path d="M40 60 C 200 0, 300 120, 520 60 S 820 0, 1000 70 S 1200 40, 1260 60" />
        </svg>
        <ol className="st-stops">
          {stops.map((x, i) => (
            <li key={x.title} className="st-stop" style={{ ["--i" as string]: i }}>
              <img src={`/pets/cut/${x.sp}-fed.webp`} alt="" width={130} height={130} />
              <span className="st-stop__pct">{i === 0 ? x.v : `${pct(x.v, f.adopted)}%`}</span>
              <b>{x.title}</b>
              <span className="st-muted">{i === 0 ? x.note : `${x.v} of ${f.adopted} · ${x.note}`}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="st-tiles" aria-label="Activity">
        {tiles.map(([v, l, n]) => (
          <div key={l} className="st-tile">
            <span className="st-tile__v">{v}</span>
            <b>{l}</b>
            <span className="st-muted">{n}</span>
          </div>
        ))}
      </section>

      <section className="st-money">
        <div className="st-card st-jar">
          <div className="st-jar__glass" aria-hidden="true">
            <div className="st-jar__fill" style={{ height: `${Math.min(90, 20 + s.jar.pets * 10)}%` }} />
            <span>{s.jar.saved.toFixed(2)} Ⓝ</span>
          </div>
          <div className="st-col">
            <span className="st-lbl">Staking · pets that pay for themselves</span>
            <h2>{jars} {near(s.jar.saved)}, staked.</h2>
            <p className="st-muted">
              The staking yield goes back into the pets&apos; bowls ({near(s.jar.earned, 4)} so far). {s.jar.measured ? `At last week's rate, ${(s.jar.rate * 100).toFixed(1)}% a year,` : "At about 4.5% a year (NEAR staking's 5%, less Kibble's 10% of the yield),"} and a young pet&apos;s price per thought, that buys roughly{" "}
              <b>{pace}</b> without touching the savings. {s.jar.selfFunding} {s.jar.selfFunding === 1 ? "pet thinks" : "pets think"} for free this way.
            </p>
          </div>
        </div>
        <div className="st-card">
          <span className="st-lbl">How Kibble pays for itself · all time</span>
          <div className="st-bar" aria-label={`In ${inTotal.toFixed(2)} NEAR`}>
            {income.map(([l, v], i) => (v > 0 ? <span key={l} className={`st-in st-in--${i}`} style={{ flexGrow: v }} title={`${l}: ${v.toFixed(3)} NEAR`} /> : null))}
            <span style={{ flexGrow: Math.max(0, max - inTotal) }} />
          </div>
          <ul className="st-legend">{income.map(([l, v], i) => <li key={l}><i className={`st-in--${i}`} />{l} <b>{v.toFixed(3)}</b></li>)}</ul>
          <div className="st-bar" aria-label={`Out ${outTotal.toFixed(2)} NEAR`}>
            {costs.map(([l, v], i) => (v > 0 ? <span key={l} className={`st-out st-out--${i}`} style={{ flexGrow: v }} title={`${l}: ${v.toFixed(3)} NEAR`} /> : null))}
            <span style={{ flexGrow: Math.max(0, max - outTotal) }} />
          </div>
          <ul className="st-legend">{costs.map(([l, v], i) => <li key={l}><i className={`st-out--${i}`} />{l} <b>{v.toFixed(3)}</b></li>)}</ul>
          <p className="st-total">In {inTotal.toFixed(2)} · out {outTotal.toFixed(2)} · <b className={inTotal >= outTotal ? "st-up" : "st-down"}>{inTotal >= outTotal ? "kept" : "short"} {Math.abs(inTotal - outTotal).toFixed(2)} NEAR</b></p>
          <p className="st-muted st-small">A thought costs the pet {s.thoughtNear} NEAR from its own bowl at levels 1–4, more for a bigger brain. The AI itself is billed by NEAR AI Cloud off chain, so it isn&apos;t in these bars. Not counted as spent: {near(s.money.storage)} locked for on-chain storage, which comes back when data is deleted.</p>
        </div>
      </section>

      <p className="st-foot st-muted">
        Counted from every transaction to <a href={NB} target="_blank" rel="noreferrer">pets.kibble.near</a>
        {s.indexedTo ? `, up to ${new Date(s.indexedTo).toUTCString().slice(5, 22)} UTC` : ""}, plus a live read of the pets and the{" "}
        <Link href="/predict">odds book</Link>. Updated {new Date(s.at).toUTCString().slice(17, 22)} UTC.
      </p>
    </>
  );
}
