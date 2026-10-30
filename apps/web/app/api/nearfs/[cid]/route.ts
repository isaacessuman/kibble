import { NextResponse } from "next/server";
import { cidOfRoot, sha256hex } from "kibble-kit";
import { fetchSnapshot, nearfsTx } from "@/lib/nearfs";
import { callerIp, rateLimit } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* GET → the bytes of a diary snapshot by its CID, read from the NEARFS gateway or, when the gateway doesn't
   serve it, from the NEAR transaction that stored it (header x-near-tx: fetch it yourself with
   EXPERIMENTAL_tx_status and read the fs_store args). Content-addressed: the bytes are refused unless their
   sha256 builds this CID, so this server can't hand out anything else. */
export async function GET(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  const { cid } = await params;
  if (!/^bafkrei[a-z2-7]{52}$/.test(cid)) return NextResponse.json({ error: "Not a raw CIDv1 (sha256)" }, { status: 400 });
  try {
    await rateLimit("nearfs", callerIp(req), 300, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  const bytes = await fetchSnapshot(cid);
  if (!bytes || cidOfRoot(sha256hex(bytes)) !== cid) return NextResponse.json({ error: "No block with that CID" }, { status: 404 });
  const tx = await nearfsTx(cid);
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=31536000, immutable", ...(tx ? { "x-near-tx": tx.hash, "x-near-signer": tx.signer } : {}) } });
}
