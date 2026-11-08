/* What an API route may say about an error (7 Nov scan): the app's own refusals are plain sentences meant for the
   person ("No such pet", "Too many requests for now…") and pass through; anything that looks internal (an RPC or
   store failure, a library's message, a stack, JSON, an address of a server) is logged and replaced by `fallback`. */

const INTERNAL = /https?:\/\/|fetch failed|ECONN|ETIMEDOUT|socket|TypeError|ReferenceError|SyntaxError|Cannot read|undefined|null\b|supabase|postgrest|\bstore (read|write|list|delete)|\bRPC\b|rpc error|status \d{3}|\b[45]\d\d\b|[{}[\]<>]|\bat \w+ \(|Smart contract panicked|ExecutionError|HostError|near-kit|gas|\b[A-Z][A-Z0-9]*_[A-Z0-9_]{2,}\b/i;

export function publicError(e: unknown, fallback: string): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (m && m.length <= 200 && !INTERNAL.test(m)) return m;
  if (m) console.error(`[api] ${fallback}:`, m.slice(0, 500));
  return fallback;
}
