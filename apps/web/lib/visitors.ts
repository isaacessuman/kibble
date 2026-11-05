import { getDoc, putDoc, releaseLease, takeLease } from "./db";
import { near } from "./near";

/* Visitors (Isaac, 3 Nov): any NEAR NFT from a listed collection can come into the town. Its owner's
   wallet proves it (the wallet-wide sign-in), the chain proves the ownership (nft_token), and the visitor
   stands on the boardwalk for a day with its portrait in a clay stand, its title and its collection. It
   can do what its owner's wallet can do anywhere on the site: feed a pet, sponsor meals, bet. Nothing
   here touches a contract. The collections are an allowlist on purpose: airdrop spam on NEAR is NFTs
   whose title is a scam link, and the town is a public page. */

export type Nft = { contract: string; tokenId: string; title: string; description: string; media: string | null; collection: string };
export type Visitor = Nft & { account: string; at: number; line: string | null; reports?: string[] };

const DAY = 86_400_000;
export const VISITOR_HOURS = 24;
const MAX_VISITORS = 12;
const DOC = "town-visitors";

import { collectionAllowed, allowedCollections, mediaUrl } from "./visitors-pure";
export { collectionAllowed, allowedCollections, mediaUrl };

type TokenView = { token_id: string; owner_id: string; metadata?: { title?: string | null; description?: string | null; media?: string | null } | null };
type ContractMeta = { name?: string; base_uri?: string | null };
const metaCache = new Map<string, ContractMeta>();
async function contractMeta(contract: string): Promise<ContractMeta> {
  const c = metaCache.get(contract); if (c) return c;
  const m = ((await near().view(contract, "nft_metadata", {}).catch(() => ({}))) ?? {}) as ContractMeta;
  metaCache.set(contract, m); return m;
}
/** Words from a stranger's metadata, fit for a public page: no links, no bare domains, no handles, no bidi tricks. */
export const clean = (s: unknown, max: number) => Array.from(String(s ?? "").replace(/https?:\/\/\S+/gi, "").replace(/\b[\w-]+(\.[\w-]+)*\.(near|com|io|me|org|xyz|net|app|gg|link|tg|co|ai)\b\S*/gi, "").replace(/@[\w.]+/g, "").replace(/[\p{Cf}\p{Co}]/gu, "").replace(/\s+/g, " ").trim()).slice(0, max).join("");
function toNft(contract: string, t: TokenView, meta: ContractMeta): Nft {
  return { contract, tokenId: String(t.token_id), title: clean(t.metadata?.title, 48) || `#${t.token_id}`, description: clean(t.metadata?.description, 240), media: mediaUrl(t.metadata?.media, meta.base_uri), collection: clean(meta.name, 40) || contract };
}

/** The NFTs an account holds in the allowed collections (FastNEAR lists the contracts; each contract lists the tokens). */
export async function nftsOf(account: string): Promise<Nft[]> {
  const r = (await fetch(`https://api.fastnear.com/v1/account/${encodeURIComponent(account)}/nft`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).then((x) => x.json()).catch(() => null)) as { tokens?: Array<{ contract_id: string }> } | null;
  const contracts = (r?.tokens ?? []).map((t) => t.contract_id).filter(collectionAllowed).slice(0, 12);
  const lists = await Promise.all(contracts.map(async (c) => {
    const [meta, tokens] = await Promise.all([contractMeta(c), (near().view(c, "nft_tokens_for_owner", { account_id: account, limit: 12 }).catch(() => [])) as Promise<TokenView[]>]);
    return (Array.isArray(tokens) ? tokens : []).map((t) => toNft(c, t, meta));
  }));
  return lists.flat().slice(0, 48);
}

/** One token, checked on chain: it exists, this account owns it, the collection is allowed. */
export async function ownedNft(account: string, contract: string, tokenId: string): Promise<Nft> {
  if (!collectionAllowed(contract)) throw new Error("That collection isn't on the visitors' list yet");
  const [meta, t] = await Promise.all([contractMeta(contract), (near().view(contract, "nft_token", { token_id: tokenId }).catch(() => null)) as Promise<TokenView | null>]);
  if (!t) throw new Error("No such token");
  if (t.owner_id !== account) throw new Error("That NFT isn't in this wallet");
  return toNft(contract, t, meta);
}

