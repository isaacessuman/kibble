// Moves Crumb (pet #9) from relayer.kibble.near to crumb.kibble.near (Isaac, 27 Oct). Run from apps/web:
//   node scripts/move-crumb.mjs
// It reads the relayer's key from .env (never printed), checks Crumb's owner and hold first, then
// signs one nft_transfer (1 yoctoNEAR) and prints the transaction.
import { readFileSync } from "node:fs";
import { Near, InMemoryKeyStore } from "near-kit";
const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const key = env.match(/^RELAYER_PRIVATE_KEY=(.*)$/m)?.[1]?.trim();
if (!key) { console.log("No RELAYER_PRIVATE_KEY in .env"); process.exit(1); }
const FROM = "relayer.kibble.near", TO = "crumb.kibble.near", PETS = "pets.kibble.near", ID = "9";
const rpcUrl = env.match(/^NEAR_RPC_URL=(.*)$/m)?.[1]?.trim() || "https://free.rpc.fastnear.com";
const near = new Near({ network: { networkId: "mainnet", rpcUrl }, retryConfig: { maxRetries: 4, initialDelayMs: 1500 }, keyStore: new InMemoryKeyStore({ [FROM]: key }), defaultSignerId: FROM });
const tok = await near.view(PETS, "nft_token", { token_id: ID });
if (tok?.owner_id !== FROM) { console.log(`Crumb's owner is ${tok?.owner_id}, not ${FROM}: nothing to do.`); process.exit(0); }
const hold = await near.view(PETS, "market_hold_of", { pet_id: ID });
if (hold && Number(hold) / 1e6 > Date.now()) { console.log(`Crumb is still held until ${new Date(Number(hold) / 1e6).toISOString()}: run the release_hold command first.`); process.exit(1); }
const out = await near.call(PETS, "nft_transfer", { receiver_id: TO, token_id: ID, memo: "Crumb gets its own account" }, { attachedDeposit: "1 yocto", gas: "60 Tgas" });
console.log("Moved. Transaction:", out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "(see NearBlocks)");
await new Promise((r) => setTimeout(r, 4000)); // the move is final a few seconds after it lands
const after = await near.view(PETS, "nft_token", { token_id: ID });
console.log("Crumb's owner now:", after?.owner_id);
