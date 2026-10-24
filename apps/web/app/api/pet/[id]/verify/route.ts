import { validPetId } from "@/lib/ratelimit";
import { NextResponse } from "next/server";
import { getPetView } from "@/lib/near";
import { loadMemory, memoryPublic, memoryRootOf } from "@/lib/store";

export const runtime = "nodejs";

/* Anyone can check that the diary served here is the one the contract committed to:
   GET /api/pet/ID/verify → the public diary, its sha256, and the memory_root on chain. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const [pet, memory] = await Promise.all([getPetView(id), loadMemory(id)]);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const computed = memoryRootOf(memory);
  return NextResponse.json({
    pet: pet.name,
    contract: "pets.kibble.near",
    on_chain_memory_root: pet.memory_root,
    computed_sha256: computed,
    matches: pet.memory_root === computed,
    how: "sha256 over the canonical JSON (keys sorted) of the `diary` object below; the contract stores it with every charged thought",
    diary: memoryPublic(memory),
  });
}
