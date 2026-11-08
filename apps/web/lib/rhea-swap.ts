import "server-only";

/* RHEA's cross-chain swap API (api.rhea.finance, 7 Nov): adopt a pet paying from EVM chains the page's 1-Click
   list doesn't offer (Avalanche, Monad, Berachain, Plasma, Robinhood Chain), in their native coin, from the buyer's own
   EVM wallet. RHEA routes the swap (mostly through NEAR Intents) into wNEAR delivered, as a plain transfer, to
   the sponsor account; from there the adoption runs exactly as a 1-Click one (lib/intents-adopt.ts). Next to
   1-Click, never instead of it. Off until RHEA_API_KEY is set (a key from boss.rhea.finance; it stays on the
   server). Docs: github.com/rhea-finance/rhea-sdk-docs CrossChainDexAPI.md. */

const BASE = "https://api.rhea.finance";
const NATIVE = "0x0000000000000000000000000000000000000000";

export const rheaEnabled = () => Boolean(process.env.RHEA_API_KEY);

/** The chains offered through RHEA, each in its native coin (no token approval to sign): the ones RHEA quoted a
    route for into wNEAR on 8 Nov with our key (all through NEAR Intents). Sonic, Unichain, Gnosis, X Layer,
    Katana, Tempo and Pharos had none. */
