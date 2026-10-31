"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, PageHero } from "@/components/kibble";
import { tinted } from "@/lib/palette";
import { nearAiVerifyUrl } from "@/lib/near-ai-verify";

type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };
type Result = { pet: { id: string; name: string; species: string; personality_id: string; thoughts: number; level: number }; checks: Check[]; checked_at: number };

const STEPS: Array<{ id: string; label: string; what: string }> = [
  { id: "words", label: "1 · Words", what: "the personality text, read from pets.kibble.near" },
  { id: "prompt", label: "2 · Prompt", what: "sha256(the exact request: model, parameters, messages) = prompt_root on chain" },
  { id: "diary", label: "3 · Diary", what: "sha256(the diary snapshot on NEARFS) = memory_root on chain" },
  { id: "signature", label: "4 · Signature", what: "recover(text, signature) = the enclave's address" },
  { id: "attestation", label: "5 · Attestation", what: "Intel TDX quote and NVIDIA GPU verdict checked with our own nonce; the signer is a verified machine" },
];

const short = (s: unknown, head = 10, tail = 6) => (typeof s === "string" && s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : String(s ?? "—"));

/* The evidence of one check, as labelled facts first and the raw JSON on request. Each check
   has its own few numbers that matter; everything else is one click away. */
function Evidence({ c }: { c: Check }) {
  const [raw, setRaw] = useState(false);
  const d = c.data ?? {};
  let facts: Array<[string, string, boolean?]> = [];
  let block: string | null = null;
  let verifyUrl: string | null = null;
  switch (c.id) {
    case "words":
      facts = [["personality", String(d.personality_id ?? "—")], ["blocks on chain", String(d.blocks ?? 0)]];
      block = typeof d.block === "string" ? d.block : null;
      break;
    case "prompt":
      facts = [["on chain", String(d.on_chain ?? "—"), true], ["computed just now", String(d.computed ?? "—"), true], ["contains the chain block", d.contains_chain_block ? "yes, word for word" : "no"]];
      break;
    case "diary":
      facts = [["on chain", String(d.on_chain ?? "—"), true], ["computed just now", String(d.computed ?? "—"), true], ["committed with the last thought", short(d.committed_with_last_thought)]];
      break;
    case "signature":
      facts = [["model", String(d.model ?? "—")], ["kind", String(d.kind ?? "—")], ["recovered", short(d.recovered, 10, 6)], ["attested signer", short(d.signing_address, 10, 6)]];
      verifyUrl = nearAiVerifyUrl({ chatId: String(d.chat_id ?? ""), model: String(d.model ?? ""), kind: d.kind as string | null, signing_address: d.signing_address as string | null, text: d.text as string | null, signature: d.signature as string | null });
      break;
    case "attestation":
      {
        const m = d.machine as { signingAddress?: string; checks?: Array<{ name: string; ok: boolean; detail?: string }> } | null;
        facts = [["model", String(d.model ?? "—")], ["machine", short(m?.signingAddress, 10, 6)], ["reply signer is this machine", d.signer_verified ? "yes" : "no"], ...(m?.checks ?? []).map((k) => [`${k.ok ? "✓" : "✗"} ${k.name}`, k.detail ?? (k.ok ? "passed" : "failed")] as [string, string])];
      }
      break;
  }
  return (
    <div className="stack" style={{ gap: 10 }}>
      {facts.length > 0 && (
        <div className="pv-facts">
          {facts.map(([k, v, mono]) => (
            <div key={k} className="pv-fact"><span className="pv-fact__k">{k}</span><span className={`pv-fact__v ${mono ? "pv-fact__v--hash" : ""}`}>{v}</span></div>
          ))}
        </div>
      )}
      {block && <pre className="pv-pre pv-pre--block">{block}</pre>}
      {verifyUrl && <a className="pv-toggle" href={verifyUrl} target="_blank" rel="noreferrer">Check this signature on NEAR AI&apos;s Verification Center</a>}
      <button type="button" className="pv-toggle" onClick={() => setRaw(!raw)}>{raw ? "Hide the raw evidence" : "Show the raw evidence"}</button>
      {raw && <pre className="pv-pre">{JSON.stringify(c.data, null, 2)}</pre>}
    </div>
  );
}

