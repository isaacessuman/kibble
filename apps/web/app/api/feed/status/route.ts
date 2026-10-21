import { NextResponse } from "next/server";
import { status } from "@/lib/intents";
import { getPetView } from "@/lib/near";
import { addEvent } from "@/lib/store";

export const runtime = "nodejs";

/** "USDC from Polygon", from what 1-Click tells us about the origin. */
function chainWord(d: Record<string, string>) {
  const asset = String(d.originAsset ?? "");
  const chain = asset.includes(":137_") ? "Polygon" : asset.includes("base-") || asset.includes("base.") ? "Base" : asset.includes(":56_") || asset.includes("bsc") ? "BNB Chain" : asset.includes("sol") ? "Solana" : asset.includes("tron") ? "TRON" : asset.includes("arb") ? "Arbitrum" : "another chain";
  const sym = asset.includes("usdc") || /USDC/i.test(String(d.originSymbol ?? "")) ? "USDC" : asset.includes("usdt") ? "USDT" : "";
  return `${sym ? sym + " " : ""}from ${chain}`.trim();
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const depositAddress = url.searchParams.get("depositAddress") ?? "";
  const petId = url.searchParams.get("pet") ?? "";
  if (!depositAddress) return NextResponse.json({ error: "depositAddress is required" }, { status: 400 });
  try {
    const s = await status(depositAddress);
    if (s.status === "SUCCESS" && petId) {
      // the pet remembers where the kibble came from; the fresh view keeps the chain diff from repeating it
      const d = (s.swapDetails ?? {}) as Record<string, string>;
      const view = await getPetView(petId);
      if (view) {
        const out = Number(d.amountOutFormatted ?? 0).toFixed(3).replace(/\.?0+$/, "");
        await addEvent(petId, { kind: "fed", at: Date.now(), text: `Someone fed you ${d.amountInFormatted ?? "some"} ${chainWord(d)} through NEAR Intents: ${out} NEAR of kibble arrived in your bowl.`, ref: `intents-${depositAddress}` }, view);
      }
    }
    return NextResponse.json(s);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Status failed" }, { status: 502 });
  }
}
