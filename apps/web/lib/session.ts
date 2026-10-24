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
