import { Badge, Button, KibbleBar, Nav, PetSprite } from "@/components/kibble";
import { allPets, money, renderFor } from "@/lib/pets";

const PRICES: Record<string, number> = { Pudding: 24, Gizmo: 12, Pickle: 4.5, Mochi: 1.5, Waffles: 6 };

export default function Market() {
  const listed = allPets().filter((p) => PRICES[p.name] !== undefined);
  return (
    <>
      <Nav active="Market" />
      <section className="wrap row" style={{ justifyContent: "space-between", alignItems: "end", paddingTop: 40, paddingBottom: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Market</span>
          <h1 className="display-lg">Pets looking for a new home</h1>
          <p className="body muted" style={{ maxWidth: "60ch" }}>A pet is never worth less than the kibble in its belly. Everything comes with it: its money, its memory, its traits and its record.</p>
        </div>
        <Button variant="secondary">List one of my pets</Button>
      </section>
      <section className="wrap row" style={{ gap: 8, paddingBottom: 16 }}>
        {["All · 38", "Rare traits", "Over 30 days", "Earners", "Under $5"].map((t, i) => <button key={t} type="button" className={`tab ${i === 0 ? "tab--on" : ""}`}>{t}</button>)}
      </section>
      <section className="wrap grid cols-4" style={{ paddingBottom: 72, gap: 20 }}>
        {listed.map((p, i) => (
          <div key={p.id} className="card stack" style={{ padding: 16, gap: 12 }}>
            <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} size="100%" />
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="display-md">{p.name}</span><span className="label muted">{cap(p.species)}</span>
            </div>
            <KibbleBar filled={p.kibble} amount={money(p.balanceUsd)} name={p.name} />
            <div className="row" style={{ gap: 6 }}>
              {p.trait && <Badge tone="rare">{cap(p.trait)}</Badge>}
              {p.mood === "hungry" && <Badge tone="warn" dot>Hungry</Badge>}
              <Badge>Level {p.level}</Badge><Badge>{p.ageDays} days</Badge>
            </div>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="num-lg">{money(PRICES[p.name])}</span>
              <span className="small muted">incl. {money(p.balanceUsd)} kibble</span>
            </div>
            <Button variant={i === 0 ? "primary" : "secondary"}>Adopt {p.name}</Button>
          </div>
        ))}
        <div className="stack" style={{ justifyContent: "center", alignItems: "center", textAlign: "center", gap: 8, background: "var(--cream-000)", border: "2px dashed var(--cream-200)", borderRadius: "var(--radius-lg)", padding: 24 }}>
          <span className="display-md">Sell with its story</span>
          <span className="body muted">Memory, record and kibble travel with the pet. 3% goes to the kibble jar.</span>
          <Button variant="ghost">List a pet</Button>
        </div>
      </section>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
