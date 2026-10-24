/* Plain words for the pocket, safe on the client. pets v11 refuses a pocket_sign that was built
   before the pet changed hands, or for a pet on the market; the wallet hands those back wrapped in
   a long panic message, so they are matched here and said the way an owner would want them. */

/** A friendly reason for a pocket_sign refusal, or null when it is not one of the contract's. */
export function pocketRefusal(e: unknown): string | null {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? "");
  if (/changed hands since this request was built/i.test(m)) return "The pet changed hands while this spend was being prepared, so the contract refused it. Nothing was signed. Send it again to rebuild it for the current owner.";
  if (/Take the pet off the market/i.test(m)) return "The pet is listed on the market, and a listed pet's pocket is frozen so a buyer sees exactly what they are buying. Take it off the market to spend from it.";
  if (/nonce is too far ahead/i.test(m)) return "The pocket's count on Base and the contract's are too far apart to sign. Try again in a minute.";
  if (/signs Base transactions only/i.test(m)) return "The pocket only signs transactions on Base.";
  return null;
}

export type PocketCount = { epoch: number | null; nextNonce: number | null; inheritedBelow: number | null; baseNonce: number | null };

/** What the pocket's count says about signatures that could still be broadcast. Nonces below
    inheritedBelow were signed for an earlier owner; below nextNonce, for anyone. Once the Base
    nonce reaches them, no such signature can ever land. The count starts at the v11 deploy (24 Oct
    2026): signatures asked for under v10 were bare hashes and are not in it. Null when the
    contract keeps no count (v10). */
export function pocketOutstanding(c: PocketCount): { inherited: number; own: number } | null {
  if (c.nextNonce === null || c.inheritedBelow === null || c.baseNonce === null) return null;
  const inherited = Math.max(0, c.inheritedBelow - c.baseNonce);
  const all = Math.max(0, c.nextNonce - c.baseNonce);
  return { inherited, own: all - inherited };
}
