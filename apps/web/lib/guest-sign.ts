"use client";

import { InMemoryKeyStore, Near, parseKey } from "near-kit";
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

const RPC = "https://rpc.mainnet.fastnear.com";

/** The guest key's nonce as the chain holds it now, or null when the RPC can't say. */
async function keyNonce(accountId: string, secretKey: string): Promise<bigint | null> {
  try {
    const r = await fetch(RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "optimistic", account_id: accountId, public_key: String(parseKey(secretKey).publicKey) } }),
    });
    const j = (await r.json()) as { result?: { nonce?: number | string } };
    return j.result?.nonce === undefined ? null : BigInt(j.result.nonce);
  } catch {
    return null;
  }
}

/** A guest's contract call with the gas paid by relayer.kibble.near (NEP-366): the guest key
    signs a delegate action, the site's relayer wraps it in a transaction. Falls back to a direct
    call from the guest's own small balance only when the relay surely didn't send it. */
export async function guestCall(contract: typeof ARENA | typeof PETS, method: string, args: Record<string, unknown>, gas: `${number} Tgas` = "60 Tgas"): Promise<{ hash: string | null; relayed: boolean }> {
  const g = guestNear(contract);
  if (!g) throw new Error("No guest key in this browser");
  const s = loadSession()!;
  const secret = contract === ARENA ? s.arenaKey : s.petsKey;
  let signed: Awaited<ReturnType<ReturnType<Near["transaction"]>["delegate"]>> | null = null;
  try {
    signed = await g.near.transaction(g.accountId).functionCall(contract, method, args, { gas }).delegate();
  } catch {
    /* couldn't even sign for the relay: nothing was sent, so paying our own gas is safe */
  }
  if (signed) {
    let r: Response | null = null;
    let d: { hash?: string | null; error?: string } = {};
    try {
      r = await fetch("/api/relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload: signed.payload }) });
      d = (await r.json().catch(() => ({}))) as typeof d;
    } catch {
      /* network error: the relayer may or may not have sent it, checked below */
    }
    if (r?.ok) return { hash: d.hash ?? null, relayed: true };
    // any 4xx is the relay (or the contract) saying no: final, never retried around it
    if (r && r.status >= 400 && r.status < 500) throw new Error(d.error ?? "The call was refused");
    // a 5xx or a dropped connection can come after the relayer broadcast the call: only pay our own gas
    // if the key's nonce shows the delegate action was never used, or the call would run twice
    await new Promise((res) => setTimeout(res, 2000));
    const now = await keyNonce(g.accountId, secret);
    if (now === null) throw new Error("Couldn't tell whether the call went through. Check again in a minute before retrying.");
    if (now >= signed.signedDelegateAction.signedDelegate.delegateAction.nonce) return { hash: null, relayed: true }; // already sent by the relayer
    console.warn("relay unavailable, paying gas directly:", d.error);
  }
  const out = (await g.near.call(contract, method, args, { gas })) as { transaction?: { hash?: string } } | undefined;
  return { hash: out?.transaction?.hash ?? null, relayed: false };
}
