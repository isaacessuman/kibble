import { NextResponse } from "next/server";
import { contractChecks } from "@/lib/contract-check";

export const runtime = "nodejs";

/* The contracts check (lib/contract-check.ts): each contract's code hash on chain beside its recorded reproducible build. */
export async function GET() {
  const rows = await contractChecks();
  return NextResponse.json({ contracts: rows, checked_at: Date.now() }, { headers: { "Cache-Control": "public, max-age=30" } });
}
