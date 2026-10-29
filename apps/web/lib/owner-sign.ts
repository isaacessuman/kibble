"use client";

import { PETS, guestCall } from "./guest-sign";
import { loadSession } from "./session";

/* Calls on the pets contract that spend a pet's bowl (buy_look from the bowl, set_outfit, equip_look)
   are signed by the owner, never by the server (28 Oct): the brain's key has no way into a bowl but
   a proven thought. A wallet owner signs with the wallet (1 yoctoNEAR, a full-access signature); a
   guest signs with its own restricted key, and relayer.kibble.near pays the gas (NEP-366). */

type Wallet = { account: string | null; callMany: (receiverId: string, calls: Array<{ methodName: string; args: Record<string, unknown>; gas?: string; deposit?: string }>) => Promise<unknown> };
export type PetsCall = { method: "buy_look" | "set_outfit" | "equip_look"; args: Record<string, unknown> };

/** Guests made before 28 Oct hold a pets key without buy_look and equip_look: the relay refuses those. */
export const OLD_GUEST_KEY = "This guest key was made before bowl shopping moved to your own key. Link a wallet to this pet (Settings → Link a wallet) to shop from its bowl.";

/** Who can sign for a pet owned by `owner` in this browser: "guest", "wallet", or null. */
export function signerFor(owner: string, wallet: Pick<Wallet, "account">): "guest" | "wallet" | null {
  if (loadSession()?.accountId === owner) return "guest";
  if (wallet.account && wallet.account === owner) return "wallet";
  return null;
}

/** Send the calls in order, signed by the owner. A wallet signs them in batches of nine (one approval
    each, under the 300 Tgas a transaction carries); a guest relays them one by one. */
export async function ownerCalls(owner: string, wallet: Wallet, calls: PetsCall[]): Promise<void> {
  const who = signerFor(owner, wallet);
  if (!who) throw new Error("Sign in as this pet's owner: connect the wallet that owns it, or open it in the browser that adopted it");
  if (who === "guest") {
    for (const c of calls) {
      try {
        await guestCall(PETS, c.method, c.args, "30 Tgas");
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(/cannot make this call|not one a guest may relay/i.test(message) && c.method !== "set_outfit" ? OLD_GUEST_KEY : message);
      }
    }
    return;
  }
  for (let i = 0; i < calls.length; i += 9) {
    await wallet.callMany(PETS, calls.slice(i, i + 9).map((c) => ({ methodName: c.method, args: c.args, deposit: "1", gas: "30000000000000" })));
  }
}
