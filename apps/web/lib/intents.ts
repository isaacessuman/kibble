import "server-only";
import { PETS } from "./near";
import { quoteSigned } from "./oneclick-signature";

/* NEAR Intents 1-Click: feed a pet from any chain. We ask for a quote that delivers wNEAR to
   the pets contract with the pet's id in the message; the contract's ft_on_transfer credits the
   pet and unwraps. No API key is required; one lowers the fee. See RESEARCH.md §2. */

const BASE = "https://1click.chaindefuser.com/v0";
const TREASURY = process.env.TREASURY_ACCOUNT ?? "kibble.near";
/** Our feeding fee, in basis points, collected by 1-Click and split with them. */
const FEED_FEE_BPS = 200;

function headers() {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.ONECLICK_API_KEY) h.Authorization = `Bearer ${process.env.ONECLICK_API_KEY}`;
  return h;
}

export type Token = { assetId: string; symbol: string; blockchain: string; decimals: number; price?: number };

/** The chains we show. Everything 1-Click supports still works if the asset id is passed directly. */
const CURATED: Array<{ blockchain: string; symbol: string; label: string }> = [
  // first the chains that take a small feed; 1-Click set temporary minimums on some chains (29 Oct 2026:
  // BNB Chain $1,000, TRON $100), so those come last and the quote route explains the refusal
  { blockchain: "base", symbol: "USDC", label: "USDC on Base" },
  { blockchain: "sol", symbol: "USDC", label: "USDC on Solana" },
  { blockchain: "base", symbol: "ETH", label: "ETH on Base" },
  { blockchain: "sol", symbol: "SOL", label: "SOL on Solana" },
  { blockchain: "arb", symbol: "USDC", label: "USDC on Arbitrum" },
  { blockchain: "op", symbol: "USDC", label: "USDC on Optimism" },
  { blockchain: "pol", symbol: "USDC", label: "USDC on Polygon" },
  { blockchain: "eth", symbol: "USDC", label: "USDC on Ethereum" },
  { blockchain: "eth", symbol: "ETH", label: "ETH on Ethereum" },
  { blockchain: "near", symbol: "USDC", label: "USDC on NEAR" },
  { blockchain: "near", symbol: "USDT", label: "USDT on NEAR" },
  { blockchain: "doge", symbol: "DOGE", label: "Dogecoin" },
  { blockchain: "btc", symbol: "BTC", label: "Bitcoin" },
  // Zcash (4 Nov): native ZEC, from about 0.0014 ZEC; no memo, one deposit address per quote. From a shielded
  // wallet the deposit shows the amount, not which wallet paid
  { blockchain: "zec", symbol: "ZEC", label: "Zcash" },
  // USDT on TON and XRP are left out (4 Nov): they share one deposit address with a memo, which feeding,
  // adoption and bets refuse, since every record and /status is keyed by the address
  { blockchain: "tron", symbol: "USDT", label: "USDT on TRON" },
  { blockchain: "bsc", symbol: "USDT", label: "USDT on BNB Chain" },
  { blockchain: "bsc", symbol: "USDC", label: "USDC on BNB Chain" },
];

let tokenCache: { at: number; tokens: Token[] } | undefined;
export async function tokens(): Promise<Array<Token & { label: string }>> {
  if (!tokenCache || Date.now() - tokenCache.at > 10 * 60 * 1000) {
    const r = await fetch(`${BASE}/tokens`, { headers: headers(), next: { revalidate: 600 }, signal: AbortSignal.timeout(8_000) });
    if (!r.ok) throw new Error(`1-Click tokens: ${r.status}`);
    tokenCache = { at: Date.now(), tokens: (await r.json()) as Token[] };
  }
  const out: Array<Token & { label: string }> = [];
  for (const c of CURATED) {
    const t = tokenCache.tokens.find((x) => x.blockchain === c.blockchain && x.symbol === c.symbol);
    if (t) out.push({ ...t, label: c.label });
  }
  return out;
}

const CHAIN_NAMES: Record<string, string> = {
  abs: "Abstract", adi: "ADI", aleo: "Aleo", aptos: "Aptos", arb: "Arbitrum", avax: "Avalanche", base: "Base", bch: "Bitcoin Cash",
  bera: "Berachain", bsc: "BNB Chain", btc: "Bitcoin", cardano: "Cardano", dash: "Dash", doge: "Dogecoin", eth: "Ethereum", fogo: "Fogo",
  gnosis: "Gnosis", hood: "Robinhood Chain", hypercore: "Hyperliquid", ltc: "Litecoin", monad: "Monad", movement: "Movement", near: "NEAR",
  op: "Optimism", plasma: "Plasma", pol: "Polygon", qtc: "QTC", scroll: "Scroll", sol: "Solana", starknet: "Starknet", stellar: "Stellar",
  sui: "Sui", ton: "TON", tron: "TRON", xlayer: "X Layer", xrp: "XRP Ledger", zec: "Zcash",
};

/** Every token 1-Click accepts (bets take any of them): the curated ones first, then the rest by
    chain. wNEAR is left out; paying in NEAR is the wallet button. */
