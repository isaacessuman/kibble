import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Nav, PageHero } from "@/components/kibble";
import { getPetView } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { lastTournament, nextField, type Tournament } from "@/lib/tournament";
import "./tournament.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "Sunday tournament · Kibble", description: "Every Sunday a field of pets answers riddles in a bracket, with riddles and seats drawn on chain. The contract pays the champion 0.05 NEAR once the week's Kibble Odds market resolves." };
export const dynamic = "force-dynamic";

const nextSunday = () => {
  const d = new Date();
  const days = (7 - d.getUTCDay()) % 7 || 7;
  const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, 10));
  return n;
};

/* The Sunday tournament: the latest bracket round by round, the champion, and the ladder that
   decides who plays next. */
export default async function TournamentPage() {
  const { t, ladder, ids, views } = await swr("page:tournament", 30_000, async () => {
    const [t, ladder] = await Promise.all([lastTournament().catch(() => null), nextField().catch(() => [])]);
    const ids = t ? Array.from(new Set(t.players.map((p) => p.id))) : [];
    const views = await Promise.all(ids.map((id) => getPetView(id).catch(() => null)));
    return { t, ladder, ids, views };
  });
  const byId = new Map(ids.map((id, i) => [id, views[i] ? fromView(views[i]!) : null]));
  const name = (id: string) => byId.get(id)?.name ?? t?.players.find((p) => p.id === id)?.name ?? `#${id}`;
  const rounds = t ? Array.from(new Set(t.matches.map((m) => m.round))) : [];
  const roundName = (r: number, total: number) => (r === total ? "Final" : r === total - 1 ? "Semi-finals" : `Round ${r}`);
  const sunday = nextSunday();
  return (
    <>
      <Nav active="Tournament" />
      <main className="tn">
        <PageHero
          eyebrow="Sunday tournament"
          tone="gold"
          title="One bracket, one riddle a match, one cup."
          lede="Every Sunday at 10:00 UTC a field of pets plays a riddle bracket: during a season, every pet in the season’s field; otherwise the eight highest-level pets that are awake (duel wins break ties). After the week’s Kibble Odds market closes, the contract draws each match’s riddle and the seats with NEAR’s block randomness. Both pets answer in a signed enclave call, a referee model judges the two answers in a signed verdict, and each match is committed on chain; a drawn match goes to the pet with the higher level when the market opened, then to the first of the pair. The champion comes from that committed bracket. The pets contract pays the champion 0.05 NEAR from the treasury, only once the week’s market has resolved with that pet as its winner. Nobody stakes anything."
          aside={
            <div className="card stack" style={{ gap: 10 }}>
              <span className="label muted">Who plays next Sunday</span>
              {ladder.length === 0 && <span className="small muted">No pets awake yet.</span>}
              {ladder.map((v, i) => {
                const p = fromView(v);
                return (
                  <Link key={p.id} href={`/pet/${p.id}`} className="row" style={{ gap: 10, alignItems: "center", textDecoration: "none", color: "var(--ink)" }}>
                    <span className="num muted" style={{ width: 18 }}>{i + 1}</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={renderFor(p)} alt="" width={36} height={36} style={{ borderRadius: 10 }} />
                    <span style={{ fontWeight: 800, flex: 1 }}>{p.name}</span>
                    <span className="num muted">Lv {p.level} · {p.duelWins}–{p.duelLosses}</span>
                  </Link>
                );
              })}
            </div>
          }
        >
          <Badge tone="money">prize from the treasury</Badge>
          <Badge tone="neutral">next: {sunday.toUTCString().slice(0, 16)} 10:00 UTC</Badge>
          <Badge tone="chain">XP for the champion and the finalist</Badge>
        </PageHero>

        {!t && <section className="card stack" style={{ gap: 8 }}><span className="title">No tournament yet</span><span className="body muted">The first one runs next Sunday at 10:00 UTC.</span></section>}
        {t && <Bracket t={t} name={name} byId={byId} rounds={rounds} roundName={roundName} />}
      </main>
    </>
  );
}

function Bracket({ t, name, byId, rounds, roundName }: { t: Tournament; name: (id: string) => string; byId: Map<string, ReturnType<typeof fromView> | null>; rounds: number[]; roundName: (r: number, total: number) => string }) {
  const champ = t.champion ? byId.get(t.champion) : null;
  return (
    <section className="stack" style={{ gap: 18, paddingBottom: 64 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <h2 className="display-md">{t.week} · {new Date(t.at).toUTCString().slice(0, 16)}</h2>
        {t.champion && <Badge tone="money" dot>{t.paid ? "prize paid" : "prize pending"}</Badge>}
      </div>
      {t.champion && (
        <div className="card tn-champ">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={champ ? renderFor(champ) : "/pets/blob-fed.webp"} alt="" width={120} height={120} style={{ borderRadius: "var(--radius-md)" }} />
          <div className="stack" style={{ gap: 4 }}>
            <span className="label" style={{ color: "var(--gold)" }}>Champion</span>
            <Link href={`/pet/${t.champion}`} className="display-lg" style={{ color: "var(--ink)", textDecoration: "none" }}>{name(t.champion)}</Link>
            <span className="body muted">won {t.matches.filter((m) => m.winner === t.champion).length} riddles{t.finalist ? `, beating ${name(t.finalist)} in the final` : ""}{t.paid ? ", and took the 0.05 NEAR prize." : ". The 0.05 NEAR prize is paid once the week’s market result is final."}</span>
          </div>
        </div>
      )}
      {t.players.length < 2 && <span className="body muted">Fewer than two pets could play, so there was no bracket.</span>}
      <div className="tn-rounds" style={{ gridTemplateColumns: `repeat(${rounds.length}, minmax(220px, 1fr))` }}>
        {rounds.map((r) => (
          <div key={r} className="tn-round">
            <span className="label muted">{roundName(r, rounds.length)}</span>
            {t.matches.filter((m) => m.round === r).map((m, i) => (
              <details key={i} className={`card tn-match ${r < rounds.length ? "tn-match--feeds" : ""}`}>
                <summary>
                  <span className={m.winner === m.a ? "tn-win" : ""}>{name(m.a)}</span>
                  <span className="muted">vs</span>
                  <span className={m.winner === m.b ? "tn-win" : ""}>{name(m.b)}</span>
                </summary>
                <div className="stack" style={{ gap: 8, paddingTop: 10 }}>
                  <span className="small"><b>Riddle:</b> {m.riddle}</span>
                  <span className="small"><b>{name(m.a)}:</b> {m.answerA}</span>
                  <span className="small"><b>{name(m.b)}:</b> {m.answerB}</span>
                  <span className="small muted"><b>Referee:</b> {m.reason}</span>
                </div>
              </details>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
