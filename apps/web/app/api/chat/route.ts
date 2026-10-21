import { NextResponse } from "next/server";
import { think } from "@/lib/brain";

export const runtime = "nodejs";

/** POST { petId, text } → the pet's reply, the on-chain charge, and the TEE receipt. */
export async function POST(req: Request) {
  let body: { petId?: string; text?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON with petId and text" }, { status: 400 });
  }
  const petId = String(body.petId ?? "").trim();
  const text = String(body.text ?? "").trim().slice(0, 600);
  if (!petId || !text) return NextResponse.json({ error: "petId and text are required" }, { status: 400 });
  try {
    const result = await think(petId, text);
    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong";
    const status = /asleep|No such pet|Daily cap/.test(message) ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
