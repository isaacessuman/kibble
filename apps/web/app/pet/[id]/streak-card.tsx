"use client";

import { fetchStreak } from "@/lib/streak-client";
import { useEffect, useState } from "react";

/* The flame calendar (Phase 4, design A): this week as flames with tomorrow's look waiting, the month
   underneath, the earned looks beside it, and who fed the pet this week. */

type Streak = {
  streak: number; today: boolean; best: number; frozen: string[];
  week: Array<{ day: string; state: "cared" | "missed" | "frozen" | "todo" }>;
  month: Array<{ day: string; cared: boolean }>;
  next: { at: number; sku: string; name: string; left: number } | null;
  earned: string[];
  friends: { feeders: string[]; meals: number };
};

const REWARDS = [
  { sku: "streak-bandana", name: "Streak bandana", at: "7 days", emoji: "🧣", tint: "#d4433f", img: "/shop/items/streak-bandana.webp" },
  { sku: "streak-collar", name: "Streak collar", at: "30 days", emoji: "🏅", tint: "#e0a800", img: "/shop/items/streak-collar.webp" },
  { sku: "rivalry-ribbon", name: "Rivalry ribbon", at: "win a rivalry", emoji: "🎀", tint: "#ff7a1a", img: null as string | null },
  { sku: "circle-pin", name: "Circle pin", at: "3 circle friends feed in a week", emoji: "📌", tint: "#5a3fc4", img: null as string | null },
];
const DOW = ["S", "M", "T", "W", "T", "F", "S"];
const dow = (day: string) => DOW[new Date(`${day}T00:00:00Z`).getUTCDay()];
const short = (a: string) => a.split(".")[0];

export function StreakCard({ petId, petName, owner }: { petId: string; petName: string; owner: boolean }) {
  const [s, setS] = useState<Streak | null>(null);
  useEffect(() => {
    let alive = true;
    fetchStreak<Streak>(petId).then((d) => alive && setS(d));
    return () => { alive = false; };
  }, [petId]);
  if (!s) return null;
  const nextReward = s.next ? REWARDS.find((r) => r.sku === s.next!.sku) : null;
  return (
    <div className="card kb-streak">
      <div className="kb-streak__main">
        <div className="kb-streak__head">
          <div className="stack" style={{ gap: 2 }}>
            <span className="kb-streak__lbl">{s.streak > 0 && !s.today ? `${petName} missed you!` : s.streak === 0 ? "Start one today" : `${petName}'s streak`}</span>
            <h3 className="display-sm">{s.streak > 0 ? <><span className="kb-flame" aria-hidden>🔥</span> {s.streak}-day streak</> : "No streak yet"}</h3>
          </div>
          <span className="small muted">best {s.best}</span>
        </div>
        <div className="kb-streak__week" role="img" aria-label={`Last seven days: ${s.week.map((d) => `${d.day} ${d.state}`).join(", ")}`}>
          {s.week.map((d) => (
            <div key={d.day} className="kb-streak__day">
              <span>{dow(d.day)}</span>
              <i className={`is-${d.state}`}>{d.state === "cared" ? "🔥" : d.state === "frozen" ? "🧊" : d.state === "todo" ? (nextReward && s.next!.left === 1 ? nextReward.emoji : "·") : ""}</i>
            </div>
          ))}
        </div>
        {s.next && nextReward && (
          <p className="kb-streak__next">
            <span aria-hidden>{nextReward.emoji}</span>
            <span>{s.today ? <>Come back tomorrow{s.next.left > 1 ? ` and ${s.next.left - 1} more ${s.next.left - 1 === 1 ? "day" : "days"}` : ""}</> : <>Feed {petName} (or, if it&apos;s yours, talk to it) today{s.next.left > 1 ? ` and ${s.next.left - 1} more ${s.next.left - 1 === 1 ? "day" : "days"}` : ""}</>} to earn the <b>{s.next.name}</b>. Miss a day and the flame goes out (one free miss a week 🧊).</span>
          </p>
        )}
        <span className="kb-streak__lbl">The last 30 days</span>
        <div className="kb-streak__month">
          {s.month.map((d, i) => <i key={d.day} className={d.cared ? "is-cared" : ""} title={`${d.day}${d.cared ? ": fed or talked" : ""}`}>{i === s.month.length - 1 ? "today" : Number(d.day.slice(8))}</i>)}
        </div>
        <div className="kb-streak__friends">
          {s.friends.feeders.length > 0
            ? <><b>{petName} was fed by {s.friends.feeders.length} {s.friends.feeders.length === 1 ? "friend" : "friends"} this week</b> · {s.friends.feeders.slice(0, 3).map(short).join(", ")}{s.friends.feeders.length > 3 ? ` +${s.friends.feeders.length - 3}` : ""}</>
            : <>No friends fed {petName} this week yet. {owner ? "Share its page so someone can." : "You could be the first."}</>}
        </div>
      </div>
      <div className="kb-streak__rewards">
        <span className="kb-streak__lbl">Earned looks · free, never sold</span>
        <div className="kb-streak__grid">
          {REWARDS.map((r) => {
            const got = s.earned.includes(r.sku);
            return (
              <div key={r.sku} className={`kb-streak__reward${got ? " is-got" : ""}`}>
                <div className="kb-streak__badge" style={{ ["--t" as string]: r.tint }}>{r.img ? <img src={r.img} alt="" width={64} height={64} /> : <span aria-hidden>{r.emoji}</span>}</div>
                <b>{r.name}</b>
                <span className="small muted">{got ? "earned" : r.at}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
