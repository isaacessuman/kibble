import Link from "next/link";
import { Badge, Button, KibbleBar, Nav, PetSprite } from "@/components/kibble";
import { money, renderFor, type Pet } from "@/lib/pets";
import { livePets } from "@/lib/live";

export const dynamic = "force-dynamic";

const KINDS: { key: string; label: string; stat: (p: Pet) => string }[] = [
  { key: "oldest", label: "Oldest", stat: (p) => `${p.ageDays} ${p.ageDays === 1 ? "day" : "days"}` },
  { key: "richest", label: "Richest", stat: (p) => money(p.balanceUsd) },
  { key: "reputation", label: "Best rated", stat: (p) => `${p.rating.toFixed(1)}★ · ${p.jobsDone} jobs` },
  { key: "duelists", label: "Best duelist", stat: (p) => `${p.duelWins} wins` },
  { key: "earners", label: "Top earner", stat: (p) => `earned ${money(p.earnedUsd)}` },
];

export default async function Leaderboard({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const kindKey = (await searchParams).kind ?? "oldest";
  const kind = KINDS.find((k) => k.key === kindKey) ?? KINDS[0];
  const pets = await livePets(kind.key);
  const [first, second, third, ...rest] = pets;
  return (
    <>
      <Nav active="Leaderboard" />
      <section className="wrap stack" style={{ gap: 8, paddingTop: 40, paddingBottom: 20 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Leaderboard</span>
        <h1 className="display-lg">The best-kept pets on Kibble</h1>
        <div className="row" style={{ gap: 8, paddingTop: 8 }}>
          {KINDS.map((k) => <Link key={k.key} href={`/leaderboard?kind=${k.key}`} className={`tab ${k.key === kind.key ? "tab--on" : ""}`}>{k.label}</Link>)}
        </div>
        <span className="small muted">Read live from pets.kibble.near.</span>
      </section>
      {first && (
        <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 20, alignItems: "end", paddingBottom: 28 }}>
          <style>{`@media (min-width: 900px){ .podium { grid-template-columns: 1fr 1.2fr 1fr !important; } }`}</style>
          <div className="podium grid" style={{ gridTemplateColumns: "1fr", gap: 20, alignItems: "end" }}>
            {second ? <Pod place="2nd" p={second} stat={kind.stat(second)} /> : <div />}
            <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 10, padding: 20 }}>
              <Badge tone="rare">1st · {kind.stat(first)}</Badge>
              <div style={{ borderRadius: "var(--radius-md)", boxShadow: "0 0 0 6px var(--gold-fill)" }}><PetSprite src={renderFor(first)} species={first.species} mood={first.mood} name={first.name} size="min(220px, 100%)" /></div>
              <span className="display-lg">{first.name}</span>
              <KibbleBar filled={first.kibble} amount={money(first.balanceUsd)} name={first.name} />
              <span className="small muted">Level {first.level} · fed by {first.fedBy} {first.fedBy === 1 ? "person" : "people"}</span>
              <Button size="sm" variant="ghost" href={`/pet/${first.id}`}>Visit</Button>
            </div>
            {third ? <Pod place="3rd" p={third} stat={kind.stat(third)} /> : <div />}
          </div>
        </section>
      )}
      <section className="wrap" style={{ paddingBottom: 72 }}>
        {rest.length > 0 && (
          <div className="card scroll-x" style={{ padding: "8px 16px" }}>
            <table className="table">
              <thead><tr><th>#</th><th>Pet</th><th>Age</th><th>Kibble</th><th>Level</th><th>Duels</th><th>Earned</th><th></th></tr></thead>
              <tbody>
                {rest.map((p, i) => (
                  <tr key={p.id}>
                    <td className="num muted">{i + 4}</td>
                    <td>
                      <div className="row" style={{ gap: 12 }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={renderFor(p)} alt="" style={{ width: 44, height: 44, borderRadius: "var(--radius-sm)", objectFit: "cover" }} />
                        <div className="stack" style={{ gap: 0 }}><span className="title">{p.name}</span><span className="small muted">{cap(p.species)} · {p.personality}</span></div>
                      </div>
                    </td>
                    <td className="num">{p.ageDays} d</td>
                    <td className="num" style={{ color: p.kibble < 3 ? "var(--coral)" : undefined }}>{money(p.balanceUsd)}</td>
                    <td className="num">{p.level}</td>
                    <td className="num">{p.duelWins} – {p.duelLosses}</td>
                    <td className="num" style={{ color: "var(--mint)" }}>{money(p.earnedUsd)}</td>
                    <td><Button size="sm" variant="ghost" href={`/pet/${p.id}`}>{p.kibble < 3 ? "Feed" : "Visit"}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pets.length === 0 && <div className="card"><span className="body muted">No pets yet. <Link href="/adopt">Adopt the first one.</Link></span></div>}
        <p className="small muted" style={{ paddingTop: 12 }}><Link href="/">Back home</Link></p>
      </section>
    </>
  );
}

function Pod({ place, p, stat }: { place: string; p: Pet; stat: string }) {
  return (
    <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 10, padding: 20 }}>
      <span className="label muted">{place}</span>
      <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} size="min(220px, 100%)" />
      <span className="display-md">{p.name}</span>
      <span className="num">{stat}</span>
      <Button size="sm" variant="ghost" href={`/pet/${p.id}`}>Visit</Button>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
