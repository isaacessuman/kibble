import { NextResponse } from "next/server";
import { PETS, forget, getPetView, near } from "@/lib/near";
import { loadMemory, memoryForOwner, memoryPublic, memoryRootOf } from "@/lib/store";
import { recheckReceipt, sha256hex } from "@/lib/verify";
import { attestationChecked, signerVerified } from "@/lib/attestation";
import { checkMessages, checkSnapshot } from "kibble-kit";
import { fetchSnapshotFrom, snapshotUrl } from "@/lib/nearfs";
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

/** "just now" only when it was: the hardware check is shared for 10 minutes. */
const ageText = (at: number | null | undefined) => { if (!at) return ""; const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

export type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) return NextResponse.json({ error: "Bad pet id" }, { status: 400 });
  // the heaviest public check (a fresh chain read, NEARFS, and the enclave's attestation): a few a minute each
  // an unknown number costs a chain view, not one of the caller's checks
  const exists = await getPetView(id).catch(() => undefined);
  if (exists === null) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  try {
    await rateLimit("prove", callerIp(req), 20, 10 * 60 * 1000);
  } catch (e) {
    const busy = e instanceof Error && /slow|limit|many/i.test(e.message);
    return NextResponse.json({ error: busy ? "Slow down: try again in a few minutes" : "The prover's counter is out of reach; try again in a moment" }, { status: busy ? 429 : 503, headers: { "Cache-Control": "no-store" } });
  }
  const session = await requireOwner(req.headers.get("authorization")?.replace(/^Bearer\s+/i, ""), id).catch(() => null);
  const owner = !!session;
  // a private text, as the owner sees it or as everyone else does
  // (the last thought, if it was the previous owner's, stays sealed for the new one too)
  let mine = owner;
  const show = (t: string | null | undefined) => (mine ? (t ?? null) : sealed(t));
  // always a fresh view: the prover must not read a pet cached from before its last thought
  forget(`pet:${id}`);
  const [pet, memory, promptRows] = await Promise.all([
    // the chain out of reach is "try again", not a crash
    getPetView(id).catch(() => undefined),
    // the owner's view records a sale the diary hasn't seen yet first (memoryForOwner)
    (session ? memoryForOwner(id, session.accountId) : loadMemory(id)).then((m) => { if (m.ownerSince && (m.lastPrompt?.at ?? 0) < m.ownerSince) mine = false; return m; }),
    (near().view(PETS, "prompts", {}) as Promise<Array<[string, string]>>).catch(() => null),
  ]);
  if (pet === undefined) return NextResponse.json({ error: "The chain is out of reach just now; try again in a minute" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!pet) return NextResponse.json({ error: "No such pet" }, { status: 404 });
  // a failed read is "can't check now", never "the contract has none"
  const prompts: Record<string, string> = Object.fromEntries(promptRows ?? []);
  // the model the contract names for this pet's level (lib/pets.ts THOUGHT_TIERS: small to 4, medium 5–9, large 10+)
  const tier = pet.level >= 10 ? "large" : pet.level >= 5 ? "medium" : "small";
  const tierModel = prompts[`model:${tier}`] ?? null;
  const last = memory.lastPrompt;
  const lastReply = memory.messages.slice().reverse().find((m) => m.role === "assistant" && m.chatId);
  const checks: Check[] = [];

  // 1. the words on chain
  const personality = prompts[pet.personality_id];
  checks.push({
    id: "words",
    title: "The words it thinks with are on chain",
    ok: personality ? true : null,
    detail: promptRows === null
      ? "The contract's prompt blocks couldn't be read just now; try again in a moment."
      : personality
        ? `pets.kibble.near holds ${promptRows.length} prompt blocks. ${pet.name} is ${pet.personality_id}, and that block is below, exactly as the contract returns it.${tierModel ? ` At level ${pet.level} the contract names ${tierModel} as its model.` : ""}`
        : "The contract has no prompt block for this personality.",
    data: { personality_id: pet.personality_id, block: personality ?? null, blocks: promptRows?.length ?? null, tier, model_on_chain: tierModel },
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
      ? `${pet.name} has no charged thought on record yet, so there is no prompt to check. Talk to it and come back.`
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
    const got = await fetchSnapshotFrom(pet.memory_cid);
    const bytes = got?.bytes ?? null;
    const snap = bytes ? checkSnapshot(bytes, pet.memory_root) : null;
    const record = (await near().view(PETS, "memory_snapshot_of", { pet_id: id }).catch(() => undefined)) as { prev_root?: string | null } | null | undefined;
    // undefined: the contract couldn't be read, so the link is unknown rather than broken
    const linked = snap?.ok && record !== undefined ? (snap.snapshot.prev_root ?? null) === (record?.prev_root ?? null) : null;
    const where = got?.source === "gateway" ? `on the NEARFS gateway (${snapshotUrl(pet.memory_cid)})` : got?.source === "chain" ? `in the NEAR transaction that stored it (${got.tx})` : "";
    // the conversation is not published, only its hash: the diary this app holds must hash to it
    const talk = snap?.ok ? checkMessages(snap.snapshot, memory) : null;
    checks.push({
      id: "diary",
      title: "The diary snapshot hashes to memory_root on chain",
      ok: !bytes || got?.source === "pending" ? null : !snap?.ok ? false : linked,
      detail: !bytes
        ? `The snapshot ${pet.memory_cid} couldn't be read from NEARFS or from its transaction right now; try again in a minute.`
        : got?.source === "pending"
          ? "The last snapshot isn't published yet (its upload is queued), so nobody but Kibble can read those bytes; the next hourly pass sends it."
          : !snap?.ok
            ? `The snapshot does not check out: ${snap?.reason}.`
            : linked === null
              ? `The snapshot ${where} hashes to memory_root on chain; the contract's record of the root before it couldn't be read just now.`
              : linked
                ? `sha256 of the snapshot ${where} (diary events and tricks in plain text, ${(snap.snapshot as { summary?: string }).summary ? "and, in this older snapshot from before 1 Nov, the summary too (shown here only to the owner); the conversation only by its hash" : "the summary and the conversation only by their hashes"}) equals memory_root on chain, its CID is the one the contract built from that root, and it links to the root before it (${snap.snapshot.prev_root ? snap.snapshot.prev_root.slice(0, 12) + "…" : "the first"}).${talk ? ` The ${snap.snapshot.message_count} turns this app holds hash to its messages_root.` : " The conversation has changed since (a fold or a newer turn); the next thought commits it."}`
                : "The snapshot hashes to the root, but its prev_root is not the one the contract recorded.",
      data: { on_chain: pet.memory_root, computed: snap?.ok ? pet.memory_root : null, source: got?.source ?? null, tx: got?.tx ?? null, tx_signer: got?.signer ?? null, cid: pet.memory_cid, url: snapshotUrl(pet.memory_cid), from_chain: `/api/nearfs/${pet.memory_cid}`, prev_root: snap?.ok ? snap.snapshot.prev_root : null, chain_prev_root: record?.prev_root ?? null, messages_match: talk, snapshot: snap?.ok ? (mine || !(snap.snapshot as { summary?: string }).summary ? snap.snapshot : { ...snap.snapshot, summary: sealed((snap.snapshot as { summary?: string }).summary) }) : null },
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
      data: { on_chain: pet.memory_root, computed: computedMemory, committed_with_last_thought: committed, diary: mine ? memoryPublic(memory) : { town: publicTurns(memory.messages).map((m) => ({ role: m.role, content: m.content, at: m.at })) } },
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
  // the report could not be fetched (NEAR AI down, or a cached miss): can't check, which is not a failure
  const reportMissing = !!verdict && !verdict.verified && /could not fetch/i.test(verdict.reason ?? "");
  // the signer is no longer in today's report: for a reply that verified when it was made, that is the
  // enclave machine rotating since, which can't be re-checked now; for one that didn't, it is a failure
  const rotated = !!verdict && !verdict.verified && /not in the model's attestation report/i.test(verdict.reason ?? "") && lastReply?.verified === true;
  // the prompt and diary checks describe the last charged thought; is the last reply that same thought?
  const sameThought = last?.chatId && lastReply?.chatId ? last.chatId === lastReply.chatId : null;
  const modelMatches = tierModel && lastReply?.model ? lastReply.model === tierModel : null;
  // the contract's own check of that signature, made when it charged the thought (pets, 4 Nov): null on older code
  const onChain = (await near().view(PETS, "thought_check_of", { pet_id: id }).catch(() => null)) as { chat_id: string; model: string; signer: string; registered: boolean; at: string } | null;
  const chainChecked = onChain && lastReply?.chatId === onChain.chat_id ? onChain : null;
  // the key's record in the contract's history (4 Nov): when it was announced, from when it counts, and the
  // published attestation report anyone can re-check (scripts/check-evidence.mts); null on older code
  const keyRecord = chainChecked
    ? (((await near().view(PETS, "enclave_keys", { model: chainChecked.model }).catch(() => [])) as Array<{ address: string; evidence_cid: string; evidence_tx: string; active_from: string; retired_at: string | null }>).find((k) => k.address === chainChecked.signer) ?? null)
    : null;
  const chainLine = chainChecked
    ? ` pets.kibble.near checked this same signature itself when it charged the thought: it rebuilt the signed text from the request hash it records, and the key it recovered, ${chainChecked.signer}, is ${chainChecked.registered ? "one registered for the model from its attestation" : "not one registered for the model yet"}.${keyRecord ? ` That key's attestation report is published on NEARFS (${keyRecord.evidence_cid}), so anyone can re-run the hardware checks on it.` : ""}`
    : "";
  checks.push({
    id: "signature",
    title: "The last reply is signed by the model's enclave",
    ok: !lastReply || !lastReply.text || reportMissing || rotated ? null : verdict ? verdict.verified && bytesMatch !== false && receiptMatches !== false : null,
    detail: !lastReply
      ? "No reply yet."
      : !lastReply.text
        ? lastReply.signature ? "The last reply's signed text wasn't kept, so it can't be checked again; the next reply is checked in full." : "The last reply carried no enclave signature, so it was free: nothing was charged and no root was committed for it."
      : reportMissing
        ? "NEAR AI's attestation report couldn't be fetched just now, so the signer can't be checked; try again in a minute."
      : rotated
        ? `The signature recovers to ${lastReply.signing_address}, which was in the model's attestation report when the reply was made and verified then; that machine has since rotated out of today's report, so it can't be re-checked against it now.`
      : verdict?.verified && bytesMatch !== false && receiptMatches !== false
        ? `The signature over the model and the hashes of the exact request and reply recovers to ${lastReply.signing_address}, and that address is in the model's attestation report Kibble fetched within the last hour.${chainLine}${bytesMatch ? " The signed text is the model and the sha256 of the request and response bytes kept for this reply." : ""}${receiptMatches ? " Its sha256 is the receipt Kibble recorded for the charge." : ""}${lastReply.verified === false ? " When it was made this reply couldn't be proven, so it was free." : ""}${sameThought === false ? " It is a newer reply than the charged thought checked above." : ""}${modelMatches === false ? ` It was made by ${lastReply.model}, not the ${tierModel} the contract names for this level now.` : ""}`
        : verdict?.verified && bytesMatch === false
          ? "The signature is the enclave's, but the signed text is not the hash of the request and response bytes kept for this reply."
        : verdict?.verified && receiptMatches === false
          ? "The signature is the enclave's, but its sha256 is not the receipt Kibble recorded for the charge."
        : `Not verified: ${verdict?.reason ?? "no signature stored"}.${lastReply.verified ? " It did verify when the reply was made." : ""}`,
    data: { chat_id: lastReply?.chatId ?? null, model: lastReply?.model ?? null, text: lastReply?.text ?? null, signature: lastReply?.signature ?? null, signing_address: lastReply?.signing_address ?? null, kind: lastReply?.kind ?? null, verified_at_the_time: lastReply?.verified ?? null, recovered: verdict?.recovered ?? null, receipt: lastReply?.receipt ?? null, receipt_matches: receiptMatches, bytes_match: bytesMatch, request: show(kept?.request), response: show(kept?.response), same_thought_as_prompt: sameThought, model_on_chain: tierModel, model_matches: modelMatches, checked_on_chain: chainChecked, key_record: keyRecord },
  });

  // 5. the hardware: our own check of the Intel TDX quote and the NVIDIA GPU evidence, with our own nonce
  // (lib/tee-attest.ts, cached 10 minutes), and whether the reply's signer is a machine that passed
  const model = lastReply?.model ?? tierModel ?? "Qwen/Qwen3.8-27B";
  // a cold check (Intel, NVIDIA, NEAR AI) can take a minute; past 22 s the page shows "could not check right now"
  // instead of the host cutting the whole request off, and the check carries on to fill the cache (12 Nov)
  const att = await Promise.race([attestationChecked(model), new Promise<null>((r) => setTimeout(() => r(null), 22_000))]).catch(() => null);
  const signer = lastReply?.signing_address ?? null;
  const machine = att?.candidates.find((c) => c.role === "model" && signer && c.signingAddress.toLowerCase() === signer.toLowerCase()) ?? att?.candidates.find((c) => c.role === "model");
  const gateway = att?.candidates.find((c) => c.role === "gateway");
  const signerOk = !!att && !!signer && signerVerified(att, signer);
  checks.push({
    id: "attestation",
    title: "The enclave's hardware is checked",
    // a signer that has rotated out isn't a failure of this reply: amber, with the reason
    ok: !att || att.error ? null : signer ? (signerOk ? gateway?.ok ?? true : null) : att.ok,
    detail: !att || att.error
      ? `Could not check the hardware right now${att?.error ? ` (${att.error})` : ""}.`
      : `Kibble asked NEAR AI Cloud for ${model}'s attestation with its own random nonce ${ageText(att.at)} and checked it itself: the Intel TDX quote against Intel's root and collateral, debug mode off, the quote binding the machine's signing key and our nonce, the measured configuration and event log, and NVIDIA's verdict on the GPUs (fetched from NVIDIA over TLS). That proves a genuine Intel TDX machine with real GPUs; it does not compare the software it runs with a known-good build. ${machine ? `${machine.checks.filter((c) => c.ok).length} of ${machine.checks.length} checks passed for the machine ${machine.signingAddress}.` : "No model machine was returned."} ${signer ? (signerOk ? "The last reply's signer is that verified machine." : "The last reply's signer is not among the machines that passed right now (machines rotate; the signature check above still holds).") : ""}`,
    data: { model, nonce: att?.nonce ?? null, checked_at: att?.at ?? null, reply_signer: signer, signer_verified: signerOk, machine: machine ?? null, gateway: gateway ?? null, all_machines: att?.candidates.filter((c) => c.role === "model").map((c) => ({ signing_address: c.signingAddress, ok: c.ok, tcb: c.tcb })) ?? [] },
  });

  return NextResponse.json({ pet: { id: pet.id, name: pet.name, species: pet.species, palette: pet.palette, personality_id: pet.personality_id, thoughts: pet.thoughts, level: pet.level }, checks, viewer_is_owner: mine, checked_at: Date.now() }, { headers: session
    ? { "Cache-Control": "private, no-store", Vary: "Authorization" }
    // anyone's view holds no private text: the CDN keeps it 30 s, so a crowd of checks costs one run (5 Nov scan: 4-5 s each)
    : { "Cache-Control": "public, max-age=0, must-revalidate", "Netlify-CDN-Cache-Control": "public, s-maxage=30, stale-while-revalidate=60", Vary: "Authorization" } });
}
