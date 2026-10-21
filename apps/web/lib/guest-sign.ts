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
