import { validPetId } from "@/lib/ratelimit";
import { NextResponse } from "next/server";
import { getPetView } from "@/lib/near";
import { loadMemory } from "@/lib/store";
import { publicTurns } from "@/lib/chat-privacy";

export const runtime = "nodejs";

/* Anyone can check the diary the contract committed to: from 28 Oct each charged thought publishes a
   snapshot on NEARFS (diary events and tricks in plain text, the summary and the conversation only by their hashes)
   whose sha256 is memory_root on chain; fetch it at `snapshot` and hash it. Chats are private (lib/chat-privacy.ts), and the
   summary is drawn from them, so the diary served here has the town's lines, events and tricks, never the
   summary or a person's words (the owner reads the summary on /api/pet/ID/diary). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  const [pet, memory] = await Promise.all([getPetView(id), loadMemory(id)]);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  return NextResponse.json({
    pet: pet.name,
    contract: "pets.kibble.near",
    on_chain_memory_root: pet.memory_root,
    memory_cid: pet.memory_cid ?? null,
    // read through this site from the chain (8 Nov scan: the public NEARFS gateway answers 404 for these)
    snapshot: pet.memory_cid ? `/api/nearfs/${pet.memory_cid}` : null,
    // the same bytes read from the NEAR transaction that stored them, for when no gateway serves the block
    snapshot_from_chain: pet.memory_cid ? `/api/nearfs/${pet.memory_cid}` : null,
    how: "sha256 of the snapshot's bytes is memory_root on chain; the contract built memory_cid from that root (raw CIDv1, sha256). The prover (/prove) runs every check.",
    diary: { events: memory.events, tricks: memory.tricks.map((t) => ({ name: t.name, phrase: t.phrase, at: t.at })), town: publicTurns(memory.messages).map((m) => ({ role: m.role, content: m.content, at: m.at })) },
  });
}
