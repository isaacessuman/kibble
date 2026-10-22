"use client";

import { InMemoryKeyStore, Near } from "near-kit";
import { loadSession } from "./session";

/* Guests sign arena and pets calls in the browser with their restricted keys. A function-call
   key cannot attach NEAR, so anything that costs money (post a job, buy, list) needs a wallet. */

export const ARENA = "arena.kibble.near";
export const PETS = "pets.kibble.near";

export function guestNear(contract: typeof ARENA | typeof PETS): { near: Near; accountId: string } | null {
  const s = loadSession();
  if (!s) return null;
  const key = contract === ARENA ? s.arenaKey : s.petsKey;
  const near = new Near({ network: "mainnet", keyStore: new InMemoryKeyStore({ [s.accountId]: key }), defaultSignerId: s.accountId });
  return { near, accountId: s.accountId };
}

/** A guest's contract call with the gas paid by relayer.kibble.near (NEP-366): the guest key
    signs a delegate action, the site's relayer wraps it in a transaction. Falls back to a direct
    call from the guest's own small balance when the relay is not available. */
export async function guestCall(contract: typeof ARENA | typeof PETS, method: string, args: Record<string, unknown>, gas: `${number} Tgas` = "60 Tgas"): Promise<{ hash: string | null; relayed: boolean }> {
  const g = guestNear(contract);
  if (!g) throw new Error("No guest key in this browser");
  try {
    const { payload } = await g.near.transaction(g.accountId).functionCall(contract, method, args, { gas }).delegate();
    const r = await fetch("/api/relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload }) });
    const d = (await r.json().catch(() => ({}))) as { hash?: string | null; error?: string };
    if (r.ok) return { hash: d.hash ?? null, relayed: true };
    // a contract refusal is final; a relayer problem falls back to paying our own gas
    if (r.status === 409 || r.status === 403 || r.status === 429) throw new Error(d.error ?? "The call was refused");
    console.warn("relay unavailable, paying gas directly:", d.error);
  } catch (e) {
    if (e instanceof Error && /refused|panicked|not one a guest|Relayed calls|Too much|lot of relayed|Slow down/.test(e.message)) throw e;
  }
  const out = (await g.near.call(contract, method, args, { gas })) as { transaction?: { hash?: string } } | undefined;
  return { hash: out?.transaction?.hash ?? null, relayed: false };
}
