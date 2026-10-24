import { NextResponse } from "next/server";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { PETS, brainForPets, getPetView, near, type PetView } from "@/lib/near";
import { requireOwner } from "@/lib/auth";
import { foldMemory } from "@/lib/brain";

export const runtime = "nodejs";

/* Demo tools for owners and judges, only while the contract has demo tools switched on.
   POST { petId, token, tool: "xp" | "days" | "starve" } */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { petId?: string; token?: string; tool?: string };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  try { await requireOwner(body.token, petId); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can use demo tools" }, { status: 403 }); }
  try {
    await rateLimit("demo", petId, 8, 24 * 60 * 60 * 1000, "Demo tools are limited to eight uses a day per pet.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const brain = brainForPets();
    type Outcome = { status?: { SuccessValue?: string } };
    let outcome: Outcome | undefined;
    // XP feeds levels, tournament seeding and the season table: the demo grant only exists while the
    // contract's demo tools are on (the other tools are refused by the contract itself then)
    if (body.tool === "xp" && !((await near().view(PETS, "get_config", {})) as { testnet_tools?: boolean }).testnet_tools) return NextResponse.json({ error: "Demo tools are off" }, { status: 403 });
    if (body.tool === "xp") outcome = await brain.call<Outcome>(PETS, "add_xp", { pet_id: petId, xp: 40 }, { gas: "30 Tgas" });
    else if (body.tool === "days") outcome = await brain.call<Outcome>(PETS, "fast_forward", { pet_id: petId, days: 3, drain: false }, { gas: "30 Tgas" });
    else if (body.tool === "starve") outcome = await brain.call<Outcome>(PETS, "fast_forward", { pet_id: petId, days: 1, drain: true }, { gas: "30 Tgas" });
    else if (body.tool === "fold") {
      const m = await foldMemory(petId, 8);
      return NextResponse.json({ pet: await getPetView(petId), summary: m.summary, ownerName: m.ownerName ?? null });
    } else return NextResponse.json({ error: "Unknown tool" }, { status: 400 });
    // the contract returns the updated view; reading it back immediately can race finality
    const encoded = outcome?.status?.SuccessValue;
    const pet: PetView | null = encoded ? (JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as PetView) : await getPetView(petId);
    return NextResponse.json({ pet });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Demo tool failed" }, { status: 500 });
  }
}
