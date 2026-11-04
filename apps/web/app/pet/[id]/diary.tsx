"use client";

import { cachedToken } from "@/lib/chat-auth";
import { useEffect, useState } from "react";
import { Badge } from "@/components/kibble";

type PetEvent = { kind: string; at: number; text: string };
const LABEL: Record<string, string> = { born: "Born", fed: "Fed", duel: "Duel", job: "Job", paid: "Paid", level: "Level up", adopted: "Adopted", sold: "Sold", dream: "Dream", errand: "Errand", order: "Order" };
const TONE: Record<string, "money" | "rare" | "private" | "neutral" | "warn"> = { fed: "money", paid: "money", duel: "rare", job: "private", level: "rare", adopted: "warn", born: "neutral", sold: "warn", dream: "private", errand: "money", order: "money" };

function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** What the pet remembers happening to it. Read from its diary, refreshed from the chain on load. */
export function Diary({ petId, petName, refreshKey = 0 }: { petId: string; petName: string; refreshKey?: number | string }) {
  const [events, setEvents] = useState<PetEvent[] | null>(null);
  const [summary, setSummary] = useState<string>("");
  useEffect(() => {
    let alive = true;
    const tok = cachedToken(petId);
    fetch(`/api/pet/${petId}/diary`, { cache: "no-store", headers: tok?.kind === "owner" ? { Authorization: `Bearer ${tok.token}` } : {} })
      .then((r) => r.json())
      .then((d: { events?: PetEvent[]; summary?: string }) => { if (alive) { setEvents(d.events ?? []); setSummary(d.summary ?? ""); } })
      .catch(() => alive && setEvents([]));
    return () => {
      alive = false;
    };
  }, [petId, refreshKey]);
  return (
    <div className="card stack" style={{ gap: 0 }}>
      <div className="row" style={{ justifyContent: "space-between", paddingBottom: 8 }}>
        <span className="label muted">What {petName} remembers</span>
        <span className="small muted">A snapshot on NEARFS, its hash on chain, with every charged thought</span>
      </div>
      {summary && <p className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "12px 16px", margin: "0 0 8px" }}>{summary}</p>}
      {events === null && <span className="body muted">Reading the diary…</span>}
      {events?.length === 0 && <span className="body muted">Nothing yet. Feed {petName}, send it to a duel, or give it a job.</span>}
      {events?.slice(0, 8).map((e, i) => (
        <div key={i} className="grid" style={{ gridTemplateColumns: "auto 1fr auto", gap: 14, alignItems: "start", padding: "12px 0", borderTop: "1px solid var(--cream-200)" }}>
          <Badge tone={TONE[e.kind] ?? "neutral"}>{LABEL[e.kind] ?? e.kind}</Badge>
          <span className="body">{e.text}</span>
          <span className="small muted" style={{ whiteSpace: "nowrap" }}>{ago(e.at)}</span>
        </div>
      ))}
    </div>
  );
}
