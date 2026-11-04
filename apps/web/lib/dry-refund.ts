/* A dry run's refund address (1 Nov): 1Click checks a refund address's format even on a dry quote, which
   has no deposit address and so can never move money or refund anything. A judge trying the money path
   with no funds may have no address on that chain, so a dry quote borrows a well-formed public one for its
   chain family. Never used for a real quote: those always take the person's own address. */

const EVM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"; // a well-known public Ethereum address
const SOLANA = "So11111111111111111111111111111111111111112"; // the wrapped-SOL mint
const BITCOIN = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"; // a well-known public Bitcoin address
const ZCASH = "t1VmmGiyjVNeCjxDZzg7vZmd99WyzVby9yC"; // a transparent address 1Click accepts as well formed

// a NEAR account that exists (1Click checks it): the odds contract's own, never refunded to on a dry run
const NEAR_ACCOUNT = "odds.kibble.near";
const EVM_CHAINS = new Set(["eth", "base", "arb", "op", "pol", "bsc", "avax", "gnosis", "bera", "plasma", "hood", "hypercore"]);

/** A format-valid refund address for a dry quote from `assetId`, or null when the chain isn't known here
    (the page then asks for any address on that chain). */
export function dryRefundFor(assetId: string): string | null {
  const a = assetId.toLowerCase();
  const byChain = (chain: string) => (EVM_CHAINS.has(chain) ? EVM : chain === "sol" ? SOLANA : chain === "btc" ? BITCOIN : chain === "zec" ? ZCASH : chain === "near" ? NEAR_ACCOUNT : null);
  // 1cs_v1:<chain>:<kind>:<token>
  if (a.startsWith("1cs_v1:")) return byChain(a.split(":")[1] ?? "");
  if (a.startsWith("nep245:")) return /^nep245:v2_1\.omni\.hot\.tg:(10|56|137|8453|43114|42161)_/.test(a) ? EVM : null;
  // a token bridged in by omft/omdep refunds on its own chain, named before the first "-" or "."
  const bridged = /^nep141:([a-z0-9]+)[-.][^:]*\.(omft|omdep)\.near$/.exec(a) ?? /^nep141:([a-z0-9]+)\.(omft|omdep)\.near$/.exec(a);
  if (bridged) return byChain(bridged[1]);
  // a token that lives on NEAR (or came over the Rainbow bridge) refunds to a NEAR account
  if (a.startsWith("nep141:")) return NEAR_ACCOUNT;
  return null;
}
