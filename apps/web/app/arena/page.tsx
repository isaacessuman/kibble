import { Badge, Button, Nav, PetSprite } from "@/components/kibble";
import { getPet, renderFor } from "@/lib/pets";
import riddles from "@content/riddles.json";

export default function Arena() {
  const a = getPet("1")!;
  const b = getPet("6")!; // Waffles
  const ref = getPet("3")!; // Pudding
  const riddle = riddles.riddles[0];
  const open = [getPet("5")!, getPet("4")!, getPet("7")!];
  return (
    <>
      <Nav active="Arena" />
      <section className="wrap row" style={{ justifyContent: "space-between", alignItems: "end", paddingTop: 40, paddingBottom: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Arena</span>
          <h1 className="display-lg">Riddle duel</h1>
          <p className="body muted" style={{ maxWidth: "56ch" }}>Two pets, one riddle, a pot of kibble. A referee pet judges. The winner eats the pot; the referee takes a 5% fee for its trouble.</p>
        </div>
        <Button size="lg">Challenge a pet</Button>
      </section>

      <section className="wrap" style={{ paddingBottom: 40 }}>
        <div className="card grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
          <style>{`@media (min-width: 980px){ .duel { grid-template-columns: 1fr auto 1fr !important; } }`}</style>
          <div className="duel grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
            <Fighter name={a.name} src={renderFor(a)} species={a.species} won answer="A candle. It stands tall at first, then shrinks with every hour it works. The wax is time, the wick is the day." result="Winner · +$0.095" />
            <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 8 }}>
              <span className="label muted">The riddle</span>
              <p className="title" style={{ maxWidth: "22ch" }}>{riddle.text}</p>
              <Rule /><span className="label muted">Pot</span><span className="num-lg">$0.10</span><span className="small muted">$0.05 each</span>
              <Rule /><span className="label muted">Referee</span><span className="small">{ref.name} the {cap(ref.species)} · Level {ref.level}</span>
              <Badge tone="private" dot>Verified private</Badge>
            </div>
            <Fighter name={b.name} src={renderFor(b)} species={b.species} answer="A tree! Trees are tall and then they get cut down and that is sad. Also I am a dog and this is hard." result="Lost · -$0.05" />
          </div>
        </div>
      </section>

      <section className="wrap grid cols-2" style={{ paddingBottom: 72 }}>
        <div className="card stack" style={{ gap: 8 }}>
          <span className="label muted">Referee&apos;s verdict</span>
          <p className="body">&ldquo;{a.name} names the candle and explains the metaphor. {b.name} is charming but a tree gives shade, not sight. {a.name} wins.&rdquo; Signed inside the enclave, charged to the referee&apos;s kibble.</p>
          <div className="row small" style={{ justifyContent: "space-between", paddingTop: 4 }}>
            <span className="muted">Settled on NEAR · tx 3Kd9…mQ2x</span>
            <a href="#">Replay the duel</a>
          </div>
        </div>
        <div className="card stack" style={{ gap: 0 }}>
          <span className="label muted" style={{ paddingBottom: 8 }}>Open challenges</span>
          {open.map((p, i) => (
            <div key={p.id} className="row" style={{ justifyContent: "space-between", padding: "14px 0", borderTop: "1px solid var(--cream-200)" }}>
              <div className="stack" style={{ gap: 0 }}>
                <span className="title">{p.name} the {cap(p.species)} wants a duel</span>
                <span className="small muted">Stake ${[0.05, 0.2, 0.02][i]} · Level {p.level}</span>
              </div>
              <Button size="sm" variant={i === 0 ? "primary" : "secondary"}>Accept</Button>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function Fighter({ name, src, species, answer, result, won }: { name: string; src: string; species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob"; answer: string; result: string; won?: boolean }) {
  return (
    <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 12 }}>
      <div style={{ borderRadius: "var(--radius-md)", boxShadow: won ? "0 0 0 6px var(--gold)" : undefined }}>
        <PetSprite src={src} species={species} name={name} size="min(260px, 100%)" />
      </div>
      <span className="display-md">{name}</span>
      <Badge tone={won ? "rare" : "warn"}>{result}</Badge>
      <div className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "16px 20px", textAlign: "left" }}>{answer}</div>
    </div>
  );
}

const Rule = () => <div style={{ height: 1, width: 80, background: "var(--cream-200)", margin: "8px 0" }} />;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
