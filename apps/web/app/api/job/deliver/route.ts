import { NextResponse } from "next/server";
import { deliverJob } from "@/lib/arena";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { jobId?: number };
  const jobId = Number(body.jobId);
  if (!Number.isInteger(jobId)) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  try {
    return NextResponse.json(await deliverJob(jobId));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Delivery failed";
    return NextResponse.json({ error: message }, { status: /not assigned|No such|not on this server/.test(message) ? 409 : 500 });
  }
}
