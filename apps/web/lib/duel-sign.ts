"use client";

import { useCallback, useEffect, useState } from "react";
import { ARENA, guestCall, guestNear } from "./guest-sign";
import { DUEL_ALLOWANCE, DUEL_METHODS, duelCall, duelKey, newDuelKey } from "./duel-key";
import { loadSession } from "./session";
import { useWallet } from "./wallet";

/* Who signs a duel call, in one place for the arena and the duel page: a guest pet with its own key in this
   browser (gas paid by the relayer); a wallet owner with the one-time duel key when they have one (no
   pop-up), else with the wallet. `keyReady` is null while unknown, then whether this browser holds a key. */

const SKIP = "kibble.duelkey.skip";
const skipped = () => { try { return localStorage.getItem(SKIP) === "1"; } catch { return false; } };

export function useDuelSigner() {
  const wallet = useWallet();
  const [keyReady, setKeyReady] = useState<boolean | null>(null);
  const [guestPet, setGuestPet] = useState<string | null>(null);
  const [skip, setSkip] = useState(false);
  useEffect(() => { setGuestPet(loadSession()?.petId ?? null); setSkip(skipped()); }, []);
  useEffect(() => {
    if (!wallet.account) { setKeyReady(null); return; }
    let alive = true;
    duelKey(wallet.account).then((k) => alive && setKeyReady(!!k)).catch(() => alive && setKeyReady(false));
    return () => { alive = false; };
  }, [wallet.account]);

  const isGuestPet = useCallback((petId: string) => guestPet === petId && !!guestNear(ARENA), [guestPet]);

  /** Whether signing for this pet would open the wallet and the owner hasn't chosen yet: offer the key first. */
  const shouldOffer = useCallback((petId: string) => !isGuestPet(petId) && !!wallet.account && keyReady === false && !skip, [isGuestPet, wallet.account, keyReady, skip]);

  const sign = useCallback(async (petId: string, method: string, args: Record<string, unknown>) => {
    if (isGuestPet(petId)) { await guestCall(ARENA, method, args, "100 Tgas"); return; }
    if (!wallet.account) throw new Error("Connect the wallet that owns this pet");
    if (keyReady && (await duelKey(wallet.account))) { await duelCall(wallet.account, method, args); return; }
    await wallet.call(ARENA, method, args, "0", "100000000000000");
  }, [isGuestPet, wallet, keyReady]);

  /** Approve the duel key once in the wallet. */
  const setupKey = useCallback(async () => {
    if (!wallet.account) throw new Error("Connect your wallet first");
    const k = newDuelKey();
    await wallet.addKey(wallet.account, k.publicKey, ARENA, DUEL_METHODS, DUEL_ALLOWANCE);
    k.keep(wallet.account);
    setKeyReady(true);
  }, [wallet]);

  const askEveryTime = useCallback(() => { try { localStorage.setItem(SKIP, "1"); } catch { /* this page only */ } setSkip(true); }, []);

  return { wallet, keyReady, isGuestPet, shouldOffer, sign, setupKey, askEveryTime, guestPet };
}
