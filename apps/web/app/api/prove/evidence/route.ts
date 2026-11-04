import { NextResponse } from "next/server";
import { evidenceFor } from "@/lib/evidence";

/** GET ?model=&address= → one enclave key's published evidence (base64) and Intel's collateral for its quote,
    for the browser check on /prove. Both can be checked without trusting Kibble (lib/evidence.ts). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const model = u.searchParams.get("model") ?? "";
  const address = u.searchParams.get("address") ?? "";
  if (!/^[\w./-]{1,128}$/.test(model) || !/^0x[0-9a-fA-F]{40}$/.test(address)) return NextResponse.json({ error: "Give a model id and a 0x signing address" }, { status: 400 });
  try {
    const ev = await evidenceFor(model, address);
    if (!ev) return NextResponse.json({ error: "No such key in this model's history" }, { status: 404 });
    return NextResponse.json(ev, { headers: { "Cache-Control": "public, max-age=600" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not read the evidence" }, { status: 502 });
  }
}
