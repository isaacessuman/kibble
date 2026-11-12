import "server-only";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

/* The diary: every off-chain text the pets produce (chat memory, duel transcripts, job briefs
   and outputs). Each document is one JSON row keyed by name; its hash is what the contracts
   hold. Supabase (Postgres over REST) when SUPABASE_URL is set, else JSON files in .kibble-data
   for local development. Same interface either way. */

export type DocKind = "pet" | "duel" | "job" | "brief" | "talk" | "misc";

const URL_ = process.env.SUPABASE_URL?.replace(/\/$/, "");
const KEY = process.env.SUPABASE_SERVICE_KEY;
const TABLE = "docs";
const DIR = process.env.KIBBLE_DATA_DIR ?? join(process.cwd(), ".kibble-data");

export const usingSupabase = Boolean(URL_ && KEY);
if (!usingSupabase && process.env.NODE_ENV === "production" && !process.env.KIBBLE_DATA_DIR) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in production: the file store does not survive a serverless deploy");
}
/** Supabase error bodies go to the logs; callers get a short message. */
function fail(what: string, status: number, body: string): never {
  console.error(`Supabase ${what} failed: ${status} ${body.slice(0, 300)}`);
  throw new Error(`The store is unavailable (${what} ${status}). Try again in a moment.`);
}

/** Every store call gets a deadline (12 Nov): a store that hangs, rather than refusing, used to hold the request
    until the host cut it off. A call that brings its own signal keeps it. */
const dbFetch = (url: string, init: RequestInit = {}) => fetch(url, { signal: AbortSignal.timeout(10_000), ...init });

function headers(extra: Record<string, string> = {}) {
  return { apikey: KEY!, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...extra };
}

/** A read that a busy store or a dropped connection gets one more try at (reads only: they change nothing). */
async function readWithRetry(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await dbFetch(url, { headers: headers(), cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if ((r.status === 429 || r.status >= 500) && attempt < 2) { await new Promise((ok) => setTimeout(ok, 250 * (attempt + 1))); continue; }
      return r;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((ok) => setTimeout(ok, 250 * (attempt + 1)));
    }
  }
}

