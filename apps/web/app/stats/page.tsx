import type { Metadata } from "next";
import Link from "next/link";
import { Button, Nav } from "@/components/kibble";
import { readStats, type Stats, type Tile } from "@/lib/stats";
import { swr } from "@/lib/swr";
import { WaysIn } from "./stats-client";
import releases from "@/lib/releases.json";
import { FEE_BPS as LOTTERY_FEE_BPS } from "@/lib/lottery-math";
import "./stats.css";

export const metadata: Metadata = { title: "Stats · Kibble", description: "Kibble by the numbers, read from NEAR mainnet: pets, thoughts, meals, Kibble Odds, every way a pet arrived and what happened since, the treasuries of the pets, arena, Odds and market contracts, and the top pets. Kibble's own accounts are counted apart." };
export const dynamic = "force-dynamic";

const REPO = "https://github.com/isaacessuman/kibble";
const TEAM_FILE = `${REPO}/blob/main/apps/web/lib/team.ts`;
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* Stats: the Learn band (an owl in its counting house), six numbers with their last seven days and the
   NearBlocks list that counts each, every way a pet arrived and what happened since (Kibble's own pets
   apart), the four contracts' treasuries read live, and the top pets. Numbers from lib/stats.ts. */
export default async function StatsPage() {
  // only the current shape: a copy kept from before 3 Nov is a different page's numbers
  // only the current shape is kept or shown: the cache is shared through the store, and a copy saved by an
  // older build is a different page's numbers
  const s = await swr("page:stats:v6", 5 * 60_000, async () => {
    const got = await readStats();
    if (got?.v !== 4 || !Array.isArray(got.paths)) throw new Error("stats of an older shape");
    return got;
  }).catch(() => null);
  return (
    <>
      <Nav active="Stats" />
      <main className="st">
        <header className="st-hero-wrap">
          <div className="st-hero">
            <div className="st-hero__text">
              <span className="st-hero__eyebrow">Learn · Stats</span>
              <h1>Kibble, by the numbers</h1>
              <p>Read from NEAR mainnet. Every number links to the list that counts it, and Kibble&apos;s own accounts are counted apart from everyone else&apos;s.</p>
              {s && (
                <ul className="st-chips" aria-label="At a glance">
                  <li><b>{s.pets.alive}</b> pets</li>
                  <li><b>{s.thoughts.toLocaleString("en-US")}</b> thoughts</li>
                  <li><b>{Object.keys(releases).length}</b> contracts</li>
                  <li>counted {when(s.at)}</li>
                </ul>
              )}
            </div>
            <picture className="st-hero__art">
              <source media="(max-width: 700px)" srcSet="/stats/hero-phone.webp" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/stats/hero.webp" srcSet="/stats/hero-sm.webp 640w, /stats/hero.webp 1044w" sizes="(max-width: 900px) 100vw, 55vw" alt="A clay owl accountant in round glasses writes in a ledger of little charts, beside an abacus, stacks of coins and a jar of kibble" width={1044} height={752} fetchPriority="high" />
            </picture>
          </div>
        </header>
        {s ? <Body s={s} /> : (
          <section className="st-card st-empty" role="status">
            <h2>Couldn&apos;t count right now</h2>
            <p>The numbers are worked out every hour from the chain and NearBlocks, and neither answered just now. Nothing is shown rather than a wrong number. Try again in a few minutes, or count on chain yourself: <a href="https://nearblocks.io/address/pets.kibble.near">pets.kibble.near on NearBlocks</a>.</p>
          </section>
        )}
      </main>
    </>
  );
}

function Spark({ t, at }: { t: Tile; at: number }) {
  const max = Math.max(...t.week, 0.0001);
  // the days the bars were counted for, not today's: the numbers can be a few hours old
  const today = new Date(at).getUTCDay();
  const label = t.week.map((n, i) => `${DAYS[(today - 6 + i + 7) % 7]} ${n}`).join(", ");
  return (
    <svg className="st-spark" viewBox="0 0 70 24" role="img" aria-label={`Last seven days, oldest first: ${label}`} preserveAspectRatio="none">
      {t.week.map((n, i) => {
        const h = n > 0 ? Math.max(3, (n / max) * 22) : 1.5;
        return <rect key={i} x={i * 10 + 1} y={24 - h} width={8} height={h} rx={2} className={n > 0 ? "on" : ""} />;
      })}
    </svg>
  );
}

