import "server-only";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

function headers(extra: Record<string, string> = {}) {
  return { apikey: KEY!, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...extra };
}

export async function getDoc<T>(key: string): Promise<T | null> {
  if (usingSupabase) {
    const r = await fetch(`${URL_}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(key)}&select=data`, { headers: headers(), cache: "no-store" });
    if (!r.ok) fail("read", r.status, await r.text());
    const rows = (await r.json()) as Array<{ data: T }>;
    return rows[0]?.data ?? null;
  }
  const f = join(DIR, `${key}.json`);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
}

export async function putDoc(key: string, kind: DocKind, data: unknown): Promise<void> {
  if (usingSupabase) {
    const r = await fetch(`${URL_}/rest/v1/${TABLE}?on_conflict=key`, {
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

/** Newest documents of a kind, most recent first. */
export async function listDocs<T>(kind: DocKind, limit = 10): Promise<Array<{ key: string; data: T }>> {
  if (usingSupabase) {
    const r = await fetch(`${URL_}/rest/v1/${TABLE}?kind=eq.${kind}&select=key,data&order=updated_at.desc&limit=${limit}`, { headers: headers(), cache: "no-store" });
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
