import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { getJob, readBrief, readJobText } from "@/lib/arena";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const raw = (await params).id;
  if (!/^\d{1,10}$/.test(raw)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
  const id = Number(raw);
  try {
    const job = await getJob(id);
    if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
    const text = (await readJobText(id)) ?? (await readBrief(job.brief_hash));
    return NextResponse.json({ job, brief: text?.brief ?? null, output: text?.output ?? null });
  } catch (e) {
    return NextResponse.json({ error: publicError(e, "The jobs board did not answer") }, { status: 502 });
  }
}
