import { NextResponse } from "next/server";
import { PETS, forget, getPetView, near } from "@/lib/near";
import { loadMemory, memoryPublic, memoryRootOf } from "@/lib/store";
import { recheckReceipt, sha256hex } from "@/lib/verify";
import { attestationChecked, signerVerified } from "@/lib/attestation";
import { checkMessages, checkSnapshot } from "kibble-kit";
import { fetchSnapshot, snapshotUrl } from "@/lib/nearfs";
import { getDoc } from "@/lib/db";
import { thoughtProofKey, type ThoughtProof } from "@/lib/brain";
import { callerIp, rateLimit, validPetId } from "@/lib/ratelimit";
import { requireOwner } from "@/lib/auth";
import { publicTurns, sealed } from "@/lib/chat-privacy";

export const runtime = "nodejs";

/* The prover: every link from the words on chain to the signature from the enclave, checked
   live for one pet. Anyone may call it. Chats are private (lib/chat-privacy.ts): the checks run on the
   full bytes here, and the response shows them only to the pet's owner (Authorization: Bearer <owner
   token>); everyone else gets each private text as its sha256 and length, which is what the chain and the
   enclave's signature commit to. */

export type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // the heaviest public check (a fresh chain read, NEARFS, and the enclave's attestation): a few a minute each
  try {
    await rateLimit("prove", callerIp(req), 20, 10 * 60 * 1000);
  } catch {
    return NextResponse.json({ error: "Slow down: try again in a few minutes" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }
  const owner = await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id).then(() => true).catch(() => false);
  // a private text, as the owner sees it or as everyone else does
  // (the last thought, if it was the previous owner's, stays sealed for the new one too)
  let mine = owner;
  const show = (t: string | null | undefined) => (mine ? (t ?? null) : sealed(t));
  // always a fresh view: the prover must not read a pet cached from before its last thought
  forget(`pet:${id}`);
  const [pet, memory, promptRows] = await Promise.all([
    getPetView(id),
    loadMemory(id).then((m) => { if (m.ownerSince && (m.lastPrompt?.at ?? 0) < m.ownerSince) mine = false; return m; }),
    (near().view(PETS, "prompts", {}) as Promise<Array<[string, string]>>).catch(() => [] as Array<[string, string]>),
  ]);
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  const prompts = Object.fromEntries(promptRows);
  const last = memory.lastPrompt;
  const lastReply = memory.messages.slice().reverse().find((m) => m.role === "assistant" && m.chatId);
  const checks: Check[] = [];

  // 1. the words on chain
  const personality = prompts[pet.personality_id];
  checks.push({
    id: "words",
    title: "The words it thinks with are on chain",
    ok: personality ? true : null,
    detail: personality
      ? `pets.kibble.near holds ${promptRows.length} prompt blocks. ${pet.name} is ${pet.personality_id}, and that block is below, exactly as the contract returns it.`
      : "The contract has no prompt blocks yet (the admin writes them with set_prompts). Until then the brain reads the same words from the repository file.",
    data: { personality_id: pet.personality_id, block: personality ?? null, blocks: promptRows.length },
  });

  // 2. the exact request hashes to the root on chain (before 28 Oct: the system prompt alone)
  const onChainPromptRoot = pet.prompt_root ?? null;
  const computedPromptRoot = last ? sha256hex(last.request ?? last.system) : null;
  const contains = !!(last && personality && last.system.includes(personality));
  checks.push({
    id: "prompt",
    title: "The exact prompt of the last thought hashes to the root on chain",
    ok: last && onChainPromptRoot ? computedPromptRoot === onChainPromptRoot : null,
    detail: !last
      ? `${pet.name} has not had a thought since the prover was built, so there is no stored prompt yet. Talk to it and come back.`
      : !onChainPromptRoot
        ? "The contract holds no prompt root for this pet yet (it is written with the next charged thought on the v6 contract)."
        : computedPromptRoot === onChainPromptRoot
          ? `sha256 of the stored ${last.request ? "request body (model, parameters and every message)" : "system prompt"} equals prompt_root on chain${contains ? ", and its prompt contains the on-chain personality block word for word" : ""}.`
          : "The stored prompt does not hash to the root the contract holds.",
    data: { on_chain: onChainPromptRoot, computed: computedPromptRoot, contains_chain_block: contains, system: show(last?.system), request: show(last?.request), at: last?.at ?? null, source: last?.source ?? null },
  });

  // 3. the diary hashes to memory_root: from 28 Oct, a snapshot on NEARFS whose sha256 is the root and
  // whose CID the contract built from it; before, the live diary under the v1 rules
  if (pet.memory_cid && pet.memory_root) {
    const bytes = await fetchSnapshot(pet.memory_cid);
    const snap = bytes ? checkSnapshot(bytes, pet.memory_root) : null;
    const record = (await near().view(PETS, "memory_snapshot_of", { pet_id: id }).catch(() => null)) as { prev_root?: string | null } | null;
    const linked = snap?.ok ? (snap.snapshot.prev_root ?? null) === (record?.prev_root ?? null) : false;
    // the conversation is not published, only its hash: the diary this app holds must hash to it
    const talk = snap?.ok ? checkMessages(snap.snapshot, memory) : null;
    checks.push({
      id: "diary",
      title: "The diary snapshot on NEARFS hashes to memory_root on chain",
      ok: !bytes ? null : !!snap?.ok && linked,
      detail: !bytes
        ? `The snapshot ${pet.memory_cid} isn't readable from NEARFS right now; try again in a minute.`
        : !snap?.ok
          ? `The snapshot does not check out: ${snap?.reason}.`
          : linked
            ? `sha256 of the snapshot at ${snapshotUrl(pet.memory_cid)} (summary, diary events, tricks, and the conversation by its hash only) equals memory_root on chain, its CID is the one the contract built from that root, and it links to the root before it (${snap.snapshot.prev_root ? snap.snapshot.prev_root.slice(0, 12) + "…" : "the first"}).${talk ? ` The ${snap.snapshot.message_count} turns this app holds hash to its messages_root.` : " The conversation has changed since (a fold or a newer turn); the next thought commits it."}`
            : "The snapshot hashes to the root, but its prev_root is not the one the contract recorded.",
      data: { on_chain: pet.memory_root, cid: pet.memory_cid, url: snapshotUrl(pet.memory_cid), prev_root: snap?.ok ? snap.snapshot.prev_root : null, chain_prev_root: record?.prev_root ?? null, messages_match: talk, snapshot: snap?.ok ? snap.snapshot : null },
    });
  } else {
    const computedMemory = memoryRootOf(memory);
    const matches = pet.memory_root === computedMemory;
    const committed = last?.memoryRoot ?? null;
    checks.push({
      id: "diary",
      title: "The diary hashes to memory_root on chain",
      ok: !pet.memory_root ? null : matches ? true : committed === pet.memory_root || !last ? null : false,
      detail: !pet.memory_root
        ? "No memory root on chain yet: the first charged thought writes it."
        : matches
          ? "sha256 of the public diary (summary, conversation, tricks) equals memory_root on chain (the rules from before snapshots)."
          : committed === pet.memory_root
            ? "The chain holds the root the brain committed with the last thought; the next thought commits a snapshot on NEARFS that anyone can fetch and hash."
            : !last
              ? "The root on chain was committed before the prover existed, under older hash rules. The next thought commits a snapshot on NEARFS."
              : "The diary does not hash to the root on chain.",
      data: { on_chain: pet.memory_root, computed: computedMemory, committed_with_last_thought: committed, diary: owner ? memoryPublic(memory) : { summary: memory.summary, town: publicTurns(memory.messages).map((m) => ({ role: m.role, content: m.content, at: m.at })) } },
    });
  }

  // 4. the enclave's signature on the last reply
  const verdict = lastReply ? await recheckReceipt(lastReply) : null;
  // the bytes kept for that reply: the signed text must be the model and the hashes of exactly them,
  // and the receipt on chain is the hash of that text
  const kept = lastReply?.chatId ? await getDoc<ThoughtProof>(thoughtProofKey(lastReply.chatId)).catch(() => null) : null;
  const recomputed = kept ? `${kept.model}:${sha256hex(kept.request)}:${sha256hex(kept.response)}` : null;
  const bytesMatch = kept && lastReply?.text ? recomputed === lastReply.text : null;
  const receiptMatches = lastReply?.receipt && lastReply.text ? sha256hex(lastReply.text) === lastReply.receipt : null;
  checks.push({
    id: "signature",
    title: "The last reply is signed by the model's enclave",
    ok: !lastReply || !lastReply.text ? null : verdict ? verdict.verified && bytesMatch !== false && receiptMatches !== false : null,
    detail: !lastReply
      ? "No reply yet."
      : !lastReply.text
        ? "The last reply predates the verifier (its signature was fetched but the signed text was not kept). The next reply is checked in full."
      : verdict?.verified
        ? `The signature over "${lastReply.text?.slice(0, 24)}…" recovers to ${lastReply.signing_address}, and that address is in the model's attestation report right now.${bytesMatch ? " The signed text is the model and the sha256 of the exact request and response bytes kept for this reply." : ""}${receiptMatches ? " Its sha256 is the receipt the charge committed on chain." : lastReply.verified === false ? " This reply was unproven, so it was not charged." : ""}`
        : `Not verified: ${verdict?.reason ?? "no signature stored"}.${lastReply.verified ? " It did verify when the reply was made." : ""}`,
    data: { chat_id: lastReply?.chatId ?? null, model: lastReply?.model ?? null, text: lastReply?.text ?? null, signature: lastReply?.signature ?? null, signing_address: lastReply?.signing_address ?? null, kind: lastReply?.kind ?? null, verified_at_the_time: lastReply?.verified ?? null, recovered: verdict?.recovered ?? null, receipt: lastReply?.receipt ?? null, receipt_matches: receiptMatches, bytes_match: bytesMatch, request: show(kept?.request), response: show(kept?.response) },
  });

  // 5. the hardware: our own check of the Intel TDX quote and the NVIDIA GPU evidence, with our own nonce
  // (lib/tee-attest.ts, cached 10 minutes), and whether the reply's signer is a machine that passed
  const model = lastReply?.model ?? "Qwen/Qwen3.8-27B";
  const att = await attestationChecked(model).catch(() => null);
  const signer = lastReply?.signing_address ?? null;
  const machine = att?.candidates.find((c) => c.role === "model" && signer && c.signingAddress.toLowerCase() === signer.toLowerCase()) ?? att?.candidates.find((c) => c.role === "model");
  const gateway = att?.candidates.find((c) => c.role === "gateway");
  const signerOk = !!att && !!signer && signerVerified(att, signer);
  checks.push({
    id: "attestation",
    title: "The enclave's hardware is checked",
    ok: !att || att.error ? null : signer ? signerOk && (gateway?.ok ?? true) : att.ok,
    detail: !att || att.error
      ? `Could not check the hardware right now${att?.error ? ` (${att.error})` : ""}.`
      : `Kibble asked NEAR AI Cloud for ${model}'s attestation with a fresh random nonce and checked it itself: the Intel TDX quote against Intel's collateral, debug mode off, the quote binding the machine's signing key and our nonce, the measured configuration and event log, and NVIDIA's verdict on the GPU. ${machine ? `${machine.checks.filter((c) => c.ok).length} of ${machine.checks.length} checks passed for the machine ${machine.signingAddress}.` : "No model machine was returned."} ${signer ? (signerOk ? "The last reply's signer is that verified machine." : "The last reply's signer is not among the machines that passed right now (machines rotate; the signature check above still holds).") : ""}`,
    data: { model, nonce: att?.nonce ?? null, checked_at: att?.at ?? null, reply_signer: signer, signer_verified: signerOk, machine: machine ?? null, gateway: gateway ?? null, all_machines: att?.candidates.filter((c) => c.role === "model").map((c) => ({ signing_address: c.signingAddress, ok: c.ok, tcb: c.tcb })) ?? [] },
  });

  return NextResponse.json({ pet: { id: pet.id, name: pet.name, species: pet.species, palette: pet.palette, personality_id: pet.personality_id, thoughts: pet.thoughts, level: pet.level }, checks, checked_at: Date.now() }, { headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}
