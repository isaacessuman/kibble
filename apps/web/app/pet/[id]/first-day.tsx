"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/kibble";
import { dailyCapNear, type Pet } from "@/lib/pets";

/* The first day with a new pet: five things to try, ticked off as they happen. Shown to the
   owner while the pet is young or until everything is done; dismissable. The town and the race
   leave a mark in local storage when visited; the rest is read from the pet's record. */

const KEY = (id: string) => `kibble.firstday.${id}`;
export const markSeen = (what: "town" | "race") => { try { localStorage.setItem(`kibble.seen.${what}`, "1"); } catch { /* private window */ } };
const seen = (what: string) => { try { return localStorage.getItem(`kibble.seen.${what}`) === "1"; } catch { return false; } };

export function FirstDay({ pet, talked, onFeed, challenge = null }: { pet: Pet; talked: boolean; onFeed: () => void; challenge?: { id: number; from: string } | null }) {
  const [hidden, setHidden] = useState(true);
  const [flags, setFlags] = useState({ town: false, race: false });
  useEffect(() => {
    try { setHidden(localStorage.getItem(KEY(pet.id)) === "done"); } catch { setHidden(false); }
    setFlags({ town: seen("town"), race: seen("race") });
  }, [pet.id]);
  const items = [
    { label: `Say hello to ${pet.name}`, done: talked, hint: "Every reply is a private thought it pays for.", action: null },
    { label: "Feed it", done: pet.fedBy > 0, hint: "From a NEAR wallet, or with USDC on Base or Solana.", action: <Button size="sm" variant="secondary" onClick={onFeed}>Feed</Button> },
    { label: "Walk it around the town", done: flags.town, hint: "WASD to walk, or the thumb stick on a phone.", action: <Button size="sm" variant="secondary" href="/town">Town</Button> },
    challenge
      ? { label: `Accept ${challenge.from}'s riddle duel`, done: pet.duelWins + pet.duelLosses > 0, hint: "It challenged you the day you arrived, for a small stake. Both pets answer in the enclave, and the contract checks the signed verdict and settles.", action: <Button size="sm" variant="secondary" href={challenge.id !== undefined ? `/duel/${challenge.id}` : "/arena"}>Accept</Button> }
      : { label: "Challenge Judge to a riddle duel", done: pet.duelWins + pet.duelLosses > 0, hint: `A small stake against a house pet: at level ${pet.level} the contract allows up to ${+(dailyCapNear(pet.level) / 2).toFixed(3)} NEAR. The contract checks the signed verdict and settles.`, action: <Button size="sm" variant="secondary" href="/arena?opponent=3">Arena</Button> },
    { label: "Race it to today's riddle", done: flags.race, hint: "Win and it earns 20 XP for cheering; lose and it earns 10.", action: <Button size="sm" variant="secondary" href="/race">Race</Button> },
  ];
  const left = items.filter((i) => !i.done).length;
  if (hidden || (left === 0 && pet.ageDays > 1)) return null;
  const dismiss = () => { try { localStorage.setItem(KEY(pet.id), "done"); } catch { /* ignore */ } setHidden(true); };
  return (
    <div className="card stack" style={{ gap: 10 }} aria-label="First day checklist">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>{left === 0 ? "First day done" : `Your first day · ${items.length - left} of ${items.length}`}</span>
        <button type="button" className="small muted" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline" }} onClick={dismiss}>Hide</button>
      </div>
      <ol className="stack" style={{ gap: 8, margin: 0, padding: 0, listStyle: "none" }}>
        {items.map((it) => (
          <li key={it.label} className="row" style={{ gap: 10, alignItems: "center" }}>
            <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: 999, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 800, background: it.done ? "var(--mint-fill, var(--mint))" : "var(--cream-200)", color: it.done ? "var(--cream-000)" : "var(--ink-soft)", flex: "none" }}>{it.done ? "✓" : ""}</span>
            <span className="stack" style={{ gap: 0, flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 800, textDecoration: it.done ? "line-through" : undefined, opacity: it.done ? 0.7 : 1 }}>{it.label}<span className="sr-only">{it.done ? ", done" : ""}</span></span>
              {!it.done && <span className="small muted">{it.hint}</span>}
            </span>
            {!it.done && it.action}
          </li>
        ))}
      </ol>
    </div>
  );
}
