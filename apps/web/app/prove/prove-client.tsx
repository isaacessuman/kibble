"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, PageHero } from "@/components/kibble";

type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };
type Result = { pet: { id: string; name: string; species: string; personality_id: string; thoughts: number; level: number }; checks: Check[]; checked_at: number };

const STEPS: Array<{ id: string; label: string; what: string }> = [
  { id: "words", label: "1 · Words", what: "The personality text, read from pets.kibble.near" },
  { id: "prompt", label: "2 · Prompt", what: "sha256(system prompt) = prompt_root on chain" },
  { id: "diary", label: "3 · Diary", what: "sha256(diary) = memory_root on chain" },
  { id: "signature", label: "4 · Signature", what: "EIP-191 recover(text, signature) = the enclave's address" },
  { id: "attestation", label: "5 · Attestation", what: "That address sits inside an Intel TDX quote" },
];

export function ProveClient({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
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
  return (
    <main className="pv">
      <PageHero
        eyebrow="The prover"
        tone="lilac"
        title={<>Don&apos;t take our word for it.</>}
        lede={<>Every Kibble thought leaves a trail: the words on the contract, the hash of the prompt and of the diary, the signature from the enclave, and the attestation of the hardware it ran on. Paste a pet&apos;s number and watch each link checked live.</>}
        aside={
          <ol className="pv-steps" aria-label="What is checked">
            {STEPS.map((s) => {
              const c = result?.checks.find((x) => x.id === s.id);
              const shown = c && result && result.checks.indexOf(c) < revealed;
              return (
                <li key={s.id} className={`pv-step ${shown ? (c.ok === true ? "pv-step--ok" : c.ok === false ? "pv-step--no" : "pv-step--wait") : ""}`}>
                  <span className="pv-step__dot" aria-hidden="true">{shown ? (c.ok === true ? "✓" : c.ok === false ? "✕" : "…") : ""}</span>
                  <span className="stack" style={{ gap: 2 }}>
                    <span style={{ fontWeight: 800 }}>{s.label}</span>
                    <span className="small muted num">{s.what}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        }
      >
        <form className="row pv-form" onSubmit={(e) => { e.preventDefault(); run(id); }}>
          <label htmlFor="pv-id" className="sr-only">Pet number</label>
          <input id="pv-id" className="input" inputMode="numeric" placeholder="Pet number, like 2" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} style={{ maxWidth: 220 }} />
          <Button type="submit" disabled={busy}>{busy ? "Checking" : "Check"}</Button>
          <Button variant="secondary" onClick={() => { setId("2"); run("2"); }} disabled={busy}>Try Pickle</Button>
        </form>
        {error && <span className="small" style={{ color: "var(--coral)" }}>{error}</span>}
      </PageHero>

      {result && (
        <section className="stack" style={{ gap: 14, paddingBottom: 64 }}>
          <div className={`card pv-subject ${allIn && passed === result.checks.length ? "pv-subject--sealed" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/pets/${result.pet.species}-fed.webp`} alt="" width={96} height={96} style={{ borderRadius: "var(--radius-md)", background: "var(--cream-000)" }} />
            <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
              <span className="label muted">Pet #{result.pet.id} · {result.pet.personality_id} · level {result.pet.level}</span>
              <h2 className="display-md">{result.pet.name}, {result.pet.thoughts} {result.pet.thoughts === 1 ? "thought" : "thoughts"} so far</h2>
              <span className="small muted">Checked {new Date(result.checked_at).toUTCString().slice(5, 25)} UTC, against the contract and NEAR AI Cloud, just now.</span>
            </div>
            {allIn && <span className={`pv-seal ${passed === result.checks.length ? "pv-seal--ok" : pending ? "pv-seal--wait" : "pv-seal--no"}`} aria-label={`${passed} of ${result.checks.length} checks hold`}><b>{passed}/{result.checks.length}</b><span>{passed === result.checks.length ? "every link holds" : pending ? "waiting on a thought" : "a link failed"}</span></span>}
          </div>
          {result.checks.slice(0, revealed).map((c, i) => (
            <article key={c.id} className={`card pv-check pv-check--${c.ok === true ? "ok" : c.ok === false ? "no" : "wait"}`} style={{ animationDelay: `${i * 60}ms` }}>
              <div className="row" style={{ justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
                <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                  <span className="title"><span className="pv-check__n">{STEPS.findIndex((s) => s.id === c.id) + 1}</span>{c.title}</span>
                  <span className="body muted">{c.detail}</span>
                </div>
                <Badge tone={c.ok === true ? "private" : c.ok === false ? "warn" : "neutral"}>{c.ok === true ? "holds" : c.ok === false ? "fails" : "waiting"}</Badge>
              </div>
              {c.data && (
                <div className="stack" style={{ gap: 8 }}>
                  <button type="button" className="small" style={{ alignSelf: "flex-start", background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)", padding: 0 }} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Hide the evidence" : "Show the evidence"}</button>
                  {open === c.id && <pre className="pv-pre">{JSON.stringify(c.data, null, 2)}</pre>}
                </div>
              )}
            </article>
          ))}
          {allIn && (
            <div className="row small muted" style={{ gap: 14, flexWrap: "wrap" }}>
              <span>Raw: <a href={`/api/pet/${result.pet.id}/prove`}>/api/pet/{result.pet.id}/prove</a></span>
              <span>Diary hash: <a href={`/api/pet/${result.pet.id}/verify`}>/api/pet/{result.pet.id}/verify</a></span>
              <span>Contract: <a href="https://nearblocks.io/address/pets.kibble.near" target="_blank" rel="noreferrer">pets.kibble.near</a></span>
              <span><a href={`/pet/${result.pet.id}`}>Visit {result.pet.name}</a></span>
            </div>
          )}
        </section>
      )}
      {!result && !busy && (
        <section className="grid pv-how" style={{ paddingBottom: 64 }}>
          {[
            ["What this proves", "That the reply you read was produced by the attested model inside a TEE from exactly these words, and that the pet's record is the one the contract holds a hash of."],
            ["What it does not", "That the enclave's hardware is what Intel and NVIDIA say it is. The prover shows the quote; verifying it against Intel's root is NEAR AI Cloud's verifier's job, linked below."],
            ["Do it yourself", "Every number comes from a public endpoint: the contract's views, /api/pet/ID/prove and /verify. The signature check is 40 lines in lib/verify.ts."],
          ].map(([t, b]) => (
            <div key={t} className="card stack" style={{ gap: 6 }}>
              <span className="title">{t}</span>
              <span className="small muted">{b}</span>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