export const RHEA_CHAINS: Array<{ chainId: number; symbol: string; label: string; decimals: number }> = [
  { chainId: 43114, symbol: "AVAX", label: "AVAX on Avalanche", decimals: 18 },
  { chainId: 143, symbol: "MON", label: "MON on Monad", decimals: 18 },
  { chainId: 80094, symbol: "BERA", label: "BERA on Berachain", decimals: 18 },
  { chainId: 9745, symbol: "XPL", label: "XPL on Plasma", decimals: 18 },
  { chainId: 4663, symbol: "ETH", label: "ETH on Robinhood Chain", decimals: 18 },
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

/** A quote, asked once more when a route only timed out (NEAR Intents' quote can take longer than RHEA waits). */
async function quoteFor(chainId: number, amountIn: bigint, sender: string, recipient: string) {
  try {
    return await quoteOnce(chainId, amountIn, sender, recipient);
  } catch (e) {
    if (!(e instanceof Error && /timeout|timed out/i.test(e.message))) throw e;
    return quoteOnce(chainId, amountIn, sender, recipient);
  }
}

async function quoteOnce(chainId: number, amountIn: bigint, sender: string, recipient: string) {
  const body = { fromChain: String(chainId), toChain: "near", tokenIn: NATIVE, tokenOut: "wrap.near", amountIn: amountIn.toString(), slippage: 100, quoteWaitingTimeMs: 5000, sameChainTimeoutMs: 2000, crossChainTimeoutMs: 6000, sender, recipient };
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
  const build = await api<{ chainType?: string; router?: string; statusRouter?: string; orderId?: string; executionType?: string; approve?: unknown; tx?: { to?: string; data?: string; value?: string; gasLimit?: string; chainId?: number }; deposit?: { depositAddress?: string; orderId?: string; minAmountOut?: string } }>("/api/v2/swap/swap", {
    method: "POST",
    body: JSON.stringify({ ...common, router: b.router, expectedOut: b.amountOut ?? b.estimatedOut, minAmountOut: b.minAmountOut ?? b.amountOut ?? b.estimatedOut, preSwap: b.preSwap ?? null, bridge: b.bridge ?? null, ...(b.market ? { market: b.market } : {}), ...(b.quoteId ? { quoteId: b.quoteId } : {}) }),
  });
  // a native coin needs no approval; a signed-order route would need a flow this page doesn't have
  if (build.approve || (build.executionType && build.executionType !== "transaction")) throw new Error("RHEA offered a route this page can't sign. Try again, or another coin.");
  const tx = build.tx;
  // the value comes as hex ("0x429d…") or decimal; either way it must be the amount quoted, on this chain. On a
  // NEAR Intents route the transaction is a plain transfer to the deposit address RHEA names: it must go there
  const raw = String(tx?.value ?? "");
  const value = /^0x[0-9a-fA-F]+$/.test(raw) ? BigInt(raw) : /^\d+$/.test(raw) ? BigInt(raw) : -1n;
  const dep = build.deposit?.depositAddress ?? "";
  if (!tx?.to || !EVM_ADDRESS.test(tx.to) || typeof tx.data !== "string" || value !== amountIn || (tx.chainId && Number(tx.chainId) !== chainId)) throw new Error("RHEA's transaction didn't check out. Try again.");
  // only a NEAR Intents route (8 Nov scan): a plain transfer of the coin to a 1-Click deposit address, which the
  // adoption then settles on 1-Click's own status (recipient and asset checked there). Any other route is refused
  if (!EVM_ADDRESS.test(dep) || dep.toLowerCase() !== tx.to.toLowerCase() || !/^(0x)?$/.test(tx.data)) throw new Error("RHEA offered a route this page can't check. Try again, or another coin.");
  // the deposit's own guaranteed minimum, when it is lower than the quote's, is what counts
  const depMin = /^\d+$/.test(String(build.deposit?.minAmountOut ?? "")) ? BigInt(String(build.deposit!.minAmountOut)) : q.min;
  const minOut = depMin < q.min ? depMin : q.min;
  if (minOut < need) throw new Error("RHEA's quote wouldn't cover the whole adoption. Try again in a moment, or another coin.");
  const orderId = build.orderId ?? build.deposit?.orderId ?? dep;
  const router = build.statusRouter ?? build.router ?? b.router;
  if (!orderId) throw new Error("RHEA gave no order to track. Try again.");
  return { chainId, to: tx.to, data: tx.data, value: value.toString(), gasLimit: tx.gasLimit, amountIn: amountIn.toString(), minOut: minOut.toString(), orderId, router, depositAddress: dep };
}

/** Tells RHEA the buyer's transaction hash, which it needs to track the order (its docs: report once a hash exists). */
export async function rheaReport(b: { sender: string; recipient: string; hash: string; chainId: number; amountIn: string; minOut: string; router: string; orderId: string; depositAddress: string }) {
  await api("/api/swap/report", {
    method: "POST",
    body: JSON.stringify({ sender: b.sender, recipient: b.recipient, from_hash: b.hash, from_token: NATIVE, to_token: "wrap.near", deposit_address: b.depositAddress, from_chain: String(b.chainId), to_chain: "near", is_cross_chain: true, amount_in: b.amountIn, estimated_out: b.minOut, router: b.router, tx_type: "cross-chain", swapId: b.orderId }),
  });
}

/** 1-Click's own status words, which RHEA passes on for a NEAR Intents order (8 Nov, live). */
const ONECLICK = ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS", "INCOMPLETE_DEPOSIT", "REFUNDED", "FAILED", "EXPIRED"];

/** RHEA's order status in 1-Click's words, so the adoption reads it the same way, and what arrived when it says. */
export async function rheaStatus(orderId: string, router: string): Promise<{ status: string; amountOut?: string }> {
  const d = await api<{ status?: string; amountOut?: string | null; swapDetails?: { amountOut?: string | null } }>(`/api/swap/order-status?orderId=${encodeURIComponent(orderId)}&router=${encodeURIComponent(router)}`);
  const s = String(d.status ?? "").toUpperCase();
  const out = [d.swapDetails?.amountOut, d.amountOut].find((v) => typeof v === "string" && /^\d+$/.test(v)) ?? undefined;
  const status = ONECLICK.includes(s) ? s : ["COMPLETED", "FILLED"].includes(s) ? "SUCCESS" : s === "PENDING" || s === "CREATED" ? "PENDING_DEPOSIT" : s === "IN_PROGRESS" ? "PROCESSING" : s || "PROCESSING";
  return { status, amountOut: out };
}
