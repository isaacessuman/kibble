import { NextResponse } from "next/server";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { getPetView } from "@/lib/near";
import { FEED_DAILY, sponsorLive, storeFeedBrief } from "@/lib/hired";

export const runtime = "nodejs";

/** POST { targetPet, perFeed (NEAR), days, tip (NEAR) } → the brief hash and the exact post_job call to sign.
    The money is attached by the poster's wallet; nothing is stored but the brief. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { targetPet?: string; perFeed?: number; days?: number; tip?: number };
  try { await rateLimit("errand-post", callerIp(req), 8, 60 * 60 * 1000); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 }); }
  const targetPet = String(body.targetPet ?? "");
  const perFeed = Number(body.perFeed), days = Number(body.days), tip = Number(body.tip ?? 0);
  if (!validPetId(targetPet)) return NextResponse.json({ error: "Which pet should be fed?" }, { status: 400 });
  if (!(perFeed >= 0.01 && perFeed <= 5)) return NextResponse.json({ error: "Each feed is 0.01 to 5 NEAR" }, { status: 400 });
  if (!(Number.isInteger(days) && days >= 1 && days <= 30)) return NextResponse.json({ error: "1 to 30 days" }, { status: 400 });
  if (!(tip >= 0 && tip <= perFeed)) return NextResponse.json({ error: "The tip is up to one feed's worth" }, { status: 400 });
  if ((perFeed + tip) * days < 0.01) return NextResponse.json({ error: "An errand is at least 0.01 NEAR all told" }, { status: 400 });
  // the same switch the page reads: a sponsorship has no sitter, so it needs the arena that feeds without one
  if (!(await sponsorLive())) return NextResponse.json({ error: "Meal sponsorships arrive with the next arena release." }, { status: 503 });
  const target = await getPetView(targetPet);
  if (!target) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  if (target.abandoned) return NextResponse.json({ error: "That pet is in the shelter: adopt it, then feed it" }, { status: 400 });
  const brief = await storeFeedBrief(target.name, targetPet, perFeed, days, tip);
  const y = (n: number) => (BigInt(Math.round(n * 1e6)) * 10n ** 18n).toString();
  // the arena's JOB_POST_FEE is 0.01 NEAR; the deposit must be exactly (per_feed + tip) × days + fee
  const deposit = ((BigInt(y(perFeed)) + BigInt(y(tip))) * BigInt(days) + 10n ** 22n).toString();
  return NextResponse.json({ briefHash: brief.briefHash, brief: brief.brief, call: { method: "post_job", args: { kind: FEED_DAILY, brief_hash: brief.briefHash, feed: { target_pet: targetPet, per_feed: y(perFeed), days, tip: y(tip) } }, deposit }, target: { id: targetPet, name: target.name } });
}
