"use client";

import { signerNetwork, signerRetry } from "./rpc-net";
import { generateKey, InMemoryKeyStore, Near, parseKey } from "near-kit";
import { ARENA } from "./guest-sign";

/* The one-time duel key (Isaac, 31 Oct): a wallet owner approves once, and their account gets a
   function-call key for the arena kept in this browser. After that, sending, accepting and turning
   down duels never opens the wallet. The key can only call these arena methods with no deposit, and
   its gas comes out of a small allowance on the owner's own account; it can never move NEAR or a pet.
   Stakes still come from the pet's bowl and follow the pets contract's level cap. */

export const DUEL_METHODS = ["create_duel", "accept_duel", "decline_duel", "cancel_duel", "cancel_accepted"];
/** Gas the key may spend in all, from the owner's account: about a hundred duels at 100 TGas. */
export const DUEL_ALLOWANCE = "250000000000000000000000";
const RPC = "https://rpc.mainnet.fastnear.com";
const store = (account: string) => `kibble.duelkey.v1.${account}`;

function saved(account: string): string | null {
  try {
    return localStorage.getItem(store(account));
  } catch {
    return null;
  }
}

/** Whether the chain holds this key for the account as an arena-only function-call key. */
async function onChain(account: string, secret: string): Promise<boolean> {
  try {
    const r = await fetch(RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_access_key", finality: "optimistic", account_id: account, public_key: String(parseKey(secret).publicKey) } }),
    });
    const j = (await r.json()) as { result?: { permission?: { FunctionCall?: { receiver_id?: string } } | string } };
    const p = j.result?.permission;
    return typeof p === "object" && p?.FunctionCall?.receiver_id === ARENA;
  } catch {
    return false;
  }
}

const known = new Map<string, boolean>();

/** This browser's working duel key for the account, or null (none saved, or removed on chain). */
export async function duelKey(account: string): Promise<string | null> {
  const secret = saved(account);
  if (!secret) return null;
  const cacheKey = `${account}:${secret.slice(-8)}`;
  if (!known.has(cacheKey)) known.set(cacheKey, await onChain(account, secret));
  return known.get(cacheKey) ? secret : null;
}

/** A new key's public half for the wallet to add, its secret kept here once the wallet confirms. */
export function newDuelKey(): { publicKey: string; keep: (account: string) => void } {
  const k = generateKey();
  const secret = k.secretKey;
  return {
    publicKey: String(k.publicKey),
    keep: (account) => {
      try {
        localStorage.setItem(store(account), secret);
      } catch {
        /* private mode: the key works for this page only */
      }
      known.set(`${account}:${secret.slice(-8)}`, true);
    },
  };
}

/** One arena call signed by the duel key: no wallet pop-up. */
export async function duelCall(account: string, method: string, args: Record<string, unknown>): Promise<void> {
  if (!DUEL_METHODS.includes(method)) throw new Error(`The duel key can't call ${method}`);
  const secret = await duelKey(account);
  if (!secret) throw new Error("No duel key in this browser");
  const near = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [account]: secret }), defaultSignerId: account });
  await near.call(ARENA, method, args, { gas: "100 Tgas" });
}

/** Take the duel key off this browser (the chain copy is removed with the wallet, from Settings). */
export function forgetDuelKey(account: string) {
  try {
    localStorage.removeItem(store(account));
  } catch {
    /* nothing kept */
  }
}
