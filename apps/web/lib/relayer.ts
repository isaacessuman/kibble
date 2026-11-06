import "server-only";
import { InMemoryKeyStore, Near } from "near-kit";
import { signerNetwork, signerRetry } from "./rpc-net";

/* relayer.kibble.near: pays the gas for guests' meta transactions (app/api/relay) and for NEAR Auth signatures
   (app/api/auth/near/sign). It holds only gas money. */
export const RELAYER = process.env.RELAYER_ACCOUNT ?? "relayer.kibble.near";

let relayer: Near | undefined;
export function relayerSigner(): Near {
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) throw new Error("The relayer is not configured");
  // the keyed write endpoint (NEAR_RPC_URL) with retries, like every other server signer (lib/rpc-net.ts)
  if (!relayer) relayer = new Near({ network: signerNetwork(), retryConfig: signerRetry(), keyStore: new InMemoryKeyStore({ [RELAYER]: key }), defaultSignerId: RELAYER });
  return relayer;
}
