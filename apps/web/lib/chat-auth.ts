"use client";

import { generateNonce, parseKey } from "near-kit";
import { focusSession, loadSession } from "./session";

/* The browser side of chat sessions. A token is cached per pet; owners get one by signing
   with the guest key or the wallet, visitors by paying the pet. */

const key = (petId: string) => `kibble.chat.${petId}`;

export function cachedToken(petId: string): { token: string; kind: "owner" | "paid"; exp: number } | null {
  try {
    const raw = localStorage.getItem(key(petId));
    const t = raw ? (JSON.parse(raw) as { token: string; kind: "owner" | "paid"; exp: number }) : null;
    return t && t.exp > Date.now() ? t : null;
  } catch {
    return null;
  }
}

function remember(petId: string, token: string, kind: "owner" | "paid", ttlMs: number) {
  try {
    localStorage.setItem(key(petId), JSON.stringify({ token, kind, exp: Date.now() + ttlMs }));
  } catch {
    /* private mode */
  }
}

export function forgetToken(petId: string) {
  try {
    localStorage.removeItem(key(petId));
  } catch {
    /* ignore */
  }
}

async function exchange(petId: string, body: Record<string, unknown>) {
  const r = await fetch("/api/chat/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId, ...body }) });
  const d = (await r.json()) as { token?: string; kind?: "owner" | "paid"; messages?: number; error?: string };
  if (!r.ok || !d.token) throw new Error(d.error ?? "Could not start a session");
  return d;
}

/** Owner session with the guest key, if this browser's guest account owns the pet. */
export async function guestOwnerToken(petId: string): Promise<string | null> {
  const s = focusSession(petId) ?? loadSession();
  if (!s || s.petId !== petId) return null;
  const { message, recipient, at } = (await fetch(`/api/chat/session?pet=${encodeURIComponent(petId)}`, { cache: "no-store" }).then((r) => r.json())) as { message: string; recipient: string; at: number };
  const nonce = generateNonce();
  const signer = parseKey(s.petsKey);
  const signed = signer.signNep413Message?.(s.accountId, { message, recipient, nonce });
  if (!signed) throw new Error("This key cannot sign messages");
  const d = await exchange(petId, { signed, nonce: Buffer.from(nonce).toString("base64"), at });
  remember(petId, d.token!, "owner", 23 * 60 * 60 * 1000);
  return d.token!;
}

/* One wallet sign-in for the whole site (29 Oct): signing once proves the account for every pet it owns,
   kept on this device for 30 days or until the wallet disconnects. The server still checks on chain that
   the account owns a pet each time it acts for it. */
const ACCOUNT_KEY = "kibble.account";
type Sign = (p: { message: string; recipient: string; nonce: Uint8Array }) => Promise<{ accountId: string; publicKey: string; signature: string }>;

/** The wallet-wide sign-in kept for `accountId`, if any. */
export function accountToken(accountId: string | null | undefined): string | null {
  if (!accountId) return null;
  try {
    const raw = localStorage.getItem(ACCOUNT_KEY);
    const t = raw ? (JSON.parse(raw) as { accountId: string; token: string; exp: number }) : null;
    return t && t.accountId === accountId && t.exp > Date.now() ? t.token : null;
  } catch {
    return null;
  }
}

/** Forget the wallet-wide sign-in (the wallet disconnected or changed). */
export function forgetAccount() {
  try {
    localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
}

let signing: Promise<string> | null = null;
/** Sign in once with the wallet (no transaction): one signature for every pet the account owns. */
export async function signInAccount(accountId: string, signMessage: Sign): Promise<string> {
  const kept = accountToken(accountId);
  if (kept) return kept;
  // two cards asking at once share one wallet prompt
  signing ??= (async () => {
    const { message, recipient, at, error } = (await fetch(`/api/auth/account?account=${encodeURIComponent(accountId)}`, { cache: "no-store" }).then((r) => r.json())) as { message: string; recipient: string; at: number; error?: string };
    if (error) throw new Error(error);
    const nonce = generateNonce();
    const signed = await signMessage({ message, recipient, nonce });
    const r = await fetch("/api/auth/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId, signed, nonce: Buffer.from(nonce).toString("base64"), at }) });
    const d = (await r.json()) as { token?: string; error?: string };
    if (!r.ok || !d.token) throw new Error(d.error ?? "Could not sign in");
    try {
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ accountId, token: d.token, exp: Date.now() + 30 * 24 * 60 * 60 * 1000 - 60_000 }));
    } catch {
      /* private mode: this page still has it */
    }
    return d.token;
  })().finally(() => {
    signing = null;
  });
  return signing;
}

/** Owner session with a connected wallet: the wallet-wide sign-in (made once, then reused for every pet). */
export async function walletOwnerToken(accountId: string | null | undefined, signMessage: Sign): Promise<string> {
  if (!accountId) throw new Error("Connect the wallet that owns this pet");
  return accountToken(accountId) ?? signInAccount(accountId, signMessage);
}

/** A paid session handed over by another flow (a cross-chain feed that settled). */
export function rememberPaid(petId: string, token: string) {
  remember(petId, token, "paid", 7 * 24 * 60 * 60 * 1000);
}

/** Visitor session from a feed transaction hash. */
export async function paidToken(petId: string, txHash: string, claimSecret: string): Promise<{ token: string; messages: number }> {
  const d = await exchange(petId, { txHash, claimSecret });
  remember(petId, d.token!, "paid", 7 * 24 * 60 * 60 * 1000);
  return { token: d.token!, messages: d.messages ?? 0 };
}