export async function allTokens(): Promise<Array<Token & { label: string }>> {
  const curated = await tokens();
  const seen = new Set(curated.map((t) => t.assetId));
  const rest = (tokenCache?.tokens ?? [])
    .filter((t) => !seen.has(t.assetId) && t.assetId !== "nep141:wrap.near")
    .map((t) => ({ ...t, label: `${t.symbol} on ${CHAIN_NAMES[t.blockchain] ?? t.blockchain}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...curated, ...rest];
}

export type Quote = {
  /** 1-Click's manager key signed this quote, deposit address included (lib/oneclick-signature.ts) */
  signed: boolean;
  correlationId: string;
  depositAddress: string;
  depositMemo: string | null;
  amountIn: string;
  amountInFormatted: string;
  amountOut: string;
  amountOutFormatted: string;
  amountOutUsd: string;
  /** what the deposit is worth in dollars (fees come off this side, docs: fee-config) */
  amountInUsd: string;
  deadline: string;
  timeEstimate: number;
};

/** Where the wNEAR goes and what the receiving contract is told. Feeding: the pets contract and the
    pet id. Kibble Odds: the odds contract and the bet (market, outcome, whose shares). Adoption: the
    sponsor account with no message (a plain wNEAR ft_transfer) and an exact amount out, so the sponsor
    gets the whole mint whatever the fees (1-Click charges every fee on the input side). */
export type Delivery = { recipient: string; msg?: Record<string, unknown>; feeBps: number; exactOut?: boolean };

/** 1-Click's refusal in a player's words: a temporary per-chain minimum names the amount and a chain that
    takes small feeds. */
export function quoteRefusal(message?: string): string | undefined {
  const min = message?.match(/minimum swap amount is \$([\d,.]+)/i);
  if (min) return `This chain needs at least $${min[1]} per swap for now (a temporary 1-Click limit). USDC on Base or Solana works from about $1.`;
  return message;
}

/** The request 1-Click is sent. No message means no customRecipientMsg at all (a plain transfer), never "{}". */
export function quoteBody(opts: { originAsset: string; amount: string; refundTo: string; dry: boolean; to: Delivery; now?: number }) {
  const to = opts.to;
  // an hour: long enough for a person to make an exchange withdrawal by hand
  const deadline = new Date((opts.now ?? Date.now()) + 60 * 60 * 1000).toISOString();
  return {
    dry: opts.dry,
    swapType: to.exactOut ? "EXACT_OUTPUT" : "EXACT_INPUT",
    originAsset: opts.originAsset,
    destinationAsset: "nep141:wrap.near",
    amount: opts.amount,
    depositType: "ORIGIN_CHAIN",
    recipientType: "DESTINATION_CHAIN",
    refundType: "ORIGIN_CHAIN",
    recipient: to.recipient,
    refundTo: opts.refundTo,
    ...(to.msg ? { customRecipientMsg: JSON.stringify(to.msg) } : {}),
    slippageTolerance: 100,
    deadline,
    referral: "kibble",
    appFees: to.feeBps > 0 ? [{ recipient: TREASURY, fee: to.feeBps }] : [],
    quoteWaitingTimeMs: 3000,
  };
}

export async function quote(opts: { petId?: string; originAsset: string; amount: string; refundTo: string; dry: boolean; to?: Delivery }): Promise<Quote> {
  const to: Delivery = opts.to ?? { recipient: PETS, msg: { pet_id: opts.petId }, feeBps: FEED_FEE_BPS };
  const body = quoteBody({ ...opts, to });
  const r = await fetch(`${BASE}/quote`, { method: "POST", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json()) as { message?: string; correlationId?: string; quote?: Record<string, string | number | null>; quoteRequest?: Record<string, unknown>; signature?: string; timestamp?: string };
  if (!r.ok || !j.quote) throw new Error(quoteRefusal(j.message) ?? `1-Click quote failed (${r.status})`);
  // the quote must be 1-Click's own, signed by its manager key, for exactly what we asked: a deposit
  // address, recipient or pet changed on the way would not check, and nobody is shown where to send money
  const sameAsAsked = j.quoteRequest?.recipient === body.recipient && (j.quoteRequest?.customRecipientMsg ?? undefined) === (body as { customRecipientMsg?: string }).customRecipientMsg && j.quoteRequest?.refundTo === body.refundTo
    && (!to.exactOut || (j.quoteRequest?.swapType === body.swapType && j.quoteRequest?.amount === body.amount));
  if (!sameAsAsked || !quoteSigned(j)) throw new Error("1-Click's signature on this quote didn't check out, so it isn't shown. Try again in a moment.");
  const q = j.quote;
  return {
    correlationId: j.correlationId ?? "",
    depositAddress: String(q.depositAddress ?? ""),
    depositMemo: (q.depositMemo as string | null) ?? null,
    amountIn: String(q.amountIn),
    amountInFormatted: String(q.amountInFormatted),
    amountOut: String(q.amountOut),
    amountOutFormatted: String(q.amountOutFormatted),
    amountOutUsd: String(q.amountOutUsd),
    amountInUsd: String(q.amountInUsd ?? ""),
    deadline: String(q.deadline),
    timeEstimate: Number(q.timeEstimate ?? 0),
    signed: true,
  };
}

export type Status = { status: string; swapDetails?: Record<string, unknown>; quoteResponse?: { quoteRequest?: { recipient?: string; destinationAsset?: string } } };

export async function status(depositAddress: string): Promise<Status> {
  const r = await fetch(`${BASE}/status?depositAddress=${encodeURIComponent(depositAddress)}`, { headers: headers(), cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`1-Click status: ${r.status}`);
  return (await r.json()) as Status;
}
