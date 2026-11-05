"use client";

/* The guest session lives in this browser only: the game account id, its two restricted
   keys, and the pet id. Losing it means losing access to the pet until a wallet is linked,
   which is why the adopt screen offers a backup. */

export type GuestSession = {
  accountId: string;
  petId: string;
  petName: string;
  petsKey: string; // ed25519 secret, function-call on pets.kibble.near only
  arenaKey: string; // ed25519 secret, function-call on arena.kibble.near only
  createdAt: number;
};

const KEY = "kibble.guest";

export function loadSession(): GuestSession | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as GuestSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: GuestSession) {
  try {
    // a second guest pet must never erase the first one's keys: the old session is kept aside, not lost
    const old = loadSession();
    if (old && old.accountId !== s.accountId) {
      const kept = JSON.parse(localStorage.getItem(`${KEY}.archive`) ?? "[]") as GuestSession[];
      localStorage.setItem(`${KEY}.archive`, JSON.stringify([...kept.filter((k) => k.accountId !== old.accountId), old]));
    }
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: the session will not survive the tab */
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Make the guest pet `petId` the current one, when this browser keeps its keys among earlier ones, so every
    guest action (chat, duels, link) works for it (5 Nov scan: a second adoption left the first unreachable). */
export function focusSession(petId: string): GuestSession | null {
  const cur = loadSession();
  if (cur?.petId === petId) return cur;
  const kept = allSessions().find((k) => k.petId === petId);
  if (!kept) return null;
  saveSession(kept);
  try {
    const rest = (JSON.parse(localStorage.getItem(`${KEY}.archive`) ?? "[]") as GuestSession[]).filter((k) => k.accountId !== kept.accountId);
    localStorage.setItem(`${KEY}.archive`, JSON.stringify(rest));
  } catch { /* ignore */ }
  return kept;
}

/** Every guest pet kept in this browser: the current one first, then any earlier ones. */
export function allSessions(): GuestSession[] {
  const cur = loadSession();
  let kept: GuestSession[] = [];
  try { kept = JSON.parse(localStorage.getItem(`${KEY}.archive`) ?? "[]") as GuestSession[]; } catch { /* none */ }
  return [...(cur ? [cur] : []), ...kept.filter((k) => k.accountId !== cur?.accountId)];
}

const isSession = (s: unknown): s is GuestSession => {
  const x = s as GuestSession;
  return !!x && typeof x.accountId === "string" && /^[a-z0-9._-]+\.guests\.kibble\.near$|^[a-z0-9._-]+\.players\.kibble\.near$/.test(x.accountId) && typeof x.petId === "string" && typeof x.petsKey === "string" && x.petsKey.startsWith("ed25519:") && typeof x.arenaKey === "string" && x.arenaKey.startsWith("ed25519:");
};

/** Guest pets brought from another address (lib/move.ts): added beside the ones already here, never
    replacing them; the pet in use here stays in use. Returns the pets that are new here. */
export function importSessions(list: unknown[]): GuestSession[] {
  const incoming = list.filter(isSession);
  const have = allSessions();
  const fresh = incoming.filter((s) => !have.some((h) => h.accountId === s.accountId));
  if (!fresh.length) return [];
  try {
    const cur = loadSession();
    if (!cur) {
      localStorage.setItem(KEY, JSON.stringify(fresh[0]));
      const kept = JSON.parse(localStorage.getItem(`${KEY}.archive`) ?? "[]") as GuestSession[];
      localStorage.setItem(`${KEY}.archive`, JSON.stringify([...kept, ...fresh.slice(1)]));
    } else {
      const kept = JSON.parse(localStorage.getItem(`${KEY}.archive`) ?? "[]") as GuestSession[];
      localStorage.setItem(`${KEY}.archive`, JSON.stringify([...kept, ...fresh]));
    }
  } catch { return []; }
  return fresh;
}
