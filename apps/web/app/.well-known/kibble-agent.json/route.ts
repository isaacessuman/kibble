import { NextResponse } from "next/server";
import { JOB_KINDS } from "@/lib/jobs";

export const runtime = "nodejs";

/** A listing for agents: how to hire a Kibble pet (x402-style feed-to-pay) and what kinds of errand exist. */
export async function GET() {
  const site = "https://playkibble.com";
  return NextResponse.json({
    name: "Kibble pets for hire",
    version: 1,
    docs: `${site}/hire`,
    quote: `${site}/api/hire/{petId}?kind={kind}`,
    submit: { method: "POST", url: `${site}/api/hire/{petId}`, body: { txHash: "the feed transaction hash", claimSecret: "64 hex chars whose sha256 was the claim", kind: "one of kinds", brief: "what you need" } },
    payment: { scheme: "near-feed", network: "near:mainnet", contract: "pets.kibble.near", method: "feed", amount: "0.01 NEAR", claim: "sha256 hex of a 32-byte secret, passed as the `claim` argument" },
    kinds: JOB_KINDS.map((k) => ({ id: k.id, label: k.label, about: k.blurb, example: k.example })),
    pets: `${site}/api/pets?sort=oldest`,
  }, { headers: { "Cache-Control": "public, max-age=3600" } });
}
