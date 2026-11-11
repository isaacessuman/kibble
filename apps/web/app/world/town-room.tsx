"use client";

import Link from "next/link";
import { useEffect, useState, type RefObject } from "react";
import type { WorldApi } from "@/lib/world/engine";
import { ROOMS, type RoomBill, type RoomPlace } from "@/lib/world/rooms";

/* Inside the Cup, the shelter, the market or Kibble Odds: the pets the chain puts there stand in the room with
   their badge over them (GET /api/town/room), and this card lists them. Pick one and it hops, and the card
   says who it is and opens the page to act on it. */
export function RoomStage({ api, place, onLeave }: { api: RefObject<WorldApi | null>; place: RoomPlace; onLeave: () => void }) {
  const look = ROOMS[place];
  const [bill, setBill] = useState<RoomBill | null>(null), [err, setErr] = useState(false), [pick, setPick] = useState<number | null>(null);

  useEffect(() => {
    let on = true;
    setBill(null); setErr(false); setPick(null);
    // The first read after the server has been idle can miss (the chain is slow to answer a cold start, and the room
    // won't show bare stalls as if it were empty). One more try a moment later nearly always has it.
    const read = (again: boolean) => void fetch(`/api/town/room?place=${place}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((b: RoomBill | null) => {
      if (!on) return;
      if (!b?.spots) { if (again) setTimeout(() => { if (on) read(false); }, 1800); else setErr(true); return; }
      setBill(b);
      api.current?.setRoomPets(b.spots.map((s) => ({ pet: s.pet, badge: s.badge, title: s.title })));
    });
    read(true);
    return () => { on = false; };
  }, [api, place]);

  const choose = (i: number) => {
    const a = api.current; if (!a || !bill) return;
    const next = pick === i ? null : i;
    bill.spots.forEach((_, k) => a.roomMood(k, k === next ? "cheer" : null));
    setPick(next);
  };
  const s = bill && pick !== null ? bill.spots[pick] : null;

  return (
    <div className="wd-theatre" role="dialog" aria-label={look.title}>
      <small>{look.icon} {look.title.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())}</small>
      {s ? (
        <>
          <b>{s.title} <span className="wd-theatre-badge">{s.badge}</span></b>
          <span className="wd-theatre-note">{s.sub}</span>
          <div className="wd-theatre-bar">
            <Link className="wd-chip wd-chip--btn wd-chip--go" href={s.href} data-leave>{s.cta}</Link>
            <button className="wd-chip wd-chip--btn" onClick={() => choose(pick!)}>Everyone</button>
          </div>
        </>
      ) : (
        <>
          <b>{look.blurb}</b>
          <div className="wd-theatre-list">
            {!bill && !err && <span className="wd-theatre-note">Reading the chain…</span>}
            {err && <span className="wd-theatre-note">NEAR didn&apos;t answer just now. Try again in a moment.</span>}
            {bill && bill.spots.length === 0 && <span className="wd-theatre-note">{look.empty}</span>}
            {bill?.spots.map((p, i) => (
              <button key={`${p.pet.id}-${i}`} className="wd-theatre-row" onClick={() => choose(i)}>
                <span>{p.title} <span className="wd-theatre-badge">{p.badge}</span></span><em>{p.sub}</em>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="wd-theatre-bar">
        <Link className="wd-chip wd-chip--btn" href={look.page.href} data-leave>{look.page.label}</Link>
        <button className="wd-chip wd-chip--btn" onClick={onLeave}>Leave</button>
      </div>
    </div>
  );
}
