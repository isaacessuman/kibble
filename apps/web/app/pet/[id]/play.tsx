"use client";

import { useEffect, useState } from "react";
import { Badge, Button, ChatBubble, Strip, setSounds, soundsOn } from "@/components/kibble";
import { thoughtNear, type Pet } from "@/lib/pets";
import { cachedToken } from "@/lib/chat-auth";

/* Play: teach the pet a trick (owners), send it to visit another pet, and the sound switch.
   Everything here is a real thought in the enclave, paid by the pet that speaks. */

type Trick = { name: string; phrase: string; at: number };
type Line = { pet: string; name: string; text: string };

export function Play({ pet, others, isOwner, onSay, canTalk = true }: { pet: Pet; others: Pet[]; isOwner: boolean; onSay: (text: string) => void; canTalk?: boolean }) {
  const [tricks, setTricks] = useState<Trick[]>([]);
  const [name, setName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [friend, setFriend] = useState<string>(others[0]?.id ?? "");
  const [lines, setLines] = useState<Line[] | null>(null);
  const [busy, setBusy] = useState<"trick" | "visit" | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [sound, setSound] = useState(true);
  useEffect(() => {
    setSound(soundsOn());
    fetch(`/api/pet/${pet.id}/tricks`).then((r) => r.json()).then((d: { tricks?: Trick[] }) => setTricks(d.tricks ?? [])).catch(() => undefined);
  }, [pet.id]);

  const teach = async () => {
    const token = cachedToken(pet.id)?.token;
    if (!token) return setMsg({ tone: "warn", text: "Sign in as the owner first" });
    setBusy("trick");
    try {
      const r = await fetch(`/api/pet/${pet.id}/tricks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, name, phrase }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setTricks(d.tricks);
      setName("");
      setPhrase("");
      setMsg({ tone: "money", text: `${pet.name} learned "${name}". Ask for it in the chat any time.` });
    } catch (e) {
      setMsg({ tone: "warn", text: e instanceof Error ? e.message : "Could not teach that" });
    } finally {
      setBusy(null);
    }
  };

  const visit = async () => {
    const token = cachedToken(pet.id)?.token;
    if (!token) return setMsg({ tone: "warn", text: "Sign in as the owner first" });
    const other = others.find((o) => o.id === friend);
    if (!other) return;
    setBusy("visit");
    setLines(null);
    setMsg({ tone: "chain", text: `${pet.name} is walking over to ${other.name}. Every line is a private thought, and ${pet.name} pays for all of them.` });
    try {
      const r = await fetch("/api/talk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, petA: pet.id, petB: other.id, turns: 2 }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setLines(d.lines);
      setMsg({ tone: "money", text: `${pet.name} and ${other.name} talked. Both will remember it.` });
    } catch (e) {
      setMsg({ tone: "warn", text: e instanceof Error ? e.message : "The visit did not happen" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card stack" style={{ gap: 20 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="label muted">Play with {pet.name}</span>
        <button type="button" className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)" }} onClick={() => { setSounds(!sound); setSound(!sound); }}>
          Sounds {sound ? "on" : "off"}
        </button>
      </div>
      {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}
      {isOwner && (
        <div className="row play-race" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "14px 16px", borderRadius: 18, background: "var(--cream, #fbf7ef)", border: "1.5px solid var(--line, #e6dac3)" }}>
          <span className="stack" style={{ gap: 2 }}><span className="title">Riddle race</span><span className="small muted">Race {pet.name} to today’s riddle, once a day. Beat it and it earns 20 XP for cheering; lose and it earns 10, and says you owe it a piece of kibble.</span></span>
          <Button size="sm" href="/race">Race {pet.name}</Button>
        </div>
      )}

      <div className="grid cols-2" style={{ gap: 20, alignItems: "start" }}>
        <div className="stack" style={{ gap: 10 }}>
          <span className="title">Tricks</span>
          {tricks.length === 0 && <span className="small muted">{isOwner ? `Teach ${pet.name} a trick: a name and what it should say or do when asked.` : `${pet.name} knows no tricks yet.`}</span>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {tricks.map((t) => (
              <button key={t.name} type="button" className="chip" title={canTalk ? t.phrase : "Sign in or pay to talk first"} disabled={!canTalk} onClick={() => canTalk && onSay(`Do your trick: ${t.name}`)}>{t.name}</button>
            ))}
          </div>
          {isOwner && (
            <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); teach(); }}>
              <input className="input" placeholder="Trick name, like Roll over" aria-label="Trick name" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
              <input className="input" placeholder="What it does: I spin twice and say ta-da" aria-label="What the trick does" value={phrase} onChange={(e) => setPhrase(e.target.value)} maxLength={160} />
              <div className="row"><Button size="sm" type="submit" disabled={busy !== null || name.length < 2 || phrase.length < 2}>{busy === "trick" ? "Teaching" : "Teach it"}</Button></div>
            </form>
          )}
        </div>

        <div className="stack" style={{ gap: 10 }}>
          <span className="title">Visit a friend</span><span className="small muted">A visit is four thoughts, two from each pet, all paid from {pet.name}&apos;s bowl. Up to ten visits an hour.</span>
          {others.length === 0 ? (
            <span className="small muted">No other pets to visit yet.</span>
          ) : (
            <>
              <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                {others.slice(0, 6).map((o) => (
                  <button key={o.id} type="button" className={`chip ${friend === o.id ? "chip--on" : ""}`} onClick={() => setFriend(o.id)} disabled={o.mood === "asleep"}>{o.name}{o.mood === "asleep" ? " (asleep)" : ""}</button>
                ))}
              </div>
              {isOwner ? (
                <div className="row"><Button size="sm" onClick={visit} disabled={busy !== null || !friend}>{busy === "visit" ? "Talking" : "Send on a visit"}</Button></div>
              ) : (
                <span className="small muted">Only {pet.name}&apos;s owner can send it on a visit.</span>
              )}
            </>
          )}
          {lines && (
            <div className="stack" style={{ gap: 8, background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: 14 }}>
              {lines.map((l, i) => (
                <div key={i} className="stack" style={{ gap: 2 }}>
                  <Badge tone={l.pet === pet.id ? "money" : "neutral"}>{l.name}</Badge>
                  <ChatBubble from={l.pet === pet.id ? "you" : "pet"} cost={`paid by ${pet.name}`}>{l.text}</ChatBubble>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