export function ProveClient({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(0);
  const run = useCallback(async (petId: string) => {
    if (!/^\d{1,10}$/.test(petId)) { setError("Enter a pet number, like 2"); return; }
    setBusy(true);
    setError(null);
    setResult(null);
    setRevealed(0);
    try {
      const r = await fetch(`/api/pet/${petId}/prove`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not check that pet");
      setResult(d);
      history.replaceState(null, "", `/prove?pet=${petId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check that pet");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { if (initialId) run(initialId); }, [initialId, run]);
  // the checks appear one at a time, like a verifier walking the chain
  useEffect(() => {
    if (!result) return;
    if (revealed >= result.checks.length) return;
    const t = setTimeout(() => setRevealed((n) => n + 1), 420);
    return () => clearTimeout(t);
  }, [result, revealed]);
  const passed = result?.checks.filter((c) => c.ok === true).length ?? 0;
  const pending = result?.checks.filter((c) => c.ok === null).length ?? 0;
  const allIn = result ? revealed >= result.checks.length : false;
  const state = (c: Check) => (c.ok === true ? "ok" : c.ok === false ? "no" : "wait");
  return (
    <main className="pv">
      <PageHero
        eyebrow="The prover"
        tone="lilac"
        title={<>Don&apos;t take our word for it.</>}
        lede={<>Every Kibble thought leaves a trail: the words on the contract, the hash of the prompt and of the diary snapshot, the signature from the enclave, and the attestation of the hardware it ran on. Paste a pet&apos;s number and watch each link checked live. Chats are private, so unless you own the pet, each private text shows as its sha256 and length: what the chain and the signature commit to.</>}
        aside={
          <ol className="pv-steps" aria-label="What is checked">
            {STEPS.map((s) => {
              const c = result?.checks.find((x) => x.id === s.id);
              const shown = c && result && result.checks.indexOf(c) < revealed;
              return (
                <li key={s.id} className={`pv-step ${shown && c ? `pv-step--${state(c)}` : ""}`}>
                  <span className="pv-step__dot" aria-hidden="true">{shown && c ? (c.ok === true ? "✓" : c.ok === false ? "✕" : "…") : ""}</span>
                  <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                    <span style={{ fontWeight: 800 }}>{s.label}</span>
                    <span className="small muted num pv-step__what">{s.what}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        }
      >
        <form className="row pv-form" onSubmit={(e) => { e.preventDefault(); run(id); }}>
          <label className="stack pv-field" style={{ gap: 4 }}>
            <span className="label muted">Pet number</span>
            <input id="pv-id" className="input" inputMode="numeric" placeholder="like 2" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} />
          </label>
          <Button type="submit" disabled={busy}>{busy ? "Checking" : "Check"}</Button>
          <Button variant="secondary" onClick={() => { setId("2"); run("2"); }} disabled={busy}>Try Pickle</Button>
        </form>
        <div className="row" style={{ gap: 8 }}>
          <Badge tone="private">anyone, no sign-in</Badge>
          <Badge tone="neutral">about four seconds</Badge>
          <Badge tone="neutral">raw JSON at /api/pet/ID/prove</Badge>
        </div>
        {error && <span className="small" style={{ color: "var(--coral)" }}>{error}</span>}
      </PageHero>

      {result && (
        <section className="stack" style={{ gap: 14 }}>
          <div className={`pv-subject ${allIn && passed === result.checks.length ? "pv-subject--sealed" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={tinted(`/pets/${result.pet.species}-fed.webp`, result.pet.species, (result.pet as { palette?: string }).palette)} alt="" width={112} height={112} className="pv-subject__img" />
            <div className="stack" style={{ gap: 4, minWidth: 0 }}>
              <span className="label muted">Pet #{result.pet.id} · {result.pet.personality_id} · level {result.pet.level} · {result.pet.species}</span>
              <h2 className="display-md">{result.pet.name}, {result.pet.thoughts} {result.pet.thoughts === 1 ? "thought" : "thoughts"} so far</h2>
              <span className="small muted">Checked {new Date(result.checked_at).toUTCString().slice(5, 25)} UTC against pets.kibble.near and NEAR AI Cloud, just now. Press Check to run it again.</span>
            </div>
            <div className="pv-subject__seal">
              {allIn ? (
                <span className={`pv-seal pv-seal--${passed === result.checks.length ? "ok" : pending ? "wait" : "no"}`} aria-label={`${passed} of ${result.checks.length} checks hold`}><b>{passed}/{result.checks.length}</b><span>{passed === result.checks.length ? "every link holds" : pending ? "waiting on a thought" : "a link failed"}</span></span>
              ) : (
                <span className="pv-seal pv-seal--wait pv-seal--counting" aria-live="polite"><b>{revealed}/{result.checks.length}</b><span>checking</span></span>
              )}
            </div>
          </div>

          <ol className="pv-checks">
            {result.checks.slice(0, revealed).map((c, i) => (
              <li key={c.id} className={`pv-check pv-check--${state(c)}`} style={{ animationDelay: `${i * 60}ms` }}>
                <div className="pv-check__head">
                  <span className="pv-check__n" aria-hidden="true">{i + 1}</span>
                  <span className="title pv-check__title">{c.title}</span>
                  <Badge tone={c.ok === true ? "money" : c.ok === false ? "warn" : "rare"}>{c.ok === true ? "holds" : c.ok === false ? "fails" : "waiting"}</Badge>
                </div>
                <span className="body muted">{c.detail}</span>
                {c.data && <Evidence c={c} />}
              </li>
            ))}
          </ol>

          {allIn && (
            <div className="row small muted pv-links">
              <span>Raw: <a href={`/api/pet/${result.pet.id}/prove`}>/api/pet/{result.pet.id}/prove</a></span>
              <span>Diary hash alone: <a href={`/api/pet/${result.pet.id}/verify`}>/api/pet/{result.pet.id}/verify</a></span>
              <span>Contract: <a href="https://nearblocks.io/address/pets.kibble.near" target="_blank" rel="noreferrer">pets.kibble.near</a></span>
              <span><a href={`/pet/${result.pet.id}`}>Visit {result.pet.name}</a></span>
            </div>
          )}
        </section>
      )}

      <section className="pv-how">
        {[
          ["What this proves", "That the reply you read was signed, over exactly these words, by the key NEAR AI Cloud attests for that model's enclave, and that the pet's record is the one the contract holds a hash of."],
          ["What it does not", "That the enclave's hardware is what Intel and NVIDIA say it is. The prover shows the quote; verifying it against Intel's root is NEAR AI Cloud's verifier's job."],
          ["Do it yourself", "Every number comes from a public endpoint: the contract's views, /api/pet/ID/prove and /verify, and the diary snapshot at /api/nearfs/CID. The signature check is in kibble-kit, on GitHub."],
        ].map(([t, b]) => (
          <div key={t} className="card stack" style={{ gap: 6 }}>
            <span className="title">{t}</span>
            <span className="small muted">{b}</span>
          </div>
        ))}
      </section>
    </main>
  );
}
