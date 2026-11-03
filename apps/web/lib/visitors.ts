import { getDoc, putDoc } from "./db";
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
const MAX_VISITORS = 40;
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
const clean = (s: unknown, max: number) => String(s ?? "").replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, max);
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

export async function visitorsNow(now = Date.now()): Promise<Visitor[]> {
  const d = await getDoc<{ items: Visitor[] }>(DOC).catch(() => null);
  return (d?.items ?? []).filter((v) => now - v.at < VISITOR_HOURS * 3_600_000 && (v.reports?.length ?? 0) < 2);
}

/** A visitor arrives (one per account; a second NFT replaces the first). The greeting is one free line a day. */
export async function arrive(account: string, contract: string, tokenId: string): Promise<Visitor> {
  const nft = await ownedNft(account, contract, tokenId);
  const now = Date.now();
  const items = (await visitorsNow(now)).filter((v) => v.account !== account);
  if (items.length >= MAX_VISITORS) throw new Error("The boardwalk is full today; try again tomorrow");
  const line = await greet(nft).catch(() => null);
  const v: Visitor = { ...nft, account, at: now, line };
  await putDoc(DOC, "misc", { items: [...items, v] });
  return v;
}
export async function leave(account: string): Promise<void> {
  const items = (await visitorsNow()).filter((v) => v.account !== account);
  await putDoc(DOC, "misc", { items });
}
/** A report hides a visitor once two different reporters agree (the reporter stops seeing it at once). */
export async function report(account: string, reporter: string): Promise<number> {
  const d = await getDoc<{ items: Visitor[] }>(DOC).catch(() => null);
  const items = (d?.items ?? []).map((v) => (v.account === account ? { ...v, reports: Array.from(new Set([...(v.reports ?? []), reporter])) } : v));
  await putDoc(DOC, "misc", { items });
  return items.find((v) => v.account === account)?.reports?.length ?? 0;
}

/** One line in the visitor's own voice, from its metadata only: no names, no links, no promises. */
async function greet(nft: Nft): Promise<string | null> {
  const { greetVisitor } = await import("./brain");
  const text = clean(await greetVisitor(nft), 120).replace(/^["“]|["”]$/g, "");
  return text.length > 3 ? text.slice(0, 90) : null;
}
