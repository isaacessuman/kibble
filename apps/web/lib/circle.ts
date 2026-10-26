import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getDoc, listPrefix, putDoc } from "./db";
import { grantEarned } from "./shop";
import { PETS, near } from "./near";
import { feedersOf } from "./stats";

/* Care circles (Phase 4, design A): up to six people raise one pet together. The owner opens the
   circle and shares an invite link; friends join with a name (and their account, if they have one),
   and the circle shows who fed the pet and keeps a shared streak. A circle is social only: it changes
   nothing on chain, and only the owner can move the pet's money. */

export const CIRCLE_MAX = 6; // the owner plus five friends
const key = (petId: string) => `circle-${petId}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

type Member = { id: string; name: string; account?: string; joinedAt: number; secret: string };
type Circle = { petId: string; owner: string; code: string; createdAt: number; members: Member[] };
export type CircleView = { petId: string; owner: string; createdAt: number; size: number; max: number; members: Array<{ id: string; name: string; account?: string; joinedAt: number; fedThisWeek: boolean }>; fedToday: string[] };

const cleanName = (s: unknown) => (typeof s === "string" ? s.replace(/[^\p{L}\p{N} ._'-]/gu, "").trim().slice(0, 24) : "");
const cleanAccount = (s: unknown) => (typeof s === "string" && /^[a-z0-9._-]{2,64}$/.test(s) ? s : undefined);

export async function circleOf(petId: string): Promise<CircleView | null> {
  const c = await getDoc<Circle>(key(petId)).catch(() => null);
  if (!c) return null;
  const now = Date.now();
  const [week, today] = await Promise.all([feedersOf(petId, now - 7 * 86_400_000), feedersOf(petId, now - (now % 86_400_000))]);
  const accounts = new Set([c.owner, ...c.members.map((m) => m.account).filter(Boolean)]);
  return {
    petId,
    owner: c.owner,
    createdAt: c.createdAt,
    size: 1 + c.members.length,
    max: CIRCLE_MAX,
    members: c.members.map(({ id, name, account, joinedAt }) => ({ id, name, account, joinedAt, fedThisWeek: Boolean(account && week.feeders.includes(account)) })),
    fedToday: today.feeders.filter((a) => accounts.has(a)),
  };
}

/** The owner opens the circle (or gets its invite code back). `owner` comes from a verified owner token. */
export async function openCircle(petId: string, owner: string): Promise<{ code: string }> {
  const token = (await near().view(PETS, "nft_token", { token_id: petId }).catch(() => null)) as { owner_id?: string } | null;
  if (token?.owner_id !== owner) throw new Error("Only the pet's owner can open its circle");
  const have = await getDoc<Circle>(key(petId)).catch(() => null);
  if (have && have.owner === owner) return { code: have.code };
  // a new owner (the pet was sold or linked) starts a fresh circle
  const c: Circle = { petId, owner, code: randomBytes(9).toString("base64url"), createdAt: Date.now(), members: [] };
  await putDoc(key(petId), "misc", c);
  return { code: c.code };
}

/** Join with the invite code. Returns the member's id and a secret only this browser keeps, to leave later. */
export async function joinCircle(petId: string, code: string, name: unknown, account: unknown): Promise<{ id: string; secret: string }> {
  const c = await getDoc<Circle>(key(petId)).catch(() => null);
  if (!c || typeof code !== "string" || code.length !== c.code.length || !timingSafeEqual(Buffer.from(code), Buffer.from(c.code))) throw new Error("That invite link isn't valid any more");
  const n = cleanName(name);
  if (n.length < 2) throw new Error("Pick a name of at least two letters");
  const acct = cleanAccount(account);
  if (acct && (acct === c.owner || c.members.some((m) => m.account === acct))) throw new Error("That account is already in the circle");
  if (1 + c.members.length >= CIRCLE_MAX) throw new Error(`The circle is full (${CIRCLE_MAX} people)`);
  const secret = randomBytes(16).toString("base64url");
  const m: Member = { id: randomBytes(6).toString("base64url"), name: n, account: acct, joinedAt: Date.now(), secret: hash(secret) };
  c.members.push(m);
  await putDoc(key(petId), "misc", c);
  return { id: m.id, secret };
}

/** A member leaves with their secret, or the owner removes them. */
export async function leaveCircle(petId: string, memberId: string, proof: { secret?: string; owner?: string }): Promise<void> {
  const c = await getDoc<Circle>(key(petId)).catch(() => null);
  if (!c) return;
  const m = c.members.find((x) => x.id === memberId);
  if (!m) return;
  const ok = (proof.owner && proof.owner === c.owner) || (proof.secret && hash(proof.secret) === m.secret);
  if (!ok) throw new Error("Only that member or the owner can do that");
  c.members = c.members.filter((x) => x.id !== memberId);
  await putDoc(key(petId), "misc", c);
}

/** The circle pin frame: earned once by a pet whose care circle has three friends feeding it in the
    same week. Checked hourly with the rivalries; a failed grant is retried next time. */
export async function grantCirclePins(): Promise<string[]> {
  const rows = await listPrefix<Circle>("circle-", 100).catch(() => []);
  const out: string[] = [];
  for (const { data } of rows) {
    const mark = `misc-circle-pin-${data.petId}`;
    if (await getDoc<{ ok: boolean }>(mark).catch(() => null)) continue;
    const view = await circleOf(data.petId).catch(() => null);
    if (!view || view.members.filter((m) => m.fedThisWeek).length < 3) continue;
    try {
      await grantEarned(data.petId, "circle-pin", "circle:3-feeders");
      await putDoc(mark, "misc", { ok: true, at: Date.now() });
      out.push(data.petId);
    } catch (e) {
      console.error("circle pin", data.petId, e instanceof Error ? e.message.slice(0, 120) : e);
    }
  }
  return out;
}
