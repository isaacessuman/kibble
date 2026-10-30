import { createHash, createPublicKey, verify } from "node:crypto";

/* 1-Click signs every quote with its manager key (docs.near-intents.org, "Verify quote signature"; the
   same rule as @defuse-protocol/one-click-sdk-typescript 0.1.26 verifyQuoteSignature): ed25519 over the
   base58 text of sha256(stable JSON of the quote request, the quote, and the timestamp). A real (non-dry)
   quote also signs its deposit address, so a quote whose deposit address was swapped on the way fails. */

export const ONE_CLICK_MANAGER_KEY = "ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function b58encode(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`), s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b === 0) s = `1${s}`; else break; }
  return s;
}
function b58decode(s: string): Buffer {
  let n = 0n;
  for (const ch of s) { const i = B58.indexOf(ch); if (i < 0) throw new Error("not base58"); n = n * 58n + BigInt(i); }
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let zeros = 0;
  while (s[zeros] === "1") zeros++;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(n === 0n ? "" : hex, "hex")]);
}
/** json-stable-stringify: keys sorted at every level, undefined left out of objects. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : stable(x))).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

type Raw = Record<string, unknown>;
export type QuoteResponse = { quoteRequest?: Raw; quote?: Raw; signature?: string; timestamp?: string };
const opt = (v: unknown) => (v ? v : undefined);

/** The text 1-Click signed for this quote response. */
export function signedText(r: QuoteResponse): string {
  const q = r.quoteRequest ?? {}, x = r.quote ?? {};
  const request = {
    dry: q.dry, swapType: q.swapType, slippageTolerance: q.slippageTolerance, originAsset: q.originAsset, depositType: q.depositType,
    destinationAsset: q.destinationAsset, amount: q.amount, refundTo: q.refundTo, refundType: q.refundType, recipient: q.recipient,
    recipientType: q.recipientType, deadline: q.deadline, quoteWaitingTimeMs: opt(q.quoteWaitingTimeMs), referral: opt(q.referral),
    virtualChainRecipient: opt(q.virtualChainRecipient), virtualChainRefundRecipient: opt(q.virtualChainRefundRecipient), customRecipientMsg: opt(q.customRecipientMsg),
  };
  const amounts = { amountIn: x.amountIn, amountInFormatted: x.amountInFormatted, amountInUsd: x.amountInUsd, minAmountIn: x.minAmountIn, amountOut: x.amountOut, amountOutFormatted: x.amountOutFormatted, amountOutUsd: x.amountOutUsd, minAmountOut: x.minAmountOut };
  const quote = q.dry
    ? amounts
    : { ...amounts, depositAddress: opt(x.depositAddress), depositMemo: opt(x.depositMemo), deadline: opt(x.deadline), timeWhenInactive: opt(x.timeWhenInactive), timeEstimate: opt(x.timeEstimate), refundFee: opt(x.refundFee), withdrawFee: opt(x.withdrawFee) };
  return b58encode(createHash("sha256").update(stable({ ...request, ...quote, timestamp: r.timestamp })).digest());
}

/** Whether 1-Click's manager key signed this quote response exactly as it reads. */
export function quoteSigned(r: QuoteResponse, managerKey = ONE_CLICK_MANAGER_KEY): boolean {
  try {
    if (!r.signature || !r.timestamp) return false;
    const pub = b58decode(managerKey.replace(/^ed25519:/, ""));
    const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pub]), format: "der", type: "spki" });
    return verify(null, Buffer.from(signedText(r)), key, b58decode(r.signature.replace(/^ed25519:/, "")));
  } catch {
    return false;
  }
}
