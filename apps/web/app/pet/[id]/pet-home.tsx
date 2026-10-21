"use client";

import { useState } from "react";
import { Badge, Button, ChatBubble, KibbleBar, PetSprite, Strip } from "@/components/kibble";
import { kibbleFor, money, moodFor, personalityFor, renderFor, type Pet } from "@/lib/pets";

type Msg = { from: "pet" | "you"; text: string; cost?: string };

const COST_USD = 0.004;

/** The pet home: device on the left, chat on the right. Until the brain service exists the pet
 *  answers from its personality's sample lines, and every reply still burns kibble locally. */
export function PetHome({ pet: initial }: { pet: Pet }) {
  const persona = personalityFor(initial.personality);
  const [balance, setBalance] = useState(initial.balanceUsd);
  const [msgs, setMsgs] = useState<Msg[]>([
    { from: "you", text: "Morning. Did you miss me?" },
    { from: "pet", text: persona?.samples.fed ?? "Hello.", cost: "-$0.004" },
  ]);
  const [draft, setDraft] = useState("");
  const kibble = kibbleFor(balance);
  const mood = moodFor(kibble);
  const pet = { ...initial, balanceUsd: balance, kibble, mood };
  const moodLabel = { content: "Content", hungry: "Hungry", sad: "Neglected", asleep: "Asleep" }[mood];
  const moodTone = { content: "money", hungry: "warn", sad: "warn", asleep: "neutral" } as const;

  const send = () => {
    const text = draft.trim();
    if (!text || mood === "asleep") return;
    const next = Math.max(0, balance - COST_USD);
    const reply = pick(persona, kibbleFor(next));
    setMsgs((m) => [...m, { from: "you", text }, { from: "pet", text: reply, cost: `-$${COST_USD.toFixed(3)}` }]);
    setBalance(next);
    setDraft("");
  };
  const feed = (usd: number) => {
    const wasAsleep = mood === "asleep";
    setBalance((b) => b + usd * 0.98);
    if (wasAsleep && persona) setMsgs((m) => [...m, { from: "pet", text: persona.samples.wake }]);
  };
  const starve = () => setBalance(0);

  return (
    <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 32, paddingTop: 32, paddingBottom: 32, alignItems: "start" }}>
      <style>{`@media (min-width: 980px){ .pet-cols { grid-template-columns: 420px 1fr !important; } }`}</style>
      <div className="pet-cols grid" style={{ gridTemplateColumns: "1fr", gap: 32, alignItems: "start" }}>
        <div className="stack" style={{ gap: 16 }}>
          <div className="card stack" style={{ alignItems: "center", gap: 16, padding: 24 }}>
            <div className="row" style={{ justifyContent: "space-between", width: "100%" }}>
              <Badge tone={moodTone[mood]}>{moodLabel}</Badge>
              {pet.trait && <Badge tone="rare">{pet.trait}</Badge>}
            </div>
            <PetSprite src={renderFor(pet)} species={pet.species} mood={mood} name={pet.name} size="min(380px, 100%)" onClick={() => {}} />
            <h1 className="display-lg">{pet.name}</h1>
            <KibbleBar filled={kibble} amount={money(balance)} name={pet.name} size="lg" />
            <div className="row small muted" style={{ justifyContent: "center", gap: 16 }}>
              <span>{cap(pet.species)} · {cap(pet.palette)}</span><span>{pet.ageDays} days old</span><span>Level {pet.level}</span>
            </div>
            <div className="row" style={{ width: "100%" }}>
              <Button onClick={() => feed(2)} className="grow">Feed {pet.name} $2</Button>
              <Button variant="secondary" href={`/pet/${pet.id}`} className="grow">Share</Button>
            </div>
            <button type="button" className="small muted" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline" }} onClick={starve}>
              Testnet only: fast-forward until it starves
            </button>
          </div>
          <div className="stack" style={{ gap: 8, background: "var(--lilac-soft)", borderRadius: "var(--radius-md)", padding: "16px 20px" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <Badge tone="private" dot>Verified private</Badge>
              <a className="small" href="#attestation">Details</a>
            </div>
            <span className="small muted">Every reply is computed inside a sealed enclave and signed. Last check: 2 seconds ago.</span>
          </div>
        </div>

        <div className="card" style={{ padding: 0, display: "flex", flexDirection: "column", minHeight: 640 }}>
          <div className="row" style={{ justifyContent: "space-between", padding: "16px 24px", borderBottom: "1px solid var(--cream-200)" }}>
            <span className="title">Chat</span>
            <span className="small muted">Each reply costs {pet.name} about $0.004 of its own kibble</span>
          </div>
          {mood === "hungry" && <div style={{ padding: "12px 24px 0" }}><Strip tone="warn">{pet.name} is hungry. Feed {pet.name} to keep chatting.</Strip></div>}
          {mood === "asleep" && <div style={{ padding: "12px 24px 0" }}><Strip tone="warn">{pet.name} is asleep. Feed {pet.name} to wake it.</Strip></div>}
          <div className="stack" style={{ padding: 24, flex: 1, gap: 12 }}>
            {msgs.map((m, i) => <ChatBubble key={i} from={m.from} cost={m.cost}>{m.text}</ChatBubble>)}
          </div>
          <form className="row" style={{ padding: "16px 24px", borderTop: "1px solid var(--cream-200)" }} onSubmit={(e) => { e.preventDefault(); send(); }}>
            <label htmlFor="say" style={{ position: "absolute", left: -9999 }}>Message {pet.name}</label>
            <input className="input" id="say" placeholder={mood === "asleep" ? `${pet.name} is asleep` : `Say something to ${pet.name}`} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={mood === "asleep"} style={{ flex: 1, minWidth: 0 }} />
            <Button type="submit" disabled={mood === "asleep"}>Send</Button>
          </form>
        </div>
      </div>
    </section>
  );
}

function pick(persona: ReturnType<typeof personalityFor>, kibbleAfter: number) {
  if (!persona) return "...";
  if (kibbleAfter === 0) return persona.samples.hungry;
  if (kibbleAfter < 3) return persona.samples.hungry;
  const lines = [persona.samples.fed, persona.samples.sad, persona.tagline];
  return lines[Math.floor(Math.random() * lines.length)];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
