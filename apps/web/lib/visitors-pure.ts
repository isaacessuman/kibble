/* The visitors' pure rules (no server imports, so they can be tested): the collection allowlist and
   how an NFT's picture address is resolved. See lib/visitors.ts. */

/** Collections a visitor may come from. The list is a start; `TOWN_VISITOR_COLLECTIONS` (comma-separated
    contract ids or `*.suffix` patterns) adds to it without a deploy. Kibble's own pets are residents, not visitors. */
const BUILT_IN = ["asac.near", "secretskelliessociety.near", "mrbrownproject.near", "nft.genadrop.near", "*.mintbase1.near", "*.paras.near", "*.tenk.near", "*.near-punks.near", "nearcon.near", "*.sharddog.near"];
export function allowedCollections(): string[] {
  const extra = (process.env.TOWN_VISITOR_COLLECTIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return [...BUILT_IN, ...extra];
}
export const PETS_CONTRACT = process.env.PETS_CONTRACT ?? "pets.kibble.near";
export function collectionAllowed(contract: string): boolean {
  if (contract === PETS_CONTRACT) return false;
  return allowedCollections().some((p) => (p.startsWith("*.") ? contract.endsWith(p.slice(1)) && contract.length > p.length - 1 : contract === p));
}
/** The picture's URL: absolute, or under the collection's base_uri, or an ipfs:// path through a public gateway. */
export function mediaUrl(media: string | null | undefined, baseUri: string | null | undefined): string | null {
  if (!media) return null;
  if (/^https?:\/\//.test(media)) return media;
  if (media.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${media.slice(7)}`;
  if (baseUri) return `${baseUri.replace(/\/$/, "")}/${media.replace(/^\//, "")}`;
  if (/^[a-zA-Z0-9]{46,}$/.test(media)) return `https://ipfs.io/ipfs/${media}`;
  return null;
}
