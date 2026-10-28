"use client";

/* Referrals (odds contract, 28 Oct): a link playkibble.com/?ref=<account> is remembered in this browser
   (the first one wins), and an account's first trade names that referrer. The contract records it only
   on a first trade and never for yourself, so sending it with every buy is safe. */

const KEY = "kibble.ref";
const ACCOUNT = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

export function captureRef(): void {
  try {
    const r = new URLSearchParams(window.location.search).get("ref")?.toLowerCase();
    if (r && r.length >= 2 && r.length <= 64 && ACCOUNT.test(r) && !localStorage.getItem(KEY)) localStorage.setItem(KEY, r);
  } catch { /* storage blocked: no referral, nothing else changes */ }
}

/** The remembered referrer for `me`'s trades, never `me` itself. */
export function refFor(me: string | null | undefined): string | undefined {
  try {
    const r = localStorage.getItem(KEY) ?? undefined;
    return r && r !== me ? r : undefined;
  } catch {
    return undefined;
  }
}
