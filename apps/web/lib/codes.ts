import "server-only";
import { randomInt } from "node:crypto";
import { deleteDoc, getDoc, insertDoc, listPrefix, putDoc } from "./db";

/* Adoption codes (Isaac, 26 Oct): each single-use code adopts one sponsored pet with no wallet, for
   anyone holding it (judges included). One record per code (`adoptcode-<code>`), so the admin can
   list, issue and revoke them; the first codes came from ADOPT_CODES and are copied in on first use.
   A code is spent by one atomic insert (`misc-adoptcode-used-<code>`) before anything is created, so
   two adoptions at once can't share it; a failed adoption gives it back. */

export type AdoptCode = { code: string; created: number; note?: string; batch?: string; used?: { at: number; pet?: string; account?: string }; revoked?: number };

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const normCode = (c: string) => c.trim().toUpperCase();
const validShape = (c: string) => /^[A-Z0-9][A-Z0-9-]{4,38}[A-Z0-9]$/.test(c);
const key = (c: string) => `adoptcode-${normCode(c).toLowerCase()}`;
const usedKey = (c: string) => `misc-adoptcode-used-${normCode(c).toLowerCase()}`;

let seeded = false;
/** Copy the codes in ADOPT_CODES into the store once (a code already there is left as it is). */
async function seedFromEnv() {
  if (seeded) return;
  const env = (process.env.ADOPT_CODES ?? "").split(",").map(normCode).filter(validShape);
  let ok = true;
  for (const code of env) {
    // an insert that loses to an existing record is fine; a store error leaves seeding for next time
    const done = await insertDoc(key(code), "misc", { code, created: Date.now(), batch: "first 15" } satisfies AdoptCode).then(() => true, () => false);
    if (!done) ok = false;
  }
  seeded = ok;
}

export async function listCodes(): Promise<AdoptCode[]> {
  await seedFromEnv();
  const rows = await listPrefix<AdoptCode>("adoptcode-", 1000);
  return rows.map((r) => r.data).sort((a, b) => b.created - a.created || a.code.localeCompare(b.code));
}

const newCode = () => `KIBBLE-${Array.from({ length: 2 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")).join("-")}`;

/** Issue `count` new codes (1 to 200) with an optional note, as one batch. */
export async function issueCodes(count: number, note?: string): Promise<AdoptCode[]> {
  const n = Math.max(1, Math.min(200, Math.floor(count)));
  const batch = `${new Date().toISOString().slice(0, 16).replace("T", " ")} · ${n}`;
  const made: AdoptCode[] = [];
  // a store that keeps failing stops the batch instead of looping until the function is killed
  for (let tries = 0; made.length < n && tries < n * 3; tries++) {
    const c: AdoptCode = { code: newCode(), created: Date.now(), batch, ...(note ? { note: note.slice(0, 80) } : {}) };
    if (await insertDoc(key(c.code), "misc", c).catch(() => false)) made.push(c);
  }
  if (made.length < n && !made.length) throw new Error("The store didn't take any new codes; try again");
  return made;
}

/** Revoke an unused code (a used one stays as the record of its pet). */
export async function revokeCode(code: string): Promise<AdoptCode> {
  const c = await getDoc<AdoptCode>(key(code));
  if (!c) throw new Error("No such code");
  if (c.used) throw new Error("That code was already used");
  const next = { ...c, revoked: Date.now() };
  await putDoc(key(code), "misc", next);
  return next;
}

/** Spend a code for an adoption: refuses an unknown, revoked or used code. Returns a give-back for a
    failed adoption and a mark for a successful one. */
export async function claimCode(raw: string): Promise<{ release: () => Promise<void>; done: (pet: string, account: string) => Promise<void> }> {
  await seedFromEnv();
  const code = normCode(raw);
  const c = validShape(code) ? await getDoc<AdoptCode>(key(code)).catch(() => null) : null;
  if (!c || c.revoked) throw new Error("That adoption code isn't valid. Adopt with your own wallet, or with Telegram Stars in the Kibble Mini App.");
  if (c.used || !(await insertDoc(usedKey(code), "misc", { at: Date.now() }).catch(() => false))) throw new Error("That adoption code has already been used.");
  return {
    release: async () => { await deleteDoc(usedKey(code)).catch(() => undefined); },
    done: async (pet, account) => { await putDoc(key(code), "misc", { ...c, used: { at: Date.now(), pet, account } } satisfies AdoptCode).catch(() => undefined); },
  };
}

/** Give back a code an adoption claimed but never used (the claim stood while the chain couldn't say whether
    the account was made): only while no pet was recorded against it (5 Nov scan). */
export async function releaseUnusedClaim(raw: string): Promise<void> {
  const code = normCode(raw);
  const c = validShape(code) ? await getDoc<AdoptCode>(key(code)).catch(() => null) : null;
  if (c && !c.used) await deleteDoc(usedKey(code)).catch(() => undefined);
}
