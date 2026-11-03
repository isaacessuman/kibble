import "server-only";
import { getDoc, putDoc } from "./db";
import { feedTierTerms } from "./feed-terms";
import { cached, getPetView, near, PETS, type PetView } from "./near";

/* Reading the pets contract as it was just before a feed transaction. A feed's XP and kibble land with
   it, so a route that checks a pet after the feed sees the fed pet, not the one the payer saw. The
   transaction's receipt runs on the pets contract a block or more after the block that included it,
   so that block's parent is always before the feed. An RPC that no longer keeps state that old (a
   couple of days on a regular node) answers null, and the caller decides what that means. */

const rpcUrl = () => process.env.NEAR_RPC_URL ?? "https://rpc.mainnet.fastnear.com";

/** The hash of the block before the one that included a transaction. */
async function parentOf(blockHash: string): Promise<string | null> {
  const r = await fetch(rpcUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "block", params: { block_id: blockHash } }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as { result?: { header?: { prev_hash?: string } } } | null;
  return j?.result?.header?.prev_hash ?? null;
}

/** A pets-contract view at the block before `blockHash`; null when it can't be read. */
export async function viewBefore<T>(blockHash: string, method: string, args: object): Promise<T | null> {
  const prev = await parentOf(blockHash);
  if (!prev) return null;
  return ((await near().view<T>(PETS, method, args, { blockId: prev }).catch(() => null)) ?? null) as T | null;
}

export const petBefore = (blockHash: string, petId: string) => viewBefore<PetView>(blockHash, "get_pet", { pet_id: petId });

export type FinalTx = {
  transaction: { signer_id: string; receiver_id: string; actions: Array<{ FunctionCall?: { method_name: string; args: string; deposit: string } }> };
  transaction_outcome?: { block_hash?: string };
  status: Record<string, unknown>;
};

/** A final transaction to the pets contract, or null when it isn't final (or doesn't exist) yet. */
export async function finalTx(txHash: string): Promise<FinalTx | null> {
  const r = await fetch(rpcUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: txHash, sender_account_id: PETS, wait_until: "FINAL" } }), signal: AbortSignal.timeout(15_000) });
  return ((await r.json()) as { result?: FinalTx }).result ?? null;
}

/** The fee the pets contract takes from a feed, in basis points; an unread config counts as a high one. */
export const feedFeeBps = () => cached("pets:feed-fee-bps", 3_600_000, async () => Number(((await near().view(PETS, "get_config", {})) as { feed_fee_bps?: number } | null)?.feed_fee_bps ?? 200)).catch(() => 500);

/** After paidSession: when the feed's own XP lifted the pet a price tier, the session is re-priced at
    the level before the feed (lib/feed-terms.ts). Runs before the token reaches the visitor, so no
    message can be spent in between. Returns the session's messages when it changed them. */
export async function repriceAtFeed(petId: string, txHash: string): Promise<number | null> {
  const sid = txHash.slice(0, 16); // as paidSession names it
  const rec = await getDoc<{ remaining: number; paid?: number }>(`talk-${sid}`);
  if (!rec?.paid) return null;
  const tx = await finalTx(txHash);
  const call = tx?.transaction.actions.find((a) => a.FunctionCall?.method_name === "feed")?.FunctionCall;
  const block = tx?.transaction_outcome?.block_hash;
  if (!call || !block) return null;
  const [was, now, fee] = await Promise.all([petBefore(block, petId), getPetView(petId), feedFeeBps()]);
  if (!was || !now) return null;
  const terms = feedTierTerms(BigInt(call.deposit), was.level, now.level, fee);
  if (!terms || terms.messages <= rec.remaining) return null;
  await putDoc(`talk-${sid}`, "talk", { remaining: terms.messages, paid: terms.paid });
  return terms.messages;
}
