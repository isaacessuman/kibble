import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { storeBrief } from "@/lib/arena";
import { getDoc, putDoc } from "@/lib/db";

export const runtime = "nodejs";

/** POST { kind, brief } → { briefHash }. The poster then calls post_job(kind, briefHash) with the bounty. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { kind?: string; brief?: string };
  const kind = String(body.kind ?? "");
  const brief = String(body.brief ?? "").trim().slice(0, 2000);
  if (!["naming", "summary", "writing"].includes(kind) || brief.length < 8) {
    return NextResponse.json({ error: "Pick a kind and write a brief of at least 8 characters" }, { status: 400 });
  }
  return NextResponse.json(await storeBrief(kind, brief));
}
