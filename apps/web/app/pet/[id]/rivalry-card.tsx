"use client";

import { useEffect, useState } from "react";

/* This week's rivalry (Phase 4, design A, "fight poster"): the two pets, VS, a bar each for meals,
   chats and riddles cracked, who leads, and the ribbon on the line. */

type Side = { id: string; name: string; species: string; level: number; tally: { meals: number; chats: number; riddles: number; points: number } };
type Rivalry = { monday: string; endsAt: number; me: Side; them: Side | null; bye: boolean };

const left = (t: number) => {
  const ms = t - Date.now();
  if (ms <= 0) return "ending now";
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `${d}d ${h}h left` : `${h}h left`;
};

export function RivalryCard({ petId }: { petId: string }) {
  const [r, setR] = useState<Rivalry | null>(null);
  useEffect(() => {
    fetch(`/api/pet/${petId}/rivalry`).then((x) => (x.ok ? x.json() : null)).then(setR).catch(() => undefined);
  }, [petId]);
  if (!r) return null;
  if (r.bye || !r.them) {
    return (
      <div className="card kb-rival kb-rival--bye">
        <span className="kb-rival__lbl">Weekly rivalry · week of {r.monday}</span>
        <p>{r.me.name} sits this week out (an odd number of pets). A new rival arrives on Monday.</p>
      </div>
    );
  }
  const a = r.me, b = r.them;
  const rows: Array<[string, number, number]> = [["meals", a.tally.meals, b.tally.meals], ["chats", a.tally.chats, b.tally.chats], ["riddles cracked", a.tally.riddles, b.tally.riddles]];
  const lead = a.tally.points === b.tally.points ? "All square" : `${a.tally.points > b.tally.points ? a.name : b.name} leads`;
  return (
    <div className="card kb-rival">
      <div className="kb-rival__top"><span className="kb-rival__lbl">Weekly rivalry · week of {r.monday}</span><span className="kb-rival__pill">{left(r.endsAt)}</span></div>
      <div className="kb-rival__vs">
        <a href={`/pet/${a.id}`} className="kb-rival__side"><img src={`/pets/cut/${a.species}-fed.webp`} alt="" width={150} height={150} /><b>{a.name}</b><span>lvl {a.level}</span></a>
        <span className="kb-rival__x" aria-hidden>VS</span>
        <a href={`/pet/${b.id}`} className="kb-rival__side"><img src={`/pets/cut/${b.species}-fed.webp`} alt="" width={150} height={150} style={{ transform: "scaleX(-1)" }} /><b>{b.name}</b><span>lvl {b.level}</span></a>
      </div>
      {rows.map(([label, x, y]) => (
        <div key={label} className="kb-rival__row">
          <div className="kb-rival__nums"><span>{x}</span><span>{label}</span><span>{y}</span></div>
          <div className="kb-rival__bar"><i style={{ flexGrow: x || (x + y === 0 ? 1 : 0) }} /><i style={{ flexGrow: y || (x + y === 0 ? 1 : 0) }} /></div>
        </div>
      ))}
      <div className="kb-rival__foot"><b>{lead} {Math.max(a.tally.points, b.tally.points)} – {Math.min(a.tally.points, b.tally.points)}</b><span className="kb-rival__pill kb-rival__pill--prize">🎀 winner gets the rivalry ribbon</span></div>
      <span className="kb-rival__rules">Points for caring: a meal 1 (3 a day at most), a chat with its owner 1 (3 a day), a riddle of the day cracked 3. Paired by level each Monday. The prize can&apos;t be bought.</span>
    </div>
  );
}