const REPORTS = "town-visitor-reports";
type Reports = Record<string, string[]>;
const reportsOf = async (): Promise<Reports> => ((await getDoc<{ by: Reports }>(REPORTS).catch(() => null))?.by ?? {});
export const HIDE_AT = 2;
export async function visitorsNow(now = Date.now()): Promise<Visitor[]> {
  const [d, reports] = await Promise.all([getDoc<{ items: Visitor[] }>(DOC).catch(() => null), reportsOf()]);
  return (d?.items ?? []).filter((v) => now - v.at < VISITOR_HOURS * 3_600_000 && (reports[v.account]?.length ?? 0) < HIDE_AT).map((v) => ({ ...v, reports: undefined }));
}
/** The doc is read, changed and written under a short lease, so two arrivals in the same second both land. */
async function withDoc<T>(fn: (items: Visitor[]) => Promise<{ items: Visitor[]; out: T }>): Promise<T> {
  // wait up to six seconds for the lease; without it the write would drop whoever landed a moment earlier
  const deadline = Date.now() + 6_000;
  let lease: string | false = false;
  for (;;) {
    lease = await takeLease(`${DOC}-lease`, 8_000).catch(() => false as const);
    if (lease || Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!lease) throw new Error("The pier is busy this second; try again");
  try {
    const d = await getDoc<{ items: Visitor[] }>(DOC).catch(() => null);
    const now = Date.now();
    const { items, out } = await fn((d?.items ?? []).filter((v) => now - v.at < VISITOR_HOURS * 3_600_000));
    await putDoc(DOC, "misc", { items });
    return out;
  } finally { await releaseLease(`${DOC}-lease`, lease); }
}

/** A visitor arrives (one per account; a second NFT replaces the first). The greeting is one free line a day. */
export async function arrive(account: string, contract: string, tokenId: string): Promise<Visitor> {
  const [nft, reports] = await Promise.all([ownedNft(account, contract, tokenId), reportsOf()]);
  if ((reports[account]?.length ?? 0) >= HIDE_AT) throw new Error("This wallet's visitor was reported; ask on X to have it looked at");
  const line = await greet(nft).catch(() => null);
  return withDoc(async (all) => {
    const items = all.filter((v) => v.account !== account);
    if (items.length >= MAX_VISITORS) throw new Error("The boardwalk is full today; try again tomorrow");
    const v: Visitor = { ...nft, account, at: Date.now(), line };
    return { items: [...items, v], out: v };
  });
}
export async function leave(account: string): Promise<void> {
  await withDoc(async (all) => ({ items: all.filter((v) => v.account !== account), out: undefined }));
}
/** A report by a wallet that owns a pet; two different reporters hide the visitor, and that stays even if it
    leaves and comes back. The reporter stops seeing it at once. */
export async function report(account: string, reporter: string): Promise<number> {
  const { getPetsOf } = await import("./near");
  if (!(await getPetsOf(reporter).catch(() => [])).length) throw new Error("Only a pet's owner can report a visitor");
  // only a visitor in town now: a report is about what is on the boardwalk, never a way to bar a wallet
  // before it ever comes (5 Nov scan)
  if (!(await visitorsNow()).some((v) => v.account === account)) throw new Error("That visitor isn't in town");
  const by = await reportsOf();
  by[account] = Array.from(new Set([...(by[account] ?? []), reporter]));
  await putDoc(REPORTS, "misc", { by });
  return by[account].length;
}
/** A listed token's picture address, for the picker's thumbnails (served through the proxy). */
export async function thumbUrl(contract: string, tokenId: string): Promise<string | null> {
  if (!collectionAllowed(contract)) return null;
  const [meta, t] = await Promise.all([contractMeta(contract), (near().view(contract, "nft_token", { token_id: tokenId }).catch(() => null)) as Promise<TokenView | null>]);
  return t ? mediaUrl(t.metadata?.media, meta.base_uri) : null;
}

/** One line in the visitor's own voice, from its metadata only: no names, no links, no promises. */
async function greet(nft: Nft): Promise<string | null> {
  const { greetVisitor } = await import("./brain");
  const text = clean(await greetVisitor(nft), 120).replace(/^["“]|["”]$/g, "");
  return text.length > 3 ? text.slice(0, 90) : null;
}
