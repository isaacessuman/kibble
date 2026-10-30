import "server-only";
import { after } from "next/server";
import { getDoc, putDoc } from "./db";

/* Pages that read the chain on the server waited on it for every visitor (2–9 s: the price, the
   leaderboard, then each pet's owner, one after another), so a click looked dead. `swr` serves the last
   saved read at once and refreshes it after the response: from this server's memory first, then from
   the shared store (any server instance), and only reads live when nothing was ever saved.
   Only plain JSON is kept: a value that isn't (a BigInt, a Map) is still served, just not shared. */

const mem = new Map<string, { at: number; v: unknown }>();
const refreshing = new Set<string>();
const docKey = (key: string) => `misc-swr-${key}`.slice(0, 200);

async function refresh<T>(key: string, load: () => Promise<T>): Promise<{ at: number; v: T }> {
  const v = await load();
  const at = Date.now();
  mem.set(key, { at, v });
  if (mem.size > 300) mem.delete(mem.keys().next().value as string);
  let plain: unknown;
  try {
    plain = JSON.parse(JSON.stringify(v));
  } catch {
    plain = undefined;
  }
  if (plain !== undefined) await putDoc(docKey(key), "misc", { at, v: plain }).catch(() => undefined);
  return { at, v };
}

function later<T>(key: string, load: () => Promise<T>) {
  if (refreshing.has(key)) return;
  refreshing.add(key);
  const run = () => refresh(key, load).catch(() => undefined).finally(() => refreshing.delete(key));
  try {
    after(run);
  } catch {
    void run(); // outside a request (a script, a test): refresh now, in the background
  }
}

/** The value for `key`: fresh if younger than `freshMs`, otherwise the last one saved (refreshed after
    the response). `maxStaleMs` bounds how old a saved value may be before a visitor waits for a live read. */
export async function swr<T>(key: string, freshMs: number, load: () => Promise<T>, maxStaleMs = 6 * 60 * 60 * 1000): Promise<T> {
  const m = mem.get(key);
  if (m && Date.now() - m.at < freshMs) return m.v as T;
  if (m && Date.now() - m.at < maxStaleMs) {
    later(key, load);
    return m.v as T;
  }
  const saved = await getDoc<{ at: number; v: T }>(docKey(key)).catch(() => null);
  if (saved && Date.now() - saved.at < maxStaleMs) {
    mem.set(key, { at: saved.at, v: saved.v });
    if (Date.now() - saved.at >= freshMs) later(key, load);
    return saved.v;
  }
  return (await refresh(key, load)).v;
}
