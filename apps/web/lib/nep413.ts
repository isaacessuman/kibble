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
/** True when `signed` is a valid signature of this message, recipient and (timestamped) nonce. */
export const nep413Ok = (signed: Signed, params: Params, options?: Options) => verifyNep413Signature(normalSigned(signed), params, options).catch(() => false);
