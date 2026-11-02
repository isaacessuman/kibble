/* Where the app's own signers send transactions (2 Nov). near-kit's default for mainnet is FastNEAR's free
   endpoint, which answers a busy hour with 429s and "Server error", and the hourly riddle settle (one heavy
   call after a burst of views) was failing on it every hour. Writes go to NEAR_RPC_URL when one is set (a keyed
   FastNEAR URL), else to FastNEAR's main endpoint, with more patience on a throttle than the default. */
export const WRITE_RPC = process.env.NEAR_RPC_URL || "https://rpc.mainnet.fastnear.com";
export const signerNetwork = () => ((process.env.NEAR_NETWORK ?? "mainnet") === "mainnet" ? { networkId: "mainnet" as const, rpcUrl: WRITE_RPC } : ("testnet" as const));
export const signerRetry = () => ({ maxRetries: 4, initialDelayMs: 600, maxDelayMs: 6_000 });
