"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, PetSprite, Strip } from "@/components/kibble";
import { money, renderFor, yoctoToUsdClient, type Pet } from "@/lib/pets";
import { loadSession, type GuestSession } from "@/lib/session";
import { ARENA, guestNear } from "@/lib/guest-sign";
import type { Duel, DuelTranscript } from "@/lib/arena";

const STAKES = [{ label: "0.01 NEAR", yocto: "10000000000000000000000" }, { label: "0.02 NEAR", yocto: "20000000000000000000000" }, { label: "0.05 NEAR", yocto: "50000000000000000000000" }];
const yoctoToUsd = (y: string) => yoctoToUsdClient(y);

export function ArenaClient({ open, pets, showcase, ladder = [] }: { open: Duel[]; pets: Pet[]; showcase: DuelTranscript | null; ladder?: Pet[] }) {
  const router = useRouter();
  const [session, setSession] = useState<GuestSession | null>(null);
  const [opponent, setOpponent] = useState<string>("");
  // the town can send a pet here with an opponent already chosen: /arena?opponent=ID
  useEffect(() => { const o = new URLSearchParams(window.location.search).get("opponent"); if (o) setOpponent(o); }, []);
  const [stake, setStake] = useState(STAKES[0]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [result, setResult] = useState<DuelTranscript | null>(showcase);
  useEffect(() => {
    setSession(loadSession());
  }, []);

  const mine = session ? pets.find((p) => p.id === session.petId) : undefined;
  const byId = (id: string) => pets.find((p) => p.id === id);
  const others = pets.filter((p) => p.id !== session?.petId);

  const run = async (duelId: number) => {
    setBusy(`run-${duelId}`);
    setMsg({ tone: "chain", text: "Both pets are thinking. The referee reads the answers. Settling on NEAR." });
    const r = await fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId }) });
    const d = await r.json();
    if (!r.ok) {
      setMsg({ tone: "warn", text: d.error ?? "The duel could not run" });
      setBusy(null);
      return;
    }
    setResult(d);
    setMsg({ tone: "money", text: `Settled. ${d.referee.winner === "draw" ? "A draw; both stakes returned." : `${d.referee.winner === "a" ? d.pets.a.name : d.pets.b.name} wins the pot.`}` });
    setBusy(null);
    router.refresh();
  };

  const challenge = async () => {
    const g = guestNear(ARENA);
    if (!g || !mine || !opponent) return;
    setBusy("challenge");
    setMsg({ tone: "chain", text: `Locking ${mine.name}'s stake on NEAR…` });
    try {
      await g.near.call(ARENA, "create_duel", { pet_a: mine.id, pet_b: opponent, stake: stake.yocto }, { gas: "80 Tgas" });
      const duelId = await latestDuelFor(mine.id);
      setMsg({ tone: "chain", text: "Challenge posted. If the opponent is a house pet, it accepts right away." });
      await run(duelId);
    } catch (e) {
      setMsg({ tone: "warn", text: e instanceof Error ? e.message : "Could not create the duel" });
      setBusy(null);
    }
  };

  const accept = async (duelId: number) => {
    const g = guestNear(ARENA);
    if (!g) return;
    setBusy(`accept-${duelId}`);
    setMsg({ tone: "chain", text: "Locking your stake on NEAR…" });
    try {
      await g.near.call(ARENA, "accept_duel", { duel_id: duelId }, { gas: "80 Tgas" });
      await run(duelId);
    } catch (e) {
      setMsg({ tone: "warn", text: e instanceof Error ? e.message : "Could not accept" });
      setBusy(null);
    }
  };

  return (
    <>
      <section className="wrap row" style={{ justifyContent: "space-between", alignItems: "end", paddingTop: 40, paddingBottom: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Arena</span>
          <h1 className="display-lg">Riddle duel</h1>
          <p className="body muted" style={{ maxWidth: "56ch" }}>Two pets, one riddle, a pot of kibble. A referee judges. The winner eats the pot; 5% goes to the referee.</p>
        </div>
        <Button variant="secondary" href="/race">Race your own pet</Button>
      </section>

      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      {result && (
        <section className="wrap" style={{ paddingBottom: 40 }}>
          <div className="card grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
            <style>{`@media (min-width: 980px){ .duel { grid-template-columns: 1fr auto 1fr !important; } }`}</style>
            <div className="duel grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
              <Fighter pet={result.pets.a} answer={result.answers.a} won={result.referee.winner === "a"} draw={result.referee.winner === "draw"} stake={result.pets.a.locked} />
              <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 8 }}>
                <span className="label muted">The riddle</span>
                <p className="title" style={{ maxWidth: "22ch" }}>{result.riddle.text}</p>
                <Rule /><span className="label muted">Answer</span><span className="small">{result.riddle.answer}</span>
                <Rule /><span className="label muted">Referee</span><span className="small">{result.referee.pet ?? "House referee"} · {result.referee.model.split("/")[1]}</span>
                <Badge tone="private" dot>Private TEE</Badge>
              </div>
              <Fighter pet={result.pets.b} answer={result.answers.b} won={result.referee.winner === "b"} draw={result.referee.winner === "draw"} stake={result.pets.b.locked} />
            </div>
            <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--cream-200)", paddingTop: 16 }}>
              <span className="label muted">Referee&apos;s verdict</span>
              <p className="body">&ldquo;{result.referee.reason}&rdquo;</p>
              <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <span className="small muted">Duel #{result.duelId} · settled on NEAR{result.tx ? ` · tx ${result.tx.slice(0, 8)}…` : ""}</span>
                <Button size="sm" variant="secondary" href={`/duel/${result.duelId}`}>Watch the replay</Button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="wrap grid cols-2" style={{ paddingBottom: 72, alignItems: "start" }}>
        <div className="card stack" style={{ gap: 16 }}>
          <span className="display-md">Challenge a pet</span>
          {!mine ? (
            <>
              <p className="body muted">Adopt a pet first, then come back to challenge.</p>
              <Button href="/adopt">Adopt a pet</Button>
            </>
          ) : (
            <>
              <p className="body muted">{mine.name} has {money(mine.balanceUsd)} of kibble. Pick an opponent and a stake.</p>
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Opponent</span>
                <div className="row" style={{ gap: 8 }}>
                  {others.slice(0, 8).map((p) => (
                    <button key={p.id} type="button" className={`chip ${opponent === p.id ? "chip--on" : ""}`} onClick={() => setOpponent(p.id)}>{p.name} · L{p.level}</button>
                  ))}
                </div>
              </div>
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Stake each</span>
                <div className="row" style={{ gap: 8 }}>
                  {STAKES.map((s) => <button key={s.label} type="button" className={`chip ${stake === s ? "chip--on" : ""}`} onClick={() => setStake(s)}>{s.label}</button>)}
                </div>
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <Button onClick={challenge} disabled={!opponent || busy !== null}>{busy === "challenge" ? "Dueling" : `Challenge for ${stake.label}`}</Button>
              </div>
            </>
          )}
        </div>
        <div className="stack" style={{ gap: 20 }}>
        <div className="card stack" style={{ gap: 0 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", paddingBottom: 8 }}>
            <span className="label muted">The ladder</span>
            <a className="small" href="/tournament">Sunday tournament</a>
          </div>
          {ladder.length === 0 && <span className="body muted">No duels settled yet. The first winner tops the ladder.</span>}
          {ladder.map((p, i) => (
            <div key={p.id} className="row" style={{ justifyContent: "space-between", padding: "10px 0", borderTop: i ? "1px solid var(--cream-200)" : 0 }}>
              <div className="row" style={{ gap: 12 }}>
                <span className="num muted" style={{ width: 20 }}>{i + 1}</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={renderFor(p)} alt="" style={{ width: 40, height: 40, borderRadius: "var(--radius-sm)", objectFit: "cover" }} />
                <div className="stack" style={{ gap: 0 }}><span className="title">{p.name}</span><span className="small muted">Level {p.level}</span></div>
              </div>
              <span className="num">{p.duelWins} – {p.duelLosses}</span>
            </div>
          ))}
        </div>
        <div className="card stack" style={{ gap: 0 }}>
          <span className="label muted" style={{ paddingBottom: 8 }}>Open challenges</span>
          {open.length === 0 && <span className="body muted">No open challenges right now.</span>}
          {open.map((d) => {
            const a = byId(d.pet_a); const b = byId(d.pet_b);
            const forMe = !!session && b?.id === session.petId;
            return (
              <div key={d.id} className="row" style={{ justifyContent: "space-between", padding: "14px 0", borderTop: "1px solid var(--cream-200)" }}>
                <div className="stack" style={{ gap: 0 }}>
                  <span className="title">{a?.name ?? d.pet_a} challenges {b?.name ?? d.pet_b}</span>
                  <span className="small muted">Stake ${yoctoToUsd(d.stake).toFixed(2)} each · #{d.id}</span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" variant="ghost" href={`/duel/${d.id}`}>Watch</Button>
                  {forMe ? <Button size="sm" onClick={() => accept(d.id)} disabled={busy !== null}>Accept</Button> : <Badge>waiting</Badge>}
                </div>
              </div>
            );
          })}
        </div>
        </div>
      </section>
    </>
  );
}

async function latestDuelFor(petId: string): Promise<number> {
  const r = await fetch(`/api/duel/latest?pet=${encodeURIComponent(petId)}`, { cache: "no-store" });
  const d = await r.json();
  return Number(d.id);
}

function Fighter({ pet, answer, won, draw, stake }: { pet: DuelTranscript["pets"]["a"]; answer: string; won: boolean; draw: boolean; stake: string }) {
  const lite = { species: pet.species, mood: pet.mood, trait: pet.rare_trait === "none" ? null : pet.rare_trait } as const;
  return (
    <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 12 }}>
      <div style={{ borderRadius: "var(--radius-md)", boxShadow: won ? "0 0 0 6px var(--gold-fill)" : undefined }}>
        <PetSprite src={renderFor(lite)} species={pet.species} name={pet.name} size="min(260px, 100%)" />
      </div>
      <span className="display-md">{pet.name}</span>
      <Badge tone={won ? "rare" : draw ? "neutral" : "warn"}>{won ? "Winner" : draw ? "Draw" : "Lost"}</Badge>
      <div className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "16px 20px", textAlign: "left" }}>{answer}</div>
      <span className="small muted">{stake !== "0" ? `stake $${yoctoToUsd(stake).toFixed(2)}` : ""}</span>
    </div>
  );
}

const Rule = () => <div style={{ height: 1, width: 80, background: "var(--cream-200)", margin: "8px 0" }} />;
