"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* One wallet connection for the whole app (HOT, Meteor, Nightly, WalletConnect via near-connect).
   Anything that attaches NEAR (post a job, buy, list) goes through here; guests' restricted keys
   cannot carry a deposit. */

type Connector = import("@hot-labs/near-connect").NearConnector;

export function useWallet() {
  const ref = useRef<Connector | null>(null);
  const [account, setAccount] = useState<string | null>(null);

  const connector = useCallback(async () => {
    if (!ref.current) {
      const { NearConnector } = await import("@hot-labs/near-connect");
      ref.current = new NearConnector({ network: "mainnet" });
    }
    return ref.current;
  }, []);

  // restore a connection the wallet already remembers
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const c = await connector();
        const w = await c.wallet();
        const a = await w.getAccounts();
        if (alive) setAccount(a[0]?.accountId ?? null);
      } catch {
        /* not connected yet */
      }
    })();
    return () => {
      alive = false;
    };
  }, [connector]);

  const connect = useCallback(async () => {
    const c = await connector();
    const w = await c.connect();
    const a = await w.getAccounts();
    setAccount(a[0]?.accountId ?? null);
    return a[0]?.accountId ?? null;
  }, [connector]);

  const disconnect = useCallback(async () => {
    const c = await connector();
    await c.disconnect().catch(() => undefined);
    setAccount(null);
  }, [connector]);

  /** Sign one function call. `deposit` is yoctoNEAR as a string. */
  const call = useCallback(
    async (receiverId: string, methodName: string, args: Record<string, unknown>, deposit = "0", gas = "60000000000000") => {
      const c = await connector();
      const w = await c.wallet();
      return w.signAndSendTransaction({ receiverId, actions: [{ type: "FunctionCall", params: { methodName, args, gas, deposit } }] });
    },
    [connector],
  );

  /** Send NEAR to an account. `yocto` as a string. */
  const transfer = useCallback(
    async (receiverId: string, yocto: string) => {
      const c = await connector();
      const w = await c.wallet();
      return w.signAndSendTransaction({ receiverId, actions: [{ type: "Transfer", params: { deposit: yocto } }] });
    },
    [connector],
  );

  /** NEP-413: sign a message to prove the account, no transaction. */
  const signMessage = useCallback(
    async (p: { message: string; recipient: string; nonce: Uint8Array }) => {
      const c = await connector();
      const w = await c.wallet();
      return w.signMessage({ message: p.message, recipient: p.recipient, nonce: p.nonce });
    },
    [connector],
  );

  return { account, connect, disconnect, call, transfer, signMessage };
}

export const nearToYocto = (near: number) => (BigInt(Math.round(near * 1e6)) * 10n ** 18n).toString();
