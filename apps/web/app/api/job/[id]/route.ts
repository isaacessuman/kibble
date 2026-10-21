import { NextResponse } from "next/server";
import { getJob, readBrief, readJobText } from "@/lib/arena";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const job = await getJob(id);
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  const text = (await readJobText(id)) ?? (await readBrief(job.brief_hash));
  return NextResponse.json({ job, brief: text?.brief ?? null, output: text?.output ?? null });
}
