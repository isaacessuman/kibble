// Copies the local .kibble-data diary into Supabase. Safe to re-run (upserts).
//   pnpm --filter web db:migrate
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env");
  process.exit(1);
}
const dir = process.env.KIBBLE_DATA_DIR ?? join(process.cwd(), ".kibble-data");
const rows = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => {
    const k = f.slice(0, -5);
    const kind = k.startsWith("job-brief-") ? "brief" : k.startsWith("pet-") ? "pet" : k.startsWith("duel-") ? "duel" : k.startsWith("job-") ? "job" : null;
    return kind ? { key: k, kind, data: JSON.parse(readFileSync(join(dir, f), "utf8")), updated_at: new Date().toISOString() } : null;
  })
  .filter(Boolean);
const r = await fetch(`${url}/rest/v1/docs?on_conflict=key`, {
  method: "POST",
  headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
  body: JSON.stringify(rows),
});
if (!r.ok) {
  console.error("Supabase refused:", r.status, await r.text());
  process.exit(1);
}
console.log(`Copied ${rows.length} documents to Supabase:`, rows.map((x) => x.key).join(", "));
