/* A dry run's refund address (1 Nov): 1Click checks a refund address's format even on a dry quote, which
   has no deposit address and so can never move money or refund anything. A judge trying the money path
   with no funds may have no address on that chain, so a dry quote borrows a well-formed public one for its
   chain family. Never used for a real quote: those always take the person's own address. */

const EVM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"; // a well-known public Ethereum address
const SOLANA = "So11111111111111111111111111111111111111112"; // the wrapped-SOL mint
const BITCOIN = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"; // a well-known public Bitcoin address

/** A format-valid refund address for a dry quote from `assetId`, or null when the chain isn't known here. */
export function dryRefundFor(assetId: string): string | null {
  const a = assetId.toLowerCase();
  if (/^nep141:(eth|base|arb|op|pol|bsc|avax|gnosis|bera)[.-]/.test(a) || /^nep245:v2_1\.omni\.hot\.tg:(10|56|137|8453|43114|42161)_/.test(a)) return EVM;
  if (a.startsWith("nep141:sol")) return SOLANA;
  if (a.startsWith("nep141:btc.")) return BITCOIN;
  // a token that already lives on NEAR refunds to a NEAR account
  if (!a.includes("omft.near") && !a.startsWith("nep245:")) return "dry-run.near";
  return null;
}
