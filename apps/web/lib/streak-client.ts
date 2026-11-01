"use client";

/* One read of /api/pet/ID/streak per pet, shared by every card that shows it (the streak card and the circle
   card both need it on the pet home). Kept for 30 s so a re-render doesn't fetch again. */
const seen = new Map<string, { at: number; p: Promise<unknown> }>();

export function fetchStreak<T = { streak?: number }>(petId: string): Promise<T | null> {
  const hit = seen.get(petId);
  if (hit && Date.now() - hit.at < 30_000) return hit.p as Promise<T | null>;
  const p = fetch(`/api/pet/${petId}/streak`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  seen.set(petId, { at: Date.now(), p });
  return p as Promise<T | null>;
}
