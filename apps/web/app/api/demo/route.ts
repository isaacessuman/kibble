import { NextResponse } from "next/server";
import { publicError } from "@/lib/public-error";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { PETS, brainForPets, getPetView, near, type PetView } from "@/lib/near";
import { requireOwner } from "@/lib/auth";
import { foldMemory } from "@/lib/brain";

export const runtime = "nodejs";

/* Demo tools for owners and judges, only while the contract has demo tools switched on.
   POST { petId, token, tool: "xp" | "days" | "starve" } */
export async function POST(req: Request) {
  const body = ((await req.json().catch(() => null)) ?? {}) as { petId?: string; token?: string; tool?: string };
  const petId = String(body.petId ?? "");
  if (!validPetId(petId)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // an IP cap before the two chain views below (owner check, demo switch)
  try {
    await rateLimit("demo-ip", callerIp(req), 30, 60 * 60 * 1000);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  let accountId: string;
  try { accountId = (await requireOwner(body.token, petId)).accountId; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Only the owner can use demo tools" }, { status: 403 }); }
  if (!["xp", "days", "starve", "fold"].includes(String(body.tool))) return NextResponse.json({ error: "Unknown tool" }, { status: 400 });
  // every tool only while the contract's demo tools are on: the contract would refuse days and starve
  // anyway, and a refused call still spends the brain key's allowance (the fold is a model call)
  const on = await (near().view(PETS, "get_config", {}) as Promise<{ testnet_tools?: boolean }>).then((c) => c.testnet_tools === true).catch(() => false);
  if (!on) return NextResponse.json({ error: "Demo tools are off" }, { status: 403 });
  try {
    await rateLimit("demo", petId, 8, 24 * 60 * 60 * 1000, "Demo tools are limited to eight uses a day per pet.");
    await rateLimit("demo-account", accountId, 16, 24 * 60 * 60 * 1000, "Demo tools are limited to sixteen uses a day per owner.");
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Slow down" }, { status: 429 });
  }
  try {
    const brain = brainForPets();
    type Outcome = { status?: { SuccessValue?: string } };
    let outcome: Outcome | undefined;
    // XP feeds levels, tournament seeding and the season table: the demo grant exists only while the
    // contract's demo tools are on (checked above, before any tool)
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
    return NextResponse.json({ error: publicError(e, "Demo tool failed") }, { status: 500 });
  }
}
