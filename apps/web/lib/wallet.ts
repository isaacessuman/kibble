"use client";

import { useCallback, useSyncExternalStore } from "react";
import { forgetAccount, signInAccount } from "./chat-auth";
import { nearAuthLogout, nearAuthSend, nearAuthUser, useNearAuth, wireCall } from "./near-auth";

/* One wallet connection for the whole app (HOT, Meteor, Nightly, WalletConnect via near-connect).
   The connector and the connected account live at module level, so the nav chip, the feed sheet
   and the town all see the same connection. Anything that attaches NEAR goes through here;
   guests' restricted keys cannot carry a deposit. With no wallet connected, a Google or email sign-in
   (lib/near-auth.ts) stands in: its account is the account, and each call is approved at NEAR Auth. */

type Connector = import("@hot-labs/near-connect").NearConnector;

let connectorPromise: Promise<Connector> | null = null;
let account: string | null = null;
let restored = false;
/** Whether the remembered connection has been looked up yet (pages can wait for it instead of saying "no wallet"). */
let ready = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const setAccount = (a: string | null) => { account = a; emit(); };

async function connector(): Promise<Connector> {
  if (!connectorPromise) {
    // wallets run as inline scripts in a sandboxed frame that inherits the page's CSP: they need the page's nonce
    const cspNonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || undefined;
    connectorPromise = import("@hot-labs/near-connect").then(({ NearConnector }) => new NearConnector({ network: "mainnet", cspNonce }));
  }
  return connectorPromise;
}

/** Restore a connection the wallet already remembers; runs once per page load. */
async function restore() {
  if (restored) return;
  restored = true;
  try {
    const c = await connector();
    const w = await c.wallet();
    const a = await w.getAccounts();
    setAccount(a[0]?.accountId ?? null);
  } catch {
    /* not connected yet */
  } finally {
    ready = true;
    emit();
  }
}

const subscribe = (l: () => void) => { listeners.add(l); if (typeof window !== "undefined") void restore(); return () => { listeners.delete(l); }; };
const getSnapshot = () => account;
const getServerSnapshot = () => null;
const getReady = () => ready;
const getServerReady = () => false;

/** The connected wallet's name ("HOT Wallet", "Meteor Wallet"…), for the account menu. */
export async function connectedWalletName(): Promise<string | null> {
  try {
    const w = await (await connector()).wallet();
    return (w as { manifest?: { name?: string } }).manifest?.name ?? null;
  } catch {
    return null;
  }
}

export function useWallet() {
  const connected = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const restoredYet = useSyncExternalStore(subscribe, getReady, getServerReady);
  const social = useNearAuth().user;
  // a connected wallet wins; otherwise the NEAR Auth account (null until a code adoption made one)
  const current = connected ?? social?.accountId ?? null;
  /** Calls go to NEAR Auth when no wallet is connected and a sign-in with an account is. */
  const viaNearAuth = () => account === null && nearAuthUser()?.accountId != null;

  const connect = useCallback(async () => {
    const c = await connector();
    const w = await c.connect();
    const a = await w.getAccounts();
    const accountId = a[0]?.accountId ?? null;
    setAccount(accountId);
    // sign in once, right after connecting (a message, no transaction): every pet this account owns opens
    // without asking again until the wallet disconnects. Declining is fine; pages ask again when needed.
    if (accountId) await signInAccount(accountId, (p) => w.signMessage({ message: p.message, recipient: p.recipient, nonce: p.nonce })).catch(() => undefined);
    return accountId;
  }, []);

  const disconnect = useCallback(async () => {
    if (account === null && nearAuthUser()) {
      forgetAccount();
      await nearAuthLogout();
      return;
    }
    const c = await connector();
    await c.disconnect().catch(() => undefined);
    forgetAccount();
    setAccount(null);
  }, []);

  /** Sign one function call. `deposit` is yoctoNEAR as a string. */
  const call = useCallback(async (receiverId: string, methodName: string, args: Record<string, unknown>, deposit = "0", gas = "60000000000000") => {
    if (viaNearAuth()) {
      const out = await nearAuthSend(receiverId, [wireCall(methodName, args, gas, deposit)]);
      const failure = txFailure(out);
      if (failure) throw new Error(failure);
      return out;
    }
    const c = await connector();
    const w = await c.wallet();
    const out = await w.signAndSendTransaction({ receiverId, actions: [{ type: "FunctionCall", params: { methodName, args, gas, deposit } }] });
    // a wallet may hand back a transaction that failed on chain instead of throwing: surface it as an error
    const failure = txFailure(out);
    if (failure) throw new Error(failure);
    return out;
  }, []);

  /** Several function calls to one contract in one transaction (one approval). */
  const callMany = useCallback(async (receiverId: string, calls: Array<{ methodName: string; args: Record<string, unknown>; gas?: string; deposit?: string }>) => {
    if (viaNearAuth()) {
      const out = await nearAuthSend(receiverId, calls.map((x) => wireCall(x.methodName, x.args, x.gas ?? "10000000000000", x.deposit ?? "0")));
      const failure = txFailure(out);
      if (failure) throw new Error(failure);
      return out;
    }
    const c = await connector();
    const w = await c.wallet();
    const out = await w.signAndSendTransaction({ receiverId, actions: calls.map((x) => ({ type: "FunctionCall" as const, params: { methodName: x.methodName, args: x.args, gas: x.gas ?? "10000000000000", deposit: x.deposit ?? "0" } })) });
    const failure = txFailure(out);
    if (failure) throw new Error(failure);
    return out;
  }, []);

  /** Add a function-call key to the connected account (the one-time duel key, lib/duel-key.ts). */
  const addKey = useCallback(async (accountId: string, publicKey: string, receiverId: string, methodNames: string[], allowance: string) => {
    if (viaNearAuth()) {
      const out = await nearAuthSend(accountId, [{ kind: "addKey", publicKey, permission: { receiverId, methodNames, allowance } }]);
      const failure = txFailure(out);
      if (failure) throw new Error(failure);
      return out;
    }
    const c = await connector();
    const w = await c.wallet();
    const out = await w.signAndSendTransaction({ receiverId: accountId, actions: [{ type: "AddKey", params: { publicKey, accessKey: { permission: { receiverId, methodNames, allowance } } } }] });
    const failure = txFailure(out);
    if (failure) throw new Error(failure);
    return out;
  }, []);

  /** Send NEAR to an account. `yocto` as a string. */
  const transfer = useCallback(async (receiverId: string, yocto: string) => {
    if (viaNearAuth()) return nearAuthSend(receiverId, [{ kind: "transfer", deposit: yocto }]);
    const c = await connector();
    const w = await c.wallet();
    return w.signAndSendTransaction({ receiverId, actions: [{ type: "Transfer", params: { deposit: yocto } }] });
  }, []);

  /** NEP-413: sign a message to prove the account, no transaction. */
  const signMessage = useCallback(async (p: { message: string; recipient: string; nonce: Uint8Array }) => {
    if (viaNearAuth()) throw new Error("Signing in to a pet's chat needs a NEAR wallet for now; Google sign-in signs transactions.");
    const c = await connector();
    const w = await c.wallet();
    return w.signMessage({ message: p.message, recipient: p.recipient, nonce: p.nonce });
  }, []);

  return { account: current, ready: restoredYet || current !== null, via: connected ? ("wallet" as const) : social ? ("nearauth" as const) : null, connect, disconnect, call, callMany, addKey, transfer, signMessage };
}

