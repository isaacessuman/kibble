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
