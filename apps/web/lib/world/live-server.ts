import "server-only";
import { getDoc, putDoc } from "../db";
import type { Pet } from "../pets";
import { LIVE_ROOM, MAX_ONLINE } from "./live";
import { adminClaims, playerClaims, signJwt } from "./live-token";

/* Voice and presence in Kibble Town run on LiveKit; NEAR decides who gets in. A token goes only to the wallet or guest key that
   owns the pet on chain right now, with the pet's real name and looks written in by this server. Nothing is recorded. */

const url = () => process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "", key = () => process.env.LIVEKIT_API_KEY ?? "", secret = () => process.env.LIVEKIT_API_SECRET ?? "";
export const liveOn = () => /^wss:\/\/[a-z0-9-]+\.livekit\.cloud$/.test(url()) && !!key() && !!secret();

async function roomService(method: string, body: unknown) {
  const r = await fetch(`${url().replace(/^wss:/, "https:")}/twirp/livekit.RoomService/${method}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${signJwt(adminClaims(key()), secret())}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`LiveKit ${method}: ${r.status}`);
  return r.json().catch(() => ({})) as Promise<unknown>;
}
/** Who is in the room right now, by account. */
async function inRoom() {
  const r = (await roomService("ListParticipants", { room: LIVE_ROOM })) as { participants?: Array<{ identity?: string }> };
  return new Set((r.participants ?? []).map((p) => p.identity ?? ""));
}

export const REPORTS_TO_BAN = 3, BAN_MS = 24 * 60 * 60 * 1000;
type Reports = { by: string[]; at: number; bannedUntil?: number };
const reportKey = (id: string) => `misc-live-report-${id}`;
export const isBanned = (r: Reports | null, now = Date.now()) => !!r?.bannedUntil && r.bannedUntil > now;
/** A day's reports from different people add up; the first report older than a day starts the count again. */
export function addReport(r: Reports | null, by: string, now = Date.now()): Reports {
  const fresh = r && now - r.at < BAN_MS ? r : { by: [], at: now, bannedUntil: r?.bannedUntil };
  if (fresh.by.includes(by)) return fresh;
  const next: Reports = { ...fresh, by: [...fresh.by, by] };
  if (next.by.length >= REPORTS_TO_BAN) { next.bannedUntil = now + BAN_MS; next.by = []; next.at = now; }
  return next;
}

export async function joinLive(account: string, pet: Pet) {
  if (!liveOn()) throw new Error("Going online isn't switched on yet");
  if (isBanned(await getDoc<Reports>(reportKey(account)).catch(() => null))) throw new Error("Several players reported you, so you can't go online for a day");
  // the room's size is set before anyone joins; a room already open answers fine
  await roomService("CreateRoom", { name: LIVE_ROOM, empty_timeout: 300, max_participants: MAX_ONLINE }).catch(() => undefined);
  const meta = JSON.stringify({ id: pet.id, name: pet.name, species: pet.species, palette: pet.palette, mood: pet.mood, looks: pet.looks, outfit: pet.outfit, form: pet.form, trait: pet.trait });
  return { url: url(), token: signJwt(playerClaims(key(), account, pet.name, meta), secret()), identity: account };
}

export async function reportPlayer(by: string, target: string) {
  // only someone you could actually hear, reported from inside the room: a report can't be aimed at any account at all
  const here = await inRoom();
  if (!here.has(by) || !here.has(target)) throw new Error("You can only report a player who's online with you");
  const r = addReport(await getDoc<Reports>(reportKey(target)).catch(() => null), by);
  await putDoc(reportKey(target), "misc", r);
  if (isBanned(r)) await roomService("RemoveParticipant", { room: LIVE_ROOM, identity: target }).catch(() => undefined);
}
