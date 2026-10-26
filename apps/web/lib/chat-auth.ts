"use client";

import { generateNonce, parseKey } from "near-kit";
import { loadSession } from "./session";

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
  const s = loadSession();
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

/** Owner session with a connected wallet (NEP-413 signMessage). */
export async function walletOwnerToken(petId: string, signMessage: (p: { message: string; recipient: string; nonce: Uint8Array }) => Promise<{ accountId: string; publicKey: string; signature: string }>): Promise<string> {
  const { message, recipient, at } = (await fetch(`/api/chat/session?pet=${encodeURIComponent(petId)}`, { cache: "no-store" }).then((r) => r.json())) as { message: string; recipient: string; at: number };
  const nonce = generateNonce();
  const signed = await signMessage({ message, recipient, nonce });
  const d = await exchange(petId, { signed, nonce: Buffer.from(nonce).toString("base64"), at });
  remember(petId, d.token!, "owner", 23 * 60 * 60 * 1000);
  return d.token!;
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
