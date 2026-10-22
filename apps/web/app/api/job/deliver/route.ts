import { NextResponse } from "next/server";
import { callerIp, rateLimit } from "@/lib/ratelimit";
import { deliverJob } from "@/lib/arena";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { jobId?: number };
  const jobId = Number(body.jobId);
  try {
    await rateLimit("job-deliver", callerIp(req), 20, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  if (!Number.isInteger(jobId)) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  try {
    return NextResponse.json(await deliverJob(jobId));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Delivery failed";
    return NextResponse.json({ error: message }, { status: /not assigned|No such|not on this server/.test(message) ? 409 : 500 });
  }
}
