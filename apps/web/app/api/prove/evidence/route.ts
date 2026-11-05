import { NextResponse } from "next/server";
import { evidenceFor } from "@/lib/evidence";
import { callerIp, rateLimit } from "@/lib/ratelimit";

// the models whose keys have published evidence; anything else is refused before any chain read
const MODELS = new Set(["Qwen/Qwen3.8-27B", "Qwen/Qwen3.6-35B-A3B-FP8"]);

/** GET ?model=&address= → one enclave key's published evidence (base64) and Intel's collateral for its quote,
    for the browser check on /prove. Both can be checked without trusting Kibble (lib/evidence.ts). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const model = u.searchParams.get("model") ?? "";
  const address = u.searchParams.get("address") ?? "";
  if (!MODELS.has(model) || !/^0x[0-9a-fA-F]{40}$/.test(address)) return NextResponse.json({ error: "Give a model with published enclave keys and a 0x signing address" }, { status: 400 });
  try {
    await rateLimit("prove-evidence", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const ev = await evidenceFor(model, address);
    if (!ev) return NextResponse.json({ error: "No such key in this model's history" }, { status: 404 });
    return NextResponse.json(ev, { headers: { "Cache-Control": "public, max-age=600" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not read the evidence" }, { status: 502 });
  }
}
