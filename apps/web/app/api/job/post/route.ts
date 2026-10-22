import { NextResponse } from "next/server";
import { storeBrief } from "@/lib/arena";
import { JOB_KINDS, MAX_BRIEF, MIN_BRIEF, familyOf, isJobKind } from "@/lib/jobs";

export const runtime = "nodejs";

/** GET → the kinds a pet can be hired for, for anyone building a poster. */
export async function GET() {
  return NextResponse.json({ kinds: JOB_KINDS.map(({ instruction, maxTokens, ...k }) => k) });
}

/** POST { kind, brief } → { briefHash, chainKind }. The poster then calls post_job(chainKind, briefHash)
    with the bounty. The exact kind rides with the brief; the contract only knows the three families. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { kind?: string; brief?: string };
  const kind = String(body.kind ?? "");
  const brief = String(body.brief ?? "").trim().slice(0, MAX_BRIEF);
  if (!isJobKind(kind) || brief.length < MIN_BRIEF) {
    return NextResponse.json({ error: `Pick a kind and write a brief of at least ${MIN_BRIEF} characters` }, { status: 400 });
  }
  const stored = await storeBrief(kind, brief);
  return NextResponse.json({ ...stored, chainKind: familyOf(kind) });
}
