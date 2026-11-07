import "server-only";

/* RHEA's cross-chain swap API (api.rhea.finance, 7 Nov): adopt a pet paying from EVM chains 1-Click doesn't
   serve (Avalanche, Monad, Sonic, Berachain, Unichain, Gnosis), in their native coin, from the buyer's own
   EVM wallet. RHEA routes the swap (mostly through NEAR Intents) into wNEAR delivered, as a plain transfer, to
   the sponsor account; from there the adoption runs exactly as a 1-Click one (lib/intents-adopt.ts). Next to
   1-Click, never instead of it. Off until RHEA_API_KEY is set (a key from boss.rhea.finance; it stays on the
   server). Docs: github.com/rhea-finance/rhea-sdk-docs CrossChainDexAPI.md. */

const BASE = "https://api.rhea.finance";
const NATIVE = "0x0000000000000000000000000000000000000000";

export const rheaEnabled = () => Boolean(process.env.RHEA_API_KEY);

/** The chains offered through RHEA, each in its native coin (no token approval to sign). */
export const RHEA_CHAINS: Array<{ chainId: number; symbol: string; label: string; decimals: number }> = [
  { chainId: 43114, symbol: "AVAX", label: "AVAX on Avalanche", decimals: 18 },
  { chainId: 143, symbol: "MON", label: "MON on Monad", decimals: 18 },
  { chainId: 146, symbol: "S", label: "S on Sonic", decimals: 18 },
  { chainId: 80094, symbol: "BERA", label: "BERA on Berachain", decimals: 18 },
  { chainId: 130, symbol: "ETH", label: "ETH on Unichain", decimals: 18 },
  { chainId: 100, symbol: "xDAI", label: "xDAI on Gnosis", decimals: 18 },
];
export const rheaChain = (chainId: number) => RHEA_CHAINS.find((c) => c.chainId === chainId);

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RHEA_API_KEY ?? ""}`, ...init.headers }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  const body = (await r.json().catch(() => null)) as { code?: number; msg?: string; data?: T } | null;
  if (!r.ok || !body || body.code !== 0) throw new Error(body?.msg ? `RHEA: ${body.msg}` : `RHEA answered ${r.status}`);
  return body.data as T;
}

type Best = { router: string; amountOut?: string; estimatedOut?: string; minAmountOut?: string; preSwap?: unknown; bridge?: unknown; market?: unknown; quoteId?: string };
type QuoteData = { isCrossChain: boolean; bestQuote?: Best | null };
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

async function quoteFor(chainId: number, amountIn: bigint, sender: string, recipient: string) {
  const body = { fromChain: String(chainId), toChain: "near", tokenIn: NATIVE, tokenOut: "wrap.near", amountIn: amountIn.toString(), slippage: 100, quoteWaitingTimeMs: 3000, sameChainTimeoutMs: 500, crossChainTimeoutMs: 3000, sender, recipient };
  const q = await api<QuoteData>("/api/v2/swap/quote", { method: "POST", body: JSON.stringify(body) });
  const b = q.bestQuote;
  if (!b?.router) throw new Error("RHEA found no route for that coin just now. Try another.");
  const min = b.minAmountOut ?? b.amountOut ?? b.estimatedOut ?? "";
  if (!/^\d+$/.test(min) || min === "0") throw new Error("RHEA's quote had no amount. Try again in a moment.");
  return { body, best: b, min: BigInt(min) };
}

/** The EVM transaction the buyer signs (value in wei), and what tracks it. */
export type RheaBuild = { chainId: number; to: string; data: string; value: string; gasLimit?: string; amountIn: string; minOut: string; orderId: string; router: string; depositAddress: string };

/** A swap from `chainId`'s native coin that delivers at least `need` wNEAR (yocto) to `recipient`, sent from
    `sender`: priced from a probe quote of one coin, then quoted again for that amount plus 2%, and refused
    unless RHEA's guaranteed minimum covers `need`. Anything above it stays with the sponsor's wNEAR. */
export async function rheaSwapFor(chainId: number, need: bigint, sender: string, recipient: string): Promise<RheaBuild> {
  const chain = rheaChain(chainId);
  if (!chain) throw new Error("That chain isn't offered");
  if (!EVM_ADDRESS.test(sender)) throw new Error("Connect an EVM wallet first");
  const one = 10n ** BigInt(chain.decimals);
  const probe = await quoteFor(chainId, one, sender, recipient);
  const amountIn = (need * one * 102n) / (probe.min * 100n) + 1n;
  const q = await quoteFor(chainId, amountIn, sender, recipient);
  if (q.min < need) throw new Error("RHEA's quote wouldn't cover the whole adoption. Try again in a moment, or another coin.");
  const { quoteWaitingTimeMs: _a, sameChainTimeoutMs: _b, crossChainTimeoutMs: _c, ...common } = q.body;
  const b = q.best;
  const build = await api<{ chainType?: string; router?: string; statusRouter?: string; orderId?: string; executionType?: string; approve?: unknown; tx?: { to?: string; data?: string; value?: string; gasLimit?: string; chainId?: number }; deposit?: { depositAddress?: string; orderId?: string } }>("/api/v2/swap/swap", {
    method: "POST",
    body: JSON.stringify({ ...common, router: b.router, expectedOut: b.amountOut ?? b.estimatedOut, minAmountOut: b.minAmountOut ?? b.amountOut ?? b.estimatedOut, preSwap: b.preSwap ?? null, bridge: b.bridge ?? null, ...(b.market ? { market: b.market } : {}), ...(b.quoteId ? { quoteId: b.quoteId } : {}) }),
  });
  // a native coin needs no approval; a signed-order route would need a flow this page doesn't have
  if (build.approve || (build.executionType && build.executionType !== "transaction")) throw new Error("RHEA offered a route this page can't sign. Try again, or another coin.");
  const tx = build.tx;
  if (!tx?.to || !EVM_ADDRESS.test(tx.to) || typeof tx.data !== "string" || !/^\d+$/.test(String(tx.value ?? "0")) || (tx.chainId && Number(tx.chainId) !== chainId)) throw new Error("RHEA's transaction didn't check out. Try again.");
  const orderId = build.orderId ?? build.deposit?.orderId ?? build.deposit?.depositAddress ?? "";
  const router = build.statusRouter ?? build.router ?? b.router;
  if (!orderId) throw new Error("RHEA gave no order to track. Try again.");
  return { chainId, to: tx.to, data: tx.data, value: String(tx.value ?? "0"), gasLimit: tx.gasLimit, amountIn: amountIn.toString(), minOut: q.min.toString(), orderId, router, depositAddress: build.deposit?.depositAddress ?? "" };
}

/** Tells RHEA the buyer's transaction hash, which it needs to track the order (its docs: report once a hash exists). */
export async function rheaReport(b: { sender: string; recipient: string; hash: string; chainId: number; amountIn: string; minOut: string; router: string; orderId: string; depositAddress: string }) {
  await api("/api/swap/report", {
    method: "POST",
    body: JSON.stringify({ sender: b.sender, recipient: b.recipient, from_hash: b.hash, from_token: NATIVE, to_token: "wrap.near", deposit_address: b.depositAddress, from_chain: String(b.chainId), to_chain: "near", is_cross_chain: true, amount_in: b.amountIn, estimated_out: b.minOut, router: b.router, tx_type: "cross-chain", swapId: b.orderId }),
  });
}

/** RHEA's order status in 1-Click's words, so the adoption reads it the same way. */
export async function rheaStatus(orderId: string, router: string): Promise<string> {
  const d = await api<{ status?: string }>(`/api/swap/order-status?orderId=${encodeURIComponent(orderId)}&router=${encodeURIComponent(router)}`);
  const s = String(d.status ?? "").toUpperCase();
  if (["SUCCESS", "COMPLETED", "FILLED"].includes(s)) return "SUCCESS";
  if (["FAILED", "REFUNDED", "EXPIRED"].includes(s)) return s;
  return s === "PENDING" || s === "CREATED" ? "PENDING_DEPOSIT" : "PROCESSING";
}
