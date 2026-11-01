"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadSession } from "@/lib/session";
import { useWallet } from "@/lib/wallet";
import { BOARDS, type BoardKey } from "@/lib/rankings-math";

/* Your pet on every board (from design 3): the visitor's own pets (the guest pet in this browser, and a
   connected wallet's), each with its place on all six boards and a link to its share card. Nothing shows
   for a visitor without a pet. Rendered after mount, so the server's copy never disagrees. */
export function YourRanks({ ranks, totals, pets }: { ranks: Record<BoardKey, Record<string, number>>; totals: Record<BoardKey, number>; pets: Record<string, { name: string; art: string }> }) {
  const wallet = useWallet();
  const [mine, setMine] = useState<string[]>([]);
  const [pick, setPick] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const guest = loadSession()?.petId ?? null;
    const load = wallet.account
      ? fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d: { pets?: Array<{ id: string }> }) => (d.pets ?? []).map((p) => p.id)).catch(() => [] as string[])
      : Promise.resolve([] as string[]);
    load.then((ids) => {
      if (!alive) return;
      const all = [...new Set([...(guest ? [guest] : []), ...ids])].filter((id) => pets[id]);
      setMine(all);
      setPick((p) => (p && all.includes(p) ? p : all[0] ?? null));
    });
    return () => { alive = false; };
  }, [wallet.account, pets]);

  if (!pick) return null;
  const p = pets[pick];
  return (
    <section className="lb-you" aria-label={`${p.name} on every board`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lb-you__pet" src={p.art} alt="" />
      <div className="lb-you__body">
        <span className="lb-you__tag">Your pet</span>
        <h2 className="lb-you__name">{p.name}</h2>
        <div className="lb-you__ranks">
          {BOARDS.map((b) => {
            const at = ranks[b.key][pick];
            return (
              <Link key={b.key} href={`/leaderboard?board=${b.key}`} className={`lb-you__rank lb-you__rank--${b.key}`}>
                <b>{at ? `#${at}` : "–"}</b>
                <small>{b.label}{at ? ` of ${totals[b.key]}` : ""}</small>
              </Link>
            );
          })}
        </div>
        <div className="lb-you__row">
          <Link href={`/card/${pick}`} className="kb-btn kb-btn--primary">Share {p.name}&apos;s card</Link>
          {mine.length > 1 && mine.map((id) => <button key={id} type="button" className={`chip ${id === pick ? "chip--on" : ""}`} onClick={() => setPick(id)}>{pets[id].name}</button>)}
        </div>
      </div>
    </section>
  );
}
