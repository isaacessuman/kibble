// Copies the whole store (the docs table and the ar and films buckets) to a folder, or from a folder into a
// Supabase project. Made 6 Nov 2026 as a fallback in case the paid project is paused.
//   Back up:  node --env-file=../../.env scripts/store-backup.mjs backup <dir>
//   Restore:  TARGET_SUPABASE_URL=… TARGET_SUPABASE_SERVICE_KEY=… node scripts/store-backup.mjs restore <dir>
// A restore needs the docs table first (scripts/store-schema.sql in the target's SQL editor). It upserts, so it is
// safe to re-run, and it keeps each row's updated_at.
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const [mode, dir] = process.argv.slice(2);
if (!["backup", "restore"].includes(mode) || !dir) { console.error("usage: store-backup.mjs backup|restore <dir>"); process.exit(1); }
const BUCKETS = ["ar", "films"];
const env = (a, b) => (process.env[a] ?? process.env[b] ?? "").replace(/\/$/, "");
const url = mode === "backup" ? env("SUPABASE_URL") : env("TARGET_SUPABASE_URL");
const key = mode === "backup" ? env("SUPABASE_SERVICE_KEY") : env("TARGET_SUPABASE_SERVICE_KEY");
if (!url || !key) { console.error(mode === "backup" ? "SUPABASE_URL and SUPABASE_SERVICE_KEY must be set" : "TARGET_SUPABASE_URL and TARGET_SUPABASE_SERVICE_KEY must be set"); process.exit(1); }
if (mode === "restore" && url === env("SUPABASE_URL")) { console.error("The target is the source project: refusing"); process.exit(1); }
const h = (extra = {}) => ({ apikey: key, Authorization: `Bearer ${key}`, ...extra });
async function ok(r, what) { if (!r.ok) throw new Error(`${what}: ${r.status} ${(await r.text()).slice(0, 300)}`); return r; }

async function listAll(bucket, prefix = "") {
  const out = [];
  // a folder lists 1,000 entries a page: read every page, or a big folder is backed up short
  for (let offset = 0; ; offset += 1000) {
    const r = await ok(await fetch(`${url}/storage/v1/object/list/${bucket}`, { method: "POST", headers: h({ "Content-Type": "application/json" }), body: JSON.stringify({ prefix, limit: 1000, offset }) }), `list ${bucket}/${prefix}`);
    const page = await r.json();
    for (const o of page) {
      if (o.id == null) out.push(...(await listAll(bucket, `${prefix}${o.name}/`)));
      else out.push({ path: `${prefix}${o.name}`, type: o.metadata?.mimetype ?? "application/octet-stream" });
    }
    if (page.length < 1000) return out;
  }
}
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

if (mode === "backup") {
  mkdirSync(dir, { recursive: true });
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const r = await ok(await fetch(`${url}/rest/v1/docs?select=key,kind,data,updated_at&order=key&offset=${off}&limit=1000`, { headers: h() }), "read docs");
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  writeFileSync(join(dir, "docs.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  console.log(`docs: ${rows.length}`);
  const types = {};
  for (const b of BUCKETS) {
    const files = await listAll(b);
    for (const f of files) {
      const r = await ok(await fetch(`${url}/storage/v1/object/${b}/${f.path}`, { headers: h() }), `get ${b}/${f.path}`);
      const out = join(dir, "storage", b, f.path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, Buffer.from(await r.arrayBuffer()));
      types[`${b}/${f.path}`] = f.type;
    }
    console.log(`${b}: ${files.length} files`);
  }
  writeFileSync(join(dir, "storage-types.json"), JSON.stringify(types, null, 1));
  writeFileSync(join(dir, "made.txt"), `${new Date().toISOString()} from ${url}\n`);
} else {
  const rows = readFileSync(join(dir, "docs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  for (let i = 0; i < rows.length; i += 200) {
    await ok(await fetch(`${url}/rest/v1/docs?on_conflict=key`, { method: "POST", headers: h({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }), body: JSON.stringify(rows.slice(i, i + 200)) }), "write docs");
  }
  console.log(`docs: ${rows.length}`);
  const types = JSON.parse(readFileSync(join(dir, "storage-types.json"), "utf8"));
  for (const b of BUCKETS) {
    await fetch(`${url}/storage/v1/bucket`, { method: "POST", headers: h({ "Content-Type": "application/json" }), body: JSON.stringify({ id: b, name: b, public: true }) }); // already there is fine
    const root = join(dir, "storage", b);
    const files = existsSync(root) ? walk(root) : [];
    for (const f of files) {
      const path = relative(root, f).split("\\").join("/");
      await ok(await fetch(`${url}/storage/v1/object/${b}/${path}`, { method: "POST", headers: h({ "Content-Type": types[`${b}/${path}`] ?? "application/octet-stream", "x-upsert": "true" }), body: readFileSync(f) }), `put ${b}/${path}`);
    }
    console.log(`${b}: ${files.length} files`);
  }
}
