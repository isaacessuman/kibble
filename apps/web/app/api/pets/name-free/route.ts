import { NextResponse } from "next/server";
import { nameFree } from "@/lib/near";

/* GET ?name=… → { free: true | false | null }. Names are unique on chain (ignoring case, spaces and
   dashes); null when the chain can't say, and the contract still refuses a taken name at the mint. */
export async function GET(req: Request) {
  const name = (new URL(req.url).searchParams.get("name") ?? "").trim();
  if (!/^[A-Za-z0-9 '-]{2,24}$/.test(name)) return NextResponse.json({ free: null });
  return NextResponse.json({ free: await nameFree(name) }, { headers: { "cache-control": "no-store" } });
}