function Body({ s }: { s: Stats }) {
  const outside = s.paths.filter((p) => !p.team).length;
  const held = s.treasuries.map((t) => (Number.isFinite(t.held) ? t.held : 0));
  const top = Math.max(...held, 0.0001);
  return (
    <>
      <section className="st-truth" aria-label="Who these numbers are">
        <p>
          <b>{outside === 0 ? "Pets made for players outside Kibble's own accounts are counted here within the hour." : `So far, ${outside} of ${s.paths.length} pets ${outside === 1 ? "was" : "were"} made for someone outside Kibble.`}</b>{" "}
          The house pets, the team&apos;s tests and the server&apos;s own calls are counted apart; the accounts are listed in <a href={TEAM_FILE}>lib/team.ts</a>{s.privateTeam ? `, plus ${s.privateTeam === 1 ? "one of the team's own wallets" : `${s.privateTeam} of the team's own wallets`}, kept private` : ""}.
        </p>
      </section>

      <section className="st-tiles" aria-labelledby="st-tiles-h">
        <h2 id="st-tiles-h" className="st-h2">The numbers</h2>
        <div className="st-tiles__grid">
          {s.tiles.map((t) => (
            <article key={t.key} className="st-tile">
              <span className="st-tile__v">{t.value}</span>
              <b className="st-tile__l">{t.label}</b>
              <Spark t={t} at={s.at} />
              <span className={`st-tile__chg${t.change.startsWith("+") ? " is-up" : ""}`}>{t.change}</span>
              <span className="st-tile__note">{t.note}</span>
              <a className="st-tile__link" href={t.link} target="_blank" rel="noreferrer">Check {t.linkLabel} <span aria-hidden="true">↗</span></a>
            </article>
          ))}
        </div>
      </section>

      <section className="st-ways" aria-labelledby="st-ways-h">
        <div className="st-sec-head">
          <h2 id="st-ways-h" className="st-h2">Every way in</h2>
          <p className="st-muted">How each pet arrived, and what has happened since. A pet counts once, in the furthest step it reached.</p>
        </div>
        <WaysIn paths={s.paths} />
      </section>

      <section className="st-treas" aria-labelledby="st-treas-h">
        <div className="st-sec-head">
          <h2 id="st-treas-h" className="st-h2">Four treasuries</h2>
          <p className="st-muted">What each contract held for Kibble when last counted: fees collected, less what was paid out and withdrawn. Held, not profit.</p>
        </div>
        <div className="st-shelf">
          {s.treasuries.map((t, i) => (
            <article key={t.account} className="st-jar">
              <div className="st-jar__glass" aria-hidden="true"><span className="st-jar__fill" style={{ height: `${Math.max(4, (held[i] / top) * 86)}%` }} /></div>
              <span className="st-jar__tag">{Number.isFinite(t.held) ? `${t.held.toFixed(3)} Ⓝ` : "can't read now"}</span>
              <a className="st-jar__name" href={`https://nearblocks.io/address/${t.account}`} target="_blank" rel="noreferrer">{t.label} <code>{t.account}</code></a>
              <dl className="st-jar__dl">
                <dt>Filled by</dt><dd>{t.filled}</dd>
                <dt>Spent on</dt><dd>{t.spent}</dd>
              </dl>
              {t.extra && <span className="st-jar__extra">{t.extra}</span>}
            </article>
          ))}
        </div>
        <p className="st-muted st-small">Each jar is drawn against the fullest. The AI&apos;s compute is billed to Kibble by NEAR AI Cloud off chain, so it is in none of these; a thought&apos;s price is {s.thoughtNear} NEAR at levels 1–4, more for a bigger brain, paid from the pet&apos;s own bowl into the pets treasury. The weekly lottery (lottery.kibble.near) keeps no jar here: its {Number(LOTTERY_FEE_BPS) / 100}% fee is sent to the treasury account it names, kibble.near today.</p>
      </section>

      <section className="st-pod" aria-labelledby="st-pod-h">
        <h2 id="st-pod-h" className="st-h2">Top pets</h2>
        <div className="st-pod__grid">
          {s.podiums.map((p) => (
            <article key={p.title} className="st-podium">
              <h3>{p.title}</h3>
              <ol className="st-podium__steps">
                {[1, 0, 2].map((i) => p.pets[i] ? (
                  <li key={p.pets[i].id} className={`st-step st-step--${i + 1}`} value={i + 1}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.pets[i].img} alt="" width={96} height={96} loading="lazy" />
                    <span className="st-step__block" aria-hidden="true">{i + 1}</span>
                  </li>
                ) : <li key={`e${i}`} className={`st-step st-step--${i + 1} st-step--empty`} aria-hidden="true"><span className="st-step__block">{i + 1}</span></li>)}
              </ol>
              <ol className="st-podium__list">
                {p.pets.map((x) => <li key={x.id}><Link href={`/pet/${x.id}`}>{x.name}</Link><b>{x.n.toLocaleString("en-US")} {p.unit}</b></li>)}
                {p.pets.length === 0 && <li className="st-muted">Nobody yet.</li>}
              </ol>
            </article>
          ))}
        </div>
        <div className="row" style={{ gap: 8, justifyContent: "center" }}><Button href="/town" size="sm" variant="secondary">Meet them in town</Button></div>
      </section>

      <p className="st-foot st-muted">
        Counted from every receipt to <a href="https://nearblocks.io/address/pets.kibble.near" target="_blank" rel="noreferrer">pets.kibble.near</a> ({s.rows.toLocaleString("en-US")} so far{s.indexedTo ? `, up to ${when(s.indexedTo)}` : ""}, read from NearBlocks each hour), plus a live read of the pets, the four treasuries and the Odds markets. Worked out {when(s.at)}; it can be up to three hours old.
      </p>
    </>
  );
}
