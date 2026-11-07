import { NextResponse } from "next/server";
import { storeBrief } from "@/lib/arena";
import { JOB_KINDS, MAX_BRIEF, MIN_BRIEF, OPEN_KIND, familyOf, isJobKind, jobLabel } from "@/lib/jobs";
import { checkBrief } from "@/lib/brief-check";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/** GET → the kinds a pet can be hired for, for anyone building a poster. */
export async function GET() {
  return NextResponse.json({ kinds: JOB_KINDS.map(({ instruction, maxTokens, ...k }) => k) });
}

/** POST { kind, brief } → { briefHash, chainKind }. The poster then calls post_job(chainKind, briefHash)
    with the bounty. The exact kind rides with the brief; the contract only knows the three families. */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { kind?: string; brief?: string };
  const kind = String(body.kind ?? "");
  const brief = String(body.brief ?? "").trim().slice(0, MAX_BRIEF);
  if (!isJobKind(kind) || brief.length < MIN_BRIEF) {
    return NextResponse.json({ error: `Pick a kind and write a brief of at least ${MIN_BRIEF} characters` }, { status: 400 });
  }
  // anyone can store a brief; the bounty comes later from a wallet, so cap the free writes per address
  try {
    // 10 an hour per caller: at 30, about 14 callers could use up the site's daily 400 for everyone (7 Nov scan)
    await rateLimit("job-post", callerIp(req), 10, 60 * 60 * 1000);
    // and a cap for the whole site: each brief costs a model call, and the bounty comes only later
    await rateLimit("job-post-all", "site", 400, 24 * 60 * 60 * 1000, "The jobs board has read a lot of briefs today; try again tomorrow.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  // every brief is read first, not only the open job's: the board is public, and a named kind such as
  // "Write something short" is just as open to a harmful ask
  const v = await checkBrief(brief, kind === OPEN_KIND ? null : jobLabel(kind));
  if (!v.ok) return NextResponse.json({ error: v.reason }, { status: 422 });
  const stored = await storeBrief(kind, brief);
  return NextResponse.json({ ...stored, chainKind: familyOf(kind) });
}
