"use client";

import { addressOf, clientKey, openWith, sealFor } from "@/lib/sealed-crypto";

/* Sealed chat in the browser (Isaac's pick A, 10 Nov). The owner's words are encrypted here to the attested
   enclave key; the reply comes back encrypted to a key made here for this one message, and is opened here.
   Kibble's server only relays. The words are kept on this device so the conversation still reads back. */

export type EnclaveKey = { model: string; publicKey: string; signingAddress: string; checkedAt: number; checks: number };
const ON = "kibble.sealed.on";
const MSG = (chatId: string) => `kibble.sealed.msg.${chatId}`;
const keys = new Map<string, { at: number; key: EnclaveKey }>();

export const sealedPreferred = () => { try { return localStorage.getItem(ON) === "1"; } catch { return false; } };
export const preferSealed = (on: boolean) => { try { if (on) localStorage.setItem(ON, "1"); else localStorage.removeItem(ON); } catch { /* this tab only */ } };

/** The enclave key for this pet, from the server, refused unless its address is the key's own. */
export async function enclaveKey(petId: string, token: string): Promise<EnclaveKey> {
  const hit = keys.get(petId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.key;
  const r = await fetch(`/api/sealed/key?pet=${encodeURIComponent(petId)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? "The enclave's key couldn't be fetched. Try again, or turn Sealed off.");
  const key = d as EnclaveKey;
  if (addressOf(key.publicKey).toLowerCase() !== key.signingAddress.toLowerCase()) throw new Error("The enclave key doesn't match its attested address, so nothing was sent.");
  keys.set(petId, { at: Date.now(), key });
  return key;
}

/** One sealed turn: the chat route's answer, with the reply opened. */
export async function sendSealed(petId: string, token: string, text: string): Promise<{ d: Record<string, unknown> & { reply: string; chatId: string }; status: number; key: EnclaveKey }> {
  const key = await enclaveKey(petId, token);
  const me = clientKey();
  const message = await sealFor(key.publicKey, text);
  const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId, token, text: "sealed", sealed: { message, clientKey: me.publicHex, modelKey: key.publicKey } }) });
  const d = await r.json();
  if (r.ok && typeof d.reply === "string") {
    d.reply = await openWith(me.secret, d.reply).catch(() => "(The reply couldn't be opened in this browser.)");
    try { localStorage.setItem(MSG(d.chatId), JSON.stringify({ you: text, pet: d.reply })); } catch { /* shown now, not kept */ }
  }
  return { d, status: r.status, key };
}

type Line = { from: "pet" | "you"; text: string; chatId?: string; sealed?: boolean };
/** History from the server, with this device's copy of each sealed turn put back where it was. */
export function withSealedCopies<T extends Line>(history: T[]): T[] {
  const out = history.map((m) => ({ ...m }));
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (!m.sealed || m.from !== "pet" || !m.chatId) continue;
    let copy: { you?: string; pet?: string } | null = null;
    try { copy = JSON.parse(localStorage.getItem(MSG(m.chatId)) ?? "null"); } catch { /* none */ }
    m.text = copy?.pet ?? "🔒 Sealed in another browser: only that browser can read it.";
    const prev = out[i - 1];
    if (prev?.sealed && prev.from === "you") prev.text = copy?.you ?? "🔒 Sealed in another browser.";
  }
  return out;
}
