import { NextResponse } from "next/server";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { deliverJob, getJob } from "@/lib/arena";
import { requireOwner } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { jobId?: number; token?: string };
  const jobId = Number(body.jobId);
  try {
    await rateLimit("job-deliver", callerIp(req), 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  if (!Number.isInteger(jobId)) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  // the work is a model call paid by the pet's bowl and a signed delivery on chain: only the owner of the
  // pet on the job may set it going
  const job = await getJob(jobId).catch(() => null);
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  if (job.status !== "assigned" || !job.assigned) return NextResponse.json({ error: `Job is ${job.status}, not assigned` }, { status: 409 });
  try { await requireOwner(body.token, job.assigned); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner of the pet on this job can deliver it" }, { status: 403 }); }
  try {
    return NextResponse.json(await deliverJob(jobId));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Delivery failed";
    return NextResponse.json({ error: message }, { status: /not assigned|No such|not on this server/.test(message) ? 409 : 500 });
  }
}
