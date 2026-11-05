/* The browser's own NEAR reads (and guest transactions), straight to public RPC so no Kibble server sits in
   between. FastNEAR rate-limits a busy page (5 Nov scan: two 429s in one sweep), so a refused or failed call
   is tried on the next public endpoint the page's CSP allows (proxy.ts RPC list). A signed transaction sent
   twice is the same transaction, so a retry can't double-spend. */
export const BROWSER_RPCS = ["https://rpc.mainnet.fastnear.com", "https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org"];

export async function rpcPost(init: RequestInit): Promise<Response> {
  let last: unknown = null;
  for (const url of BROWSER_RPCS) {
    try {
      const r = await fetch(url, init);
      if (r.status !== 429 && r.status < 500) return r;
      last = new Error(`${url}: ${r.status}`);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("NEAR RPC unreachable");
}
