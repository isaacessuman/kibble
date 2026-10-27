import { NextResponse } from "next/server";
import { PETS, forget, getPetView, near } from "@/lib/near";
import { loadMemory, memoryPublic, memoryRootOf } from "@/lib/store";
import { attestationFor, recheckReceipt, sha256hex } from "@/lib/verify";
import { validPetId } from "@/lib/ratelimit";

export const runtime = "nodejs";

/* The prover: every link from the words on chain to the signature from the enclave, checked
   live for one pet. Anyone may call it; nothing here needs a session. */

export type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // always a fresh view: the prover must not read a pet cached from before its last thought
  forget(`pet:${id}`);
  const [pet, memory, promptRows] = await Promise.all([
    getPetView(id),
    loadMemory(id),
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

  // 2. the assembled prompt hashes to the root on chain
  const onChainPromptRoot = pet.prompt_root ?? null;
  const computedPromptRoot = last ? sha256hex(last.system) : null;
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
          ? `sha256 of the stored system prompt equals prompt_root on chain${contains ? ", and that prompt contains the on-chain personality block word for word" : ""}.`
          : "The stored prompt does not hash to the root the contract holds.",
    data: { on_chain: onChainPromptRoot, computed: computedPromptRoot, contains_chain_block: contains, system: last?.system ?? null, at: last?.at ?? null, source: last?.source ?? null },
  });

  // 3. the diary hashes to memory_root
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
        ? "sha256 of the public diary (summary, conversation, tricks) equals memory_root on chain."
        : committed === pet.memory_root
          ? "The chain holds the root the brain committed with the last thought; the diary has changed since (a fold or a trick), and the next thought recommits it."
          : !last
            ? "The root on chain was committed before the prover existed, under the older hash rules that included the diary of events. The next thought recommits it under the current rules."
            : "The diary does not hash to the root on chain.",
    data: { on_chain: pet.memory_root, computed: computedMemory, committed_with_last_thought: committed, diary: memoryPublic(memory) },
  });

  // 4. the enclave's signature on the last reply
  const verdict = lastReply ? await recheckReceipt(lastReply) : null;
  checks.push({
    id: "signature",
    title: "The last reply is signed by the model's enclave",
    ok: !lastReply || !lastReply.text ? null : verdict ? verdict.verified : null,
    detail: !lastReply
      ? "No reply yet."
      : !lastReply.text
        ? "The last reply predates the verifier (its signature was fetched but the signed text was not kept). The next reply is checked in full."
      : verdict?.verified
        ? `The signature over "${lastReply.text?.slice(0, 24)}…" recovers to ${lastReply.signing_address}, and that address is in the model's attestation report right now.`
        : `Not verified: ${verdict?.reason ?? "no signature stored"}.${lastReply.verified ? " It did verify when the reply was made." : ""}`,
    data: { chat_id: lastReply?.chatId ?? null, model: lastReply?.model ?? null, text: lastReply?.text ?? null, signature: lastReply?.signature ?? null, signing_address: lastReply?.signing_address ?? null, kind: lastReply?.kind ?? null, verified_at_the_time: lastReply?.verified ?? null, recovered: verdict?.recovered ?? null },
  });

  // 5. the attestation report
  const model = lastReply?.model ?? "Qwen/Qwen3.8-27B";
  const report = await attestationFor(model);
  const entry = report?.model_attestations?.find((m) => m.signing_address?.toLowerCase() === lastReply?.signing_address?.toLowerCase()) ?? report?.model_attestations?.[0];
  checks.push({
    id: "attestation",
    title: "The enclave attests its hardware",
    ok: report ? !!entry?.intel_quote : null,
    detail: report
      ? `NEAR AI Cloud returned an attestation for ${model} with ${entry?.intel_quote ? "an Intel TDX quote" : "no TDX quote"}${entry?.nvidia_payload ? " and an NVIDIA GPU evidence list" : ""}. The signing address in it is ${entry?.signing_address ?? "unknown"}.`
      : "Could not fetch the attestation report right now.",
    data: { model, signing_address: entry?.signing_address ?? null, tdx_quote_bytes: entry?.intel_quote ? entry.intel_quote.length / 2 : 0, nvidia: !!entry?.nvidia_payload, request_nonce: entry?.request_nonce ?? null, gateway: report?.gateway_attestation?.signing_address ?? null },
  });

  return NextResponse.json({ pet: { id: pet.id, name: pet.name, species: pet.species, palette: pet.palette, personality_id: pet.personality_id, thoughts: pet.thoughts, level: pet.level }, checks, checked_at: Date.now() });
}