/** Decimal NEAR (number or string) to yoctoNEAR, exactly, up to 24 decimals. Throws on anything that is not a positive amount. */
export function nearToYocto(near: number | string): string {
  const s = String(near).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("Enter an amount in NEAR, like 0.25");
  const [whole, frac = ""] = s.split(".");
  if (frac.length > 24) throw new Error("Too many decimals");
  return (BigInt(whole) * 10n ** 24n + BigInt((frac + "0".repeat(24)).slice(0, 24))).toString();
}

/** The failure inside a finished transaction, as the contract's own words when there are some. */
export function txFailure(out: unknown): string | null {
  const o = out as { status?: Record<string, unknown>; receipts_outcome?: Array<{ outcome?: { status?: Record<string, unknown> } }> } | null | undefined;
  if (!o || typeof o !== "object") return null;
  const bad = (o.status && "Failure" in o.status ? o.status : null) ?? (o.receipts_outcome ?? []).map((r) => r.outcome?.status).find((st) => st && "Failure" in st);
  if (!bad) return null;
  return contractMessage(JSON.stringify(bad)) ?? "The contract refused that transaction";
}

/** A contract's own panic text, out of whatever an RPC or wallet wrapped it in. */
function contractMessage(m: string): string | null {
  const hit = m.match(/Smart contract panicked: (?:panicked at [^\s:]+:\d+:\d+:\\?n?)?([^"\\]+)/) ?? m.match(/ExecutionError\\?":\\?"([^"\\]+)/);
  return hit ? hit[1].trim() : null;
}

/** What a failed wallet transaction means in plain words. */
export function describeTxError(e: unknown, fallback = "The transaction did not go through"): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  // the contract's own words first: "The challenge window has closed" is a refusal, not a cancel
  const own = contractMessage(m);
  if (own) return own.length < 200 ? own : fallback;
  if (/user (rejected|cancel)|rejected by user|cancelled by user|User closed|denied|dismiss|reject/i.test(m)) return "You cancelled it in the wallet. Nothing was sent.";
  if (/insufficient|not enough|NotEnoughBalance|LackBalance/i.test(m)) return "Not enough NEAR in the wallet for that amount plus gas.";
  if (/cannot be converted to a BigInt|Enter an amount|Too many decimals/i.test(m)) return "Enter an amount in NEAR, like 0.25.";
  if (/No wallet|not connected|wallet\(\)/i.test(m)) return "Connect a wallet first.";
  if (/Exceeded the allowance|allowance/i.test(m)) return "This key's gas allowance is used up. Link a wallet to keep going.";
  if (m && m.length < 140 && !/^\{/.test(m)) return m;
  return fallback;
}