export async function getDoc<T>(key: string): Promise<T | null> {
  if (usingSupabase) {
    const r = await readWithRetry(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&select=data`);
    if (!r.ok) fail("read", r.status, await r.text());
    const rows = (await r.json()) as Array<{ data: T }>;
    return rows[0]?.data ?? null;
  }
  const f = join(DIR, `${key}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
}

export async function putDoc(key: string, kind: DocKind, data: unknown): Promise<void> {
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?on_conflict=key`, {
      method: "POST",
      headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({ key, kind, data, updated_at: new Date().toISOString() }),
    });
    if (!r.ok) fail("write", r.status, await r.text());
    return;
  }
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, `${key}.json`), JSON.stringify(data, null, 2));
}

/** Create a document only if none exists: true when this call created it. An atomic claim
    (one feed transaction, one birth story) that no burst of parallel requests can take twice. */
export async function insertDoc(key: string, kind: DocKind, data: unknown): Promise<boolean> {
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}`, {
      method: "POST",
      headers: headers({ Prefer: "return=minimal" }),
      body: JSON.stringify({ key, kind, data, updated_at: new Date().toISOString() }),
    });
    if (r.status === 409) return false;
    if (!r.ok) fail("insert", r.status, await r.text());
    return true;
  }
  mkdirSync(DIR, { recursive: true });
  try {
    writeFileSync(join(DIR, `${key}.json`), JSON.stringify(data, null, 2), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Add `by` to a numeric field atomically (compare-and-set, retried) and return the new value,
    or null when the result would pass `max` or drop under `min`. Counters and quotas use this so
    parallel requests cannot all read the old number and all pass. */
export async function bumpDoc(key: string, kind: DocKind, field: string, by: number, bounds: { min?: number; max?: number } = {}): Promise<number | null> {
  const within = (n: number) => (bounds.max === undefined || n <= bounds.max) && (bounds.min === undefined || n >= bounds.min);
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await getDoc<Record<string, number>>(key);
    if (cur === null) {
      const next = by;
      if (!within(next)) return null;
      if (await insertDoc(key, kind, { [field]: next })) return next;
      continue;
    }
    const old = Number(cur[field] ?? 0);
    const next = old + by;
    if (!within(next)) return null;
    if (usingSupabase) {
      // a field the doc doesn't have yet is NULL, never 0 (5 Nov scan: such a bump looped and threw "busy");
      // a field named by digits alone would read as an array index, so callers use a letter first
      if (/^\d/.test(field)) throw new Error(`bumpDoc: field "${field}" must not start with a digit`);
      const match = field in cur ? `data->>${field}=eq.${old}` : `data->${field}=is.null`;
      const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&${match}`, {
        method: "PATCH",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify({ data: { ...cur, [field]: next }, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) fail("bump", r.status, await r.text());
      const rows = (await r.json()) as unknown[];
      if (rows.length === 1) return next;
      continue; // someone else moved it first; read again
    }
    writeFileSync(join(DIR, `${key}.json`), JSON.stringify({ ...cur, [field]: next }, null, 2));
    return next;
  }
  throw new Error("The store is busy. Try again in a moment.");
}

/** A short exclusive lease on a key: this caller's holder id while it holds it until `ms` from now, else
    false. A lease that ran out (a crashed holder) can be taken over; the takeover is a compare-and-set
    on its end time. Pass the id back to releaseLease, so only the holder can give it back. */
export async function takeLease(key: string, ms: number): Promise<string | false> {
  const owner = randomUUID();
  for (let attempt = 0; attempt < 4; attempt++) {
    const now = Date.now();
    const cur = await getDoc<{ until?: number }>(key);
    if (cur === null) {
      if (await insertDoc(key, "misc", { until: now + ms, owner })) return owner;
      continue;
    }
    const old = Number(cur.until ?? 0);
    if (old > now) return false;
    if (usingSupabase) {
      const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&data->>until=eq.${old}`, {
        method: "PATCH",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify({ data: { until: now + ms, owner }, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) fail("lease", r.status, await r.text());
      if (((await r.json()) as unknown[]).length === 1) return owner;
      continue;
    }
    writeFileSync(join(DIR, `${key}.json`), JSON.stringify({ until: now + ms, owner }, null, 2));
    return owner;
  }
  return false;
}

/** Give a lease back early, only if `owner` still holds it: a holder that ran past its time must not
    free a lease someone else has taken over since. */
export async function releaseLease(key: string, owner: string | false): Promise<void> {
  if (!owner) return;
  try {
    if (usingSupabase) {
      const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&data->>owner=eq.${encodeURIComponent(owner)}`, {
        method: "PATCH",
        headers: headers({ Prefer: "return=minimal" }),
        body: JSON.stringify({ data: { until: 0 }, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) fail("release", r.status, await r.text());
      return;
    }
    const cur = await getDoc<{ owner?: string }>(key);
    if (cur?.owner === owner) writeFileSync(join(DIR, `${key}.json`), JSON.stringify({ until: 0 }, null, 2));
  } catch {
    /* it runs out by itself */
  }
}

/** Keep a lease you hold a while longer (a long job renewing between steps); false if it is no longer yours. */
export async function renewLease(key: string, owner: string, ms: number): Promise<boolean> {
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&data->>owner=eq.${encodeURIComponent(owner)}`, {
      method: "PATCH",
      headers: headers({ Prefer: "return=representation" }),
      body: JSON.stringify({ data: { until: Date.now() + ms, owner }, updated_at: new Date().toISOString() }),
    });
    if (!r.ok) fail("renew", r.status, await r.text());
    return ((await r.json()) as unknown[]).length === 1;
  }
  const cur = await getDoc<{ owner?: string }>(key);
  if (cur?.owner !== owner) return false;
  writeFileSync(join(DIR, `${key}.json`), JSON.stringify({ until: Date.now() + ms, owner }, null, 2));
  return true;
}

/** Remove a document; a missing one is fine. */
export async function deleteDoc(key: string): Promise<void> {
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}`, { method: "DELETE", headers: headers({ Prefer: "return=minimal" }) });
    if (!r.ok) fail("delete", r.status, await r.text());
    return;
  }
  const f = join(DIR, `${key}.json`);
  if (existsSync(f)) unlinkSync(f);
}

/** Delete documents whose key starts with `prefix` and that were last written before `beforeMs`: the store's
    clean-up for short-lived rows (rate-limit buckets, spent sign-in nonces), which otherwise only ever grow
    (7 Nov scan). Returns how many went (the local store: files by modification time). */
export async function deleteOlder(prefix: string, beforeMs: number): Promise<number> {
  if (!/^[a-z0-9-]+$/.test(prefix)) throw new Error("Bad prefix");
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=like.${prefix}*&updated_at=lt.${new Date(beforeMs).toISOString()}`, { method: "DELETE", headers: headers({ Prefer: "return=representation" }) });
    if (!r.ok) fail("delete", r.status, await r.text());
    return ((await r.json()) as unknown[]).length;
  }
  if (!existsSync(DIR)) return 0;
  let n = 0;
  for (const f of readdirSync(DIR)) {
    if (f.startsWith(prefix) && f.endsWith(".json") && statSync(join(DIR, f)).mtimeMs < beforeMs) { unlinkSync(join(DIR, f)); n++; }
  }
  return n;
}

/** Documents whose key starts with `prefix` (letters, digits and dashes), most recent first. */
export async function listPrefix<T>(prefix: string, limit = 10): Promise<Array<{ key: string; data: T }>> {
  if (!/^[a-z0-9-]+$/.test(prefix)) throw new Error("Bad prefix");
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=like.${prefix}*&select=key,data&order=updated_at.desc&limit=${limit}`, { headers: headers(), cache: "no-store" });
    if (!r.ok) fail("list", r.status, await r.text());
    return (await r.json()) as Array<{ key: string; data: T }>;
  }
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
    .map((f) => ({ key: f.slice(0, -5), at: statSync(join(DIR, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(({ key }) => ({ key, data: JSON.parse(readFileSync(join(DIR, `${key}.json`), "utf8")) as T }));
}

/** Newest documents of a kind, most recent first. */
export async function listDocs<T>(kind: DocKind, limit = 10): Promise<Array<{ key: string; data: T }>> {
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?kind=eq.${kind}&select=key,data&order=updated_at.desc&limit=${limit}`, { headers: headers(), cache: "no-store" });
    if (!r.ok) fail("list", r.status, await r.text());
    return (await r.json()) as Array<{ key: string; data: T }>;
  }
  if (!existsSync(DIR)) return [];
  const prefix = kind === "brief" ? "job-brief-" : `${kind}-`;
  return readdirSync(DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json") && (kind !== "job" || !f.startsWith("job-brief-")))
    .map((f) => ({ key: f.slice(0, -5), at: statSync(join(DIR, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(({ key }) => ({ key, data: JSON.parse(readFileSync(join(DIR, `${key}.json`), "utf8")) as T }));
}

/** Keys only (no data) of documents whose key starts with `prefix`, most recent first: cheap to list many. */
export async function listKeys(prefix: string, limit = 100): Promise<string[]> {
  if (!/^[a-z0-9-]+$/.test(prefix)) throw new Error("Bad prefix");
  if (usingSupabase) {
    const r = await dbFetch(`${URL_}/rest/v1/${TABLE}?key=like.${prefix}*&select=key&order=updated_at.desc&limit=${limit}`, { headers: headers(), cache: "no-store" });
    if (!r.ok) fail("list", r.status, await r.text());
    return ((await r.json()) as Array<{ key: string }>).map((x) => x.key);
  }
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
    .map((f) => ({ key: f.slice(0, -5), at: statSync(join(DIR, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((x) => x.key);
}
