import { createHmac } from "node:crypto";
import { LIVE_ROOM } from "./live";

/* LiveKit's access tokens are ordinary HS256 JWTs. Written out here so a token's rights can be read and tested in one place:
   a player may join the one room, send a microphone and small data packets (a position, or a question about racing a pet: lib/world/live.ts), and nothing else (no camera, no screen, no changing
   their own name or pet). */

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
export function signJwt(claims: Record<string, unknown>, secret: string) {
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
/** Short, so a player taken off voice can't come straight back on a saved token; LiveKit renews it for anyone still connected. */
export const TOKEN_SECONDS = 20 * 60;
export function playerClaims(apiKey: string, identity: string, name: string, metadata: string, now = Math.floor(Date.now() / 1000)) {
  return {
    iss: apiKey, sub: identity, nbf: now - 10, exp: now + TOKEN_SECONDS, name, metadata,
    video: { room: LIVE_ROOM, roomJoin: true, canSubscribe: true, canPublish: true, canPublishData: true, canPublishSources: ["microphone"], canUpdateOwnMetadata: false },
  };
}
export const adminClaims = (apiKey: string, now = Math.floor(Date.now() / 1000)) => ({ iss: apiKey, sub: "kibble-server", nbf: now - 10, exp: now + 60, video: { room: LIVE_ROOM, roomCreate: true, roomAdmin: true } });
