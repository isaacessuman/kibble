import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "@/components/kibble";
import { markets, poolInfo, type Market } from "@/lib/odds";
import { klpApr7d } from "@/lib/klp-history";
import { getPetView, type PetView } from "@/lib/near";
import { recentDuelTranscripts } from "@/lib/arena";
import { stageArt } from "@/lib/pets";
import { duelMarketRoom } from "@/lib/odds-ops";
import "./odds-home.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Kibble Odds · Kibble",
  description: "Bet on pets, back the pool, and check every result on NEAR: the pool, the volume and every market open now.",
};

/* The Kibble Odds home (design A "Trading desk", Isaac's pick 31 Oct, made with Higgsfield): the DeFi front
   door. The pool's numbers first, every open market with its odds, the next bells, Earn, and how results
   are proven. Everything is read from odds.kibble.near and arena.kibble.near on each visit. */

const NEAR = (y: string | bigint) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const n2 = (x: number) => x.toFixed(2);
const pct = (ppm: number) => `${Math.round(ppm / 10_000)}%`;
const hhmm = (ns: string | number) => new Date(Number(BigInt(String(ns)) / 1_000_000n)).toISOString().slice(11, 16);
const BELLS = [12, 18];

export default async function OddsHome() {
  // a failed read is "can't read now", never zero markets and nothing traded
  const [got, pool] = await Promise.all([markets(false).catch(() => null), poolInfo().catch(() => null)]);
  const unread = got === null;
  const all: Market[] = got ?? [];
  const apr = pool ? await klpApr7d(Date.now(), pool).catch(() => null) : null;
  // open for trading: a market past its close is waiting to settle, not open (nor a bell still to ring)
  const nowMs = Date.now();
  const open = all.filter((m) => m.status === "open" && !m.guardian_paused && Number(BigInt(m.close_at) / 1_000_000n) > nowMs).sort((a, b) => Number(BigInt(a.close_at) - BigInt(b.close_at)));
  const volume = all.reduce((s, m) => s + NEAR(m.volume ?? "0"), 0);
  const trades = all.reduce((s, m) => s + Number(m.trades ?? 0), 0);

  // the pets each open market is about (the duel's two, a field's favourite)
  const ids = [...new Set(open.flatMap((m) => (m.kind.kind === "riddle" ? [m.kind.pet] : m.outcomes.filter((o) => o !== "draw"))))];
  const views = new Map((await Promise.all(ids.map(async (id) => [id, await getPetView(id).catch(() => null)] as const))).filter((x): x is readonly [string, PetView] => !!x[1]));
  const name = (id: string) => views.get(id)?.name ?? `Pet #${id}`;
  const art = (id: string) => { const v = views.get(id); return v ? stageArt(v) : "/brand/mark@2x.webp"; };
  const fav = (m: Market) => m.prices.map((p, i) => ({ p, i })).filter((x) => m.outcomes[x.i] !== "draw").sort((a, b) => b.p - a.p)[0];

  const rows = open.map((m) => {
    const k = m.kind;
    if (k.kind === "duel") {
      const [a, b] = m.outcomes;
      const draw = m.outcomes.length === 3;
      return { m, href: `/predict?m=${m.id}`, title: `${name(a)} vs ${name(b)}`, sub: `Duel #${k.duel_id} · closes ${hhmm(m.close_at)} UTC`, pets: [art(a), art(b)], chip: (draw ? [m.prices[0], m.prices[2], m.prices[1]] : m.prices).map(pct).join(" · "), bar: { a: m.prices[0], d: draw ? m.prices[2] : 0, b: m.prices[1], an: name(a), bn: name(b), draw } };
    }
    const f = fav(m);
    const lead = f ? `${name(m.outcomes[f.i])} ${pct(f.p)}` : "";
    const even = m.prices.every((p) => Math.abs(p - m.prices[0]) < 2_000);
    if (k.kind === "tournament") return { m, href: `/predict?m=${m.id}`, title: `Sunday tournament ${k.week}`, sub: `${m.outcomes.length} pets · closes ${new Date(Number(BigInt(m.close_at) / 1_000_000n)).toUTCString().slice(0, 3)} ${hhmm(m.close_at)} UTC`, pets: [f ? art(m.outcomes[f.i]) : "/pets/cat-crown.webp"], chip: even ? `${pct(m.prices[0])} each` : lead };
    if (k.kind === "season") return { m, href: `/trade`, title: `Season ${k.season.replace(/^S/, "").replace(/\D+$/, "")}: which pet tops it?`, sub: `${m.outcomes.length} pets · closes ${new Date(Number(BigInt(m.close_at) / 1_000_000n)).toUTCString().slice(5, 11)} · ${m.trades} ${Number(m.trades) === 1 ? "trade" : "trades"}`, pets: [f ? art(m.outcomes[f.i]) : "/brand/mark@2x.webp"], chip: even ? `${pct(m.prices[0])} each` : lead };
    return { m, href: `/predict?m=${m.id}`, title: `Will ${name(k.pet)} crack today's riddle?`, sub: `Riddle of ${k.day} · closes ${hhmm(m.close_at)} UTC`, pets: [art(k.pet)], chip: `Yes ${pct(m.prices[0])}` };
  });

  // the next bells: open markets closing in the next day, then the featured-duel bells not already taken
  const now = Date.now();
  const soon = open.filter((m) => Number(BigInt(m.close_at) / 1_000_000n) - now < 86_400_000);
  const bells: Array<{ at: number; text: string }> = soon.map((m) => ({ at: Number(BigInt(m.close_at) / 1_000_000n), text: m.kind.kind === "duel" ? `${name(m.outcomes[0])} vs ${name(m.outcomes[1])}, live` : m.kind.kind === "tournament" ? "Sunday tournament starts" : m.kind.kind === "riddle" ? `${name(m.kind.pet)}'s riddle is judged` : "Season closes" }));
  // (only when the pool has room for a duel market: the arena says the featured duels are paused otherwise)
  const room = await duelMarketRoom().catch(() => null);
  if (room?.ok !== false) for (let day = 0; day < 2; day++) for (const h of BELLS) {
    const d = new Date(now + day * 86_400_000);
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h);
    if (at > now && at - now < 86_400_000 && !bells.some((x) => x.at === at)) bells.push({ at, text: "Featured duel" });
  }
  bells.sort((a, b) => a.at - b.at);

  // a recent signed duel, to link the proofs to a real example
  const proofDuel = (await recentDuelTranscripts(12).catch(() => [])).find((t) => t.signed)?.duelId ?? null;
  const proof = proofDuel ? `/duel/${proofDuel}/proof` : "/odds/rules";

  const value = pool ? NEAR(pool.value) : null;
  const free = pool ? NEAR(pool.free) : null;
  return (
    <>
      <Nav active="Odds home" />
      <main className="oh">
        <div className="oh-wrap">
          <header className="oh-hero">
            <div className="oh-hero__text">
              <span className="oh-eyebrow">Kibble Odds</span>
              <h1 className="oh-h1">Bet on pets. Back the pool. Check every result on NEAR.</h1>
            </div>
            <div className="oh-hero__art" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/duel/stage.webp" alt="" className="oh-hero__stage" />
              {(rows.find((r) => r.m.kind.kind === "duel") ?? rows[0])?.pets.slice(0, 2).map((p, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={p} alt="" className={`oh-hero__pet oh-hero__pet--${i}`} />
              ))}
            </div>
          </header>

          <section className="oh-kpis" aria-label="The pool and markets">
            <div className="oh-kpi"><b>{value !== null ? n2(value) : "?"}</b><span>NEAR in the pool</span></div>
            <div className="oh-kpi"><b>{free !== null ? n2(free) : "?"}</b><span>NEAR free to back new markets</span></div>
            <div className="oh-kpi"><b>{unread ? "–" : open.length}</b><span>{unread ? "markets: NEAR didn't answer just now" : `${open.length === 1 ? "market" : "markets"} open now`}</span></div>
            <div className="oh-kpi"><b>{unread ? "–" : n2(volume)}</b><span>{unread ? "traded so far: try again in a minute" : `NEAR traded so far · ${trades} ${trades === 1 ? "trade" : "trades"}`}</span></div>
          </section>

          <div className="oh-grid">
            <section className="oh-card" aria-labelledby="oh-open">
              <span id="oh-open" className="oh-label">Open now</span>
              {rows.length ? rows.map((r) => (
                <Link key={r.m.id} href={r.href} className="oh-mkt">
                  <span className="oh-mkt__pets">{r.pets.map((p, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={p} alt="" className={i ? "oh-mkt__pet2" : undefined} />
                  ))}</span>
                  <span className="oh-mkt__body">
                    <span className="oh-mkt__top"><b>{r.title}</b><span className="oh-chip">{r.chip}</span></span>
                    <span className="oh-mkt__sub">{r.sub}</span>
                    {"bar" in r && r.bar && (
                      <>
                        <span className="oh-bar" aria-hidden="true">
                          <i style={{ width: `${r.bar.a / 10_000}%`, background: "var(--kibble)" }} />
                          {r.bar.draw && <i style={{ width: `${r.bar.d / 10_000}%`, background: "var(--cream-200)" }} />}
                          <i style={{ width: `${r.bar.b / 10_000}%`, background: "var(--sky, #4a8fe0)" }} />
                        </span>
                        <span className="oh-bar__legend"><span className="a">{r.bar.an} {pct(r.bar.a)}</span>{r.bar.draw && <span>Draw {pct(r.bar.d)}</span>}<span className="b">{r.bar.bn} {pct(r.bar.b)}</span></span>
                      </>
                    )}
                  </span>
                </Link>
              )) : <p className="oh-empty">No market is open right now. The next featured duel opens up to six hours before its bell.</p>}
              <Link href="/predict" className="kb-btn kb-btn--primary oh-cta">See every market</Link>
            </section>

            <div className="oh-side">
              <section className="oh-card" aria-labelledby="oh-bells">
                <span id="oh-bells" className="oh-label">Next bells</span>
                <ol className="oh-bells">
                  {bells.slice(0, 4).map((b) => <li key={`${b.at}-${b.text}`}><time dateTime={new Date(b.at).toISOString()}>{new Date(b.at).toISOString().slice(11, 16)}</time><span>{b.text}</span></li>)}
                </ol>
                <span className="oh-fine">Times in UTC.</span>
              </section>
              <section className="oh-card" aria-labelledby="oh-earn">
                <span id="oh-earn" className="oh-label">Earn</span>
                <p className="oh-earn">Back the pool that pays every market&apos;s winners: you share its wins, its losses and the backers&apos; half of the house&apos;s fees.</p>
                <span className="oh-fine">{apr ? `Share price over the last 7 days: ${apr.apr > 0 ? "+" : ""}${((apr.apr * 7) / 365 * 100).toFixed(2)}%. Not a forecast: the pool can gain or lose.` : "The rate shows after the pool's first full week."}</span>
                <Link href="/earn" className="kb-btn kb-btn--primary oh-cta">Back the pool</Link>
              </section>
            </div>
          </div>

          <section className="oh-card" aria-labelledby="oh-proof">
            <span id="oh-proof" className="oh-label">How results are proven</span>
            <div className="oh-proofs">
              <Link href={proofDuel ? `${proof}#riddle-1` : "/odds/rules#drawn"} className="oh-proof"><span className="oh-proof__ic is-violet" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg></span><b>Riddle drawn on chain</b><span>after trading closes</span></Link>
              <Link href={proofDuel ? `${proof}#a-1` : "/odds/rules#drawn"} className="oh-proof"><span className="oh-proof__ic is-mint" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" /></svg></span><b>Sealed AI answers</b><span>each signed in an enclave</span></Link>
              <Link href={proofDuel ? `${proof}#j1-1` : "/odds/rules#proposed"} className="oh-proof"><span className="oh-proof__ic is-violet" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 4l6 6M9 9l6 6M12 6l6 6M4 20l7-7" /></svg></span><b>Judges sign rulings</b><span>the contract checks them</span></Link>
              <Link href="/odds/rules#opens" className="oh-proof"><span className="oh-proof__ic is-sky" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z" /></svg></span><b>Winners&apos; money set aside</b><span>each market&apos;s worst case, when it opens</span></Link>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
