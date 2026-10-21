import Link from "next/link";
import { Badge, Button, KibbleBar, Nav, PetSprite } from "@/components/kibble";
import { allPets, money, renderFor } from "@/lib/pets";

export default function Leaderboard() {
  const byAge = [...allPets()].sort((a, b) => b.ageDays - a.ageDays);
  const [first, second, third, ...rest] = byAge;
  return (
    <>
      <Nav active="Leaderboard" />
      <section className="wrap stack" style={{ gap: 8, paddingTop: 40, paddingBottom: 20 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Leaderboard</span>
        <h1 className="display-lg">The best-kept pets on Kibble</h1>
        <div className="row" style={{ gap: 8, paddingTop: 8 }}>
          {["Oldest", "Richest", "Most fed by strangers", "Best duelist", "Top earner"].map((t, i) => <button key={t} type="button" className={`tab ${i === 0 ? "tab--on" : ""}`}>{t}</button>)}
        </div>
      </section>
      <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 20, alignItems: "end", paddingBottom: 28 }}>
        <style>{`@media (min-width: 900px){ .podium { grid-template-columns: 1fr 1.2fr 1fr !important; } }`}</style>
        <div className="podium grid" style={{ gridTemplateColumns: "1fr", gap: 20, alignItems: "end" }}>
          <Pod place="2nd" p={second} />
          <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 10, padding: 20 }}>
            <Badge tone="rare">1st · {first.ageDays} days</Badge>
            <div style={{ borderRadius: "var(--radius-md)", boxShadow: "0 0 0 6px var(--gold)" }}><PetSprite src={renderFor(first)} species={first.species} mood={first.mood} name={first.name} size="min(220px, 100%)" /></div>
            <span className="display-lg">{first.name}</span>
            <KibbleBar filled={first.kibble} amount={money(first.balanceUsd)} name={first.name} />
            <span className="small muted">kept by {first.owner} · fed by {first.fedBy} people</span>
          </div>
          <Pod place="3rd" p={third} />
        </div>
      </section>
      <section className="wrap" style={{ paddingBottom: 72 }}>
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
                      <div className="stack" style={{ gap: 0 }}><span className="title">{p.name}</span><span className="small muted">{cap(p.species)} · {p.owner}</span></div>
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
        <p className="small muted" style={{ paddingTop: 12 }}><Link href="/">Back home</Link></p>
      </section>
    </>
  );
}

function Pod({ place, p }: { place: string; p: ReturnType<typeof allPets>[number] }) {
  return (
    <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 10, padding: 20 }}>
      <span className="label muted">{place}</span>
      <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} size="min(220px, 100%)" />
      <span className="display-md">{p.name}</span>
      <span className="num">{p.ageDays} days</span>
      <span className="small muted">kept by {p.owner}</span>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
