// Move BRAIN_PETS_KEY to the five-method key (BRAIN_PETS_KEY_V6) locally and on Netlify, without printing either.
// Prints only the old key's public half so it can be deleted from brain.kibble.near.
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createPublicKey, createPrivateKey } from "node:crypto";
const ENV = new URL("../../../.env", import.meta.url);
const env = readFileSync(ENV, "utf8");
const get = (k) => env.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim();
const next = get(process.argv[2] ?? "BRAIN_PETS_KEY_V6");
const old = get("BRAIN_PETS_KEY");
if (!next) throw new Error("the new key is not in .env");
if (old === next) { console.log("already swapped"); process.exit(0); }
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58d = (s) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = "0" + h; let b = Buffer.from(h, "hex"); let z = 0; for (const c of s) { if (c === "1") z++; else break; } return Buffer.concat([Buffer.alloc(z), b]); };
const b58e = (buf) => { let n = BigInt("0x" + Buffer.from(buf).toString("hex")); let s = ""; while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = "1" + s; else break; } return s; };
const oldPub = old ? "ed25519:" + b58e(b58d(old.replace("ed25519:", "")).subarray(32)) : "(none)";
writeFileSync(ENV, env.replace(/^BRAIN_PETS_KEY=.*$/m, `BRAIN_PETS_KEY=${next}`));
execSync(`netlify env:set BRAIN_PETS_KEY "${next}" --context production`, { stdio: ["ignore", "ignore", "inherit"] });
console.log("swapped locally and on Netlify. Old public key to delete:", oldPub);
console.log(`near account delete-keys brain.kibble.near public-keys ${oldPub} network-config mainnet sign-with-keychain send`);
