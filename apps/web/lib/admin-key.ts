import "server-only";
import { near } from "./near";

/* The admin signs a message (NEP-413) with a full-access key of its account. Wallets don't all report
   the key the same way (some leave off "ed25519:"), so the key is normalised before it is looked up,
   and a refusal says which key the wallet used, so a wrong one is easy to spot. */
export async function adminKeyProblem(accountId: string, publicKey: string): Promise<string | null> {
  const pk = publicKey.includes(":") ? publicKey : `ed25519:${publicKey}`;
  const short = `${pk.slice(0, 16)}…`;
  let key: { permission?: unknown } | null = null;
  try { key = (await near().getAccessKey(accountId, pk)) as { permission?: unknown }; }
  catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/does not exist|not found|UNKNOWN_ACCESS_KEY|AccessKeyDoesNotExist/i.test(m)) return `Your wallet signed with key ${short}, which isn't on ${accountId}. Sign with the wallet that holds ${accountId}'s full-access key.`;
    return "Couldn't check your key on NEAR just now; try again in a moment.";
  }
  if (!key) return `Your wallet signed with key ${short}, which isn't on ${accountId}.`;
  if (key.permission !== "FullAccess") return `Your wallet signed with key ${short}, a limited key; sign with a full-access key of ${accountId}.`;
  return null;
}
export const normalKey = (publicKey: string) => (publicKey.includes(":") ? publicKey : `ed25519:${publicKey}`);
