import "server-only";
import { RNearClient, type Transaction } from "@rhea-finance/rnear-sdk";
import { WRITE_RPC } from "./rpc-net";

/* rNEAR, RHEA Finance's liquid staking on NEAR (lst.rhealab.near), on the Earn page (7 Nov). RHEA's own SDK
   (@rhea-finance/rnear-sdk) reads the contract and builds each transaction here on the server, so the page needs
   no new hosts in its CSP; the player's NEAR wallet signs it. Kibble holds nothing: the rNEAR is the player's,
   in their own account. Pet savings can stake through the same contract (contracts/pets savings::RNEAR_POOL). */

export const RNEAR = "lst.rhealab.near";
const client = new RNearClient({ network: "mainnet", config: { rpcUrls: [WRITE_RPC, "https://free.rpc.fastnear.com"], requestTimeoutMs: 8_000 } });

let summaryCache: { at: number; value: RNearSummary } | null = null;

export type RNearSummary = { price: string; apy: string | null; staked: string; validators: number; waitHours: number };
export type RNearAccount = { rnear: string; stakedNear: string; pendingNear: string; canWithdraw: boolean; registered: boolean };
/** One call the player's wallet signs: always a single contract, so lib/wallet.ts callMany sends it. */
export type RNearTx = { receiverId: string; calls: Array<{ methodName: string; args: Record<string, unknown>; gas: string; deposit: string }>; expectedNear?: string; minimumNear?: string };

/** The price of 1 rNEAR in NEAR, the APY RHEA publishes, what is staked: kept 5 minutes. */
export async function rnearSummary(): Promise<RNearSummary> {
  if (summaryCache && Date.now() - summaryCache.at < 5 * 60_000) return summaryCache.value;
  const [s, apy] = await Promise.all([client.getSummary(), client.getApy().catch(() => null)]);
  const value = { price: s.ftPrice.amount, apy, staked: s.totalStakedNear.amount, validators: s.validatorCount, waitHours: s.unstakeWaitingHours };
  summaryCache = { at: Date.now(), value };
  return value;
}

export async function rnearAccount(accountId: string): Promise<RNearAccount> {
  const [bal, d, registered] = await Promise.all([client.getRNearBalance(accountId), client.getAccountDetails(accountId), client.isRegistered(accountId)]);
  return { rnear: bal.amount, stakedNear: d.stakedNear.amount, pendingNear: d.pendingNear.amount, canWithdraw: d.canWithdraw, registered };
}

const asTx = (t: Transaction, extra: Partial<RNearTx> = {}): RNearTx => {
  if (t.receiverId !== RNEAR) throw new Error("Not an rNEAR transaction");
  return {
    receiverId: t.receiverId,
    calls: t.actions.map((a) => {
      if (a.type !== "FunctionCall") throw new Error("Not a function call");
      const p = a.params as { methodName: string; args: Record<string, unknown>; gas: string; deposit: string };
      return { methodName: p.methodName, args: p.args, gas: String(p.gas), deposit: String(p.deposit) };
    }),
    ...extra,
  };
};

const AMOUNT = /^\d{1,9}(\.\d{1,24})?$/;

/** The transaction for one action, for the player's own account: stake NEAR, unstake rNEAR (about 30 hours, or
    at once through RHEA's exchange), or withdraw what has unlocked. */
export async function rnearTx(action: string, accountId: string, amount?: string): Promise<RNearTx> {
  const need = () => {
    if (!amount || !AMOUNT.test(amount) || Number(amount) <= 0) throw new Error("Give an amount, like 1.5");
    return amount;
  };
  if (action === "stake") {
    if (Number(need()) < 0.1) throw new Error("Stake at least 0.1 NEAR");
    return asTx(await client.buildStakeTransaction({ accountId, nearAmount: need() }));
  }
  if (action === "unstake") return asTx(await client.buildUnstakeTransaction(amount === "all" ? { accountId, all: true } : { accountId, rNearAmount: need() }));
  if (action === "instant") {
    const q = await client.buildInstantUnstakeTransaction({ accountId, rNearAmount: need(), slippage: 0.005 });
    return asTx(q.transaction, { expectedNear: q.expectedNear.amount, minimumNear: q.minimumNear.amount });
  }
  if (action === "withdraw") return asTx(client.buildWithdrawTransaction({ accountId }));
  throw new Error("Unknown action");
}
