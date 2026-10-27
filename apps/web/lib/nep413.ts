import { verifyNep413Signature } from "near-kit";

/* One check for every signed message (NEP-413) the site accepts: owner chat sign-in and the admin
   pages. Two things trip it up, both handled here (27 Oct):
   - wallets don't all report the key the same way: some leave off "ed25519:";
   - near-kit refuses a nonce that doesn't start with the time it was made (and is older than 5 min),
     so every signer must use near-kit's generateNonce(), never plain random bytes. */

export type Signed = { accountId: string; publicKey: string; signature: string };
export const normalKey = (publicKey: string) => (publicKey.includes(":") ? publicKey : `ed25519:${publicKey}`);
export const normalSigned = (s: Signed): Signed => ({ ...s, publicKey: normalKey(s.publicKey) });

type Params = Parameters<typeof verifyNep413Signature>[1];
type Options = Parameters<typeof verifyNep413Signature>[2];
/** True when `signed` is a valid signature of this message, recipient and (timestamped) nonce.
    A wallet may send the signature as plain base58; some such strings are also valid base64 and get
    read the wrong way, so a refused base58-looking signature is tried once more as base58. */
export async function nep413Ok(signed: Signed, params: Params, options?: Options): Promise<boolean> {
  const s = normalSigned(signed);
  if (await verifyNep413Signature(s, params, options).catch(() => false)) return true;
  if (/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s.signature)) return verifyNep413Signature({ ...s, signature: `ed25519:${s.signature}` }, params, options).catch(() => false);
  return false;
}
