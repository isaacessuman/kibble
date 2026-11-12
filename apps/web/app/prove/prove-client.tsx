"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/kibble";
import { tinted } from "@/lib/palette";
import { nearAiVerifyUrl } from "@/lib/near-ai-verify";
import { accountToken, cachedToken, guestOwnerToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";
import { chainView } from "@/lib/duel-proof-check";
import { BrowserCheck } from "./browser-check";

/* The Prover (design: header A, start C with A's pet picker, result A, evidence B with A's side by side and
   C's run-it-yourself; Isaac 3 Nov). One home for every proof the code can make: a pet's thought, a duel's
   verdict, a market's seal, the contracts' builds. Everything shown comes from public endpoints; the owner's
   sign-in, if this browser holds one, is sent so the owner sees their own words instead of hashes. */

type Check = { id: string; title: string; ok: boolean | null; detail: string; data?: Record<string, unknown> };
type Result = { pet: { id: string; name: string; species: string; palette?: string; personality_id: string; thoughts: number; level: number }; checks: Check[]; checked_at: number };
export type PickPet = { id: string; name: string; species: string; palette?: string };
type Tab = "pet" | "duel" | "market" | "contracts";

const ORIGIN = "https://playkibble.com";
const LINKS: Array<{ id: string; label: string; icon: string; plain: string }> = [
  { id: "words", label: "The words", icon: "💬", plain: "its personality words are on the contract" },
  { id: "prompt", label: "The prompt", icon: "📜", plain: "its last prompt matches the hash on chain" },
  { id: "diary", label: "The diary", icon: "📖", plain: "its diary matches the hash on chain" },
  { id: "signature", label: "The signature", icon: "✒️", plain: "the enclave signed its last reply" },
  { id: "attestation", label: "The hardware", icon: "🔲", plain: "the enclave is a genuine TDX machine with GPUs" },
];
const TILES: Array<{ id: Tab; title: string; icon: string; line: string; tone: string }> = [
  { id: "pet", title: "A pet's thought", icon: "💭", line: "Its words, prompt, diary, signature and hardware.", tone: "lilac" },
  { id: "duel", title: "A duel's verdict", icon: "⚔️", line: "The riddle drawn on chain and every judge's signature.", tone: "gold" },
  { id: "market", title: "A market's seal", icon: "🔏", line: "The riddle sealed before anyone could trade.", tone: "mint" },
  { id: "contracts", title: "The contracts", icon: "🧱", line: "The code on chain is the published build.", tone: "coral" },
];
const short = (s: unknown, head = 10, tail = 6) => (typeof s === "string" && s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : String(s ?? "—"));
const state = (ok: boolean | null | undefined) => (ok === true ? "ok" : ok === false ? "no" : "wait");
const word = (ok: boolean | null | undefined) => (ok === true ? "holds" : ok === false ? "fails" : "can't check now");
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const sha256 = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((x) => x.toString(16).padStart(2, "0")).join("");

/** Two hashes side by side in chunks of eight; chunks that match are lit (evidence A). */
function Compare({ a, b, la, lb }: { a: string; b: string; la: string; lb: string }) {
  const ca = a.match(/.{1,8}/g) ?? [], cb = b.match(/.{1,8}/g) ?? [];
  return (
    <div className="pv-cmp">
      <div className="pv-cmp__side"><span className="pv-k">{la}</span><code>{ca.map((c, i) => <span key={i} className={c === cb[i] ? "is-same" : "is-diff"}>{c}</span>)}</code></div>
      <span className="pv-cmp__eq" aria-label={a === b ? "equal" : "not equal"}>{a === b ? "=" : "≠"}</span>
      <div className="pv-cmp__side"><span className="pv-k">{lb}</span><code>{cb.map((c, i) => <span key={i} className={c === ca[i] ? "is-same" : "is-diff"}>{c}</span>)}</code></div>
    </div>
  );
}

/** What to run outside this page to repeat a check (evidence C). Every command reads public endpoints. */
function commands(c: Check, petId: string): Array<{ label: string; code: string }> {
  const d = c.data ?? {};
  const rpc = (method: string, args: string) => `curl -s https://rpc.mainnet.fastnear.com -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"query","params":{"request_type":"call_function","finality":"final","account_id":"pets.kibble.near","method_name":"${method}","args_base64":"'$(printf '${args}' | base64)'"}}' | jq -r '.result.result | implode'`;
  const api = `curl -s ${ORIGIN}/api/pet/${petId}/prove | jq '.checks[] | select(.id=="${c.id}")'`;
  switch (c.id) {
    case "words": return [{ label: "The blocks, straight from the contract", code: rpc("prompts", "{}") }, { label: "This check, as JSON", code: api }];
    case "diary": return [
      { label: "The root on chain", code: `${rpc("get_pet", `{"pet_id":"${petId}"}`)} | jq -r .memory_root` },
      { label: "Hash the snapshot yourself", code: `curl -s ${ORIGIN}${String(d.from_chain ?? `/api/nearfs/${d.cid}`)} | shasum -a 256` },
      ...(d.tx ? [{ label: "The transaction that stored it", code: `curl -s https://rpc.mainnet.fastnear.com -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"EXPERIMENTAL_tx_status","params":{"tx_hash":"${d.tx}","sender_account_id":"${d.tx_signer ?? "kibble.near"}","wait_until":"FINAL"}}' | jq '.result.transaction.actions'` }] : []),
    ];
    case "prompt": return [{ label: "The root on chain", code: `${rpc("get_pet", `{"pet_id":"${petId}"}`)} | jq -r .prompt_root` }, { label: "This check, as JSON (the request text is the owner's)", code: api }];
    case "signature": return [{ label: "This check, as JSON", code: api }, { label: "Re-check the enclave keys' published hardware evidence (Node 22, no NEAR AI key)", code: `cd apps/web && node --experimental-strip-types scripts/check-evidence.mts "${String(d.model ?? "Qwen/Qwen3.8-27B")}"` }, { label: "In JavaScript (ethers v6): recover the signer", code: `import { verifyMessage } from "ethers";\nconst c = (await (await fetch("${ORIGIN}/api/pet/${petId}/prove")).json()).checks.find((x) => x.id === "signature").data;\nconsole.log(verifyMessage(c.text, c.signature), "should be", c.signing_address);` }];
    default: return [{ label: "This check, as JSON", code: api }, { label: "The attestation code, on GitHub", code: "apps/web/lib/tee-attest.ts and apps/web/scripts/attest.mts (needs a NEAR AI API key)" }];
  }
}

function Evidence({ c, petId }: { c: Check; petId: string }) {
  const [view, setView] = useState<"plain" | "math" | "run">("plain");
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const d = c.data ?? {};
  const link = LINKS.find((l) => l.id === c.id)!;
  let facts: Array<[string, string]> = [];
  let cmp: { a: string; b: string; la: string; lb: string } | null = null;
  let verifyUrl: string | null = null;
  switch (c.id) {
    case "words": facts = [["personality", String(d.personality_id ?? "—")], ["blocks on chain", String(d.blocks ?? "—")], ["model for its level", String(d.model_on_chain ?? "—")]]; break;
    case "prompt":
      facts = [["contains the chain block", d.contains_chain_block ? "yes, word for word" : "no"]];
      if (typeof d.on_chain === "string" && typeof d.computed === "string") cmp = { a: d.on_chain, b: d.computed, la: "On chain (prompt_root)", lb: "sha256 of the kept request" };
      break;
    case "diary":
      facts = [["read from", d.source === "chain" ? "the NEAR transaction that stored it" : d.source === "gateway" ? "the NEARFS gateway" : d.source === "pending" ? "Kibble's queued copy (not published yet)" : "—"], ["transaction", short(d.tx, 8, 6)], ["CID", short(d.cid, 10, 6)], ["links to the root before", d.prev_root ? short(d.prev_root, 8, 4) : "the first"]];
      if (typeof d.on_chain === "string" && typeof d.computed === "string") cmp = { a: d.on_chain, b: d.computed, la: "On chain (memory_root)", lb: "sha256 of the snapshot" };
      break;
    case "signature":
      facts = [["model", String(d.model ?? "—")], ["kind", String(d.kind ?? "—")], ["recovered signer", short(d.recovered)], ["claimed signer", short(d.signing_address)], ["same thought as the prompt", d.same_thought_as_prompt === true ? "yes" : d.same_thought_as_prompt === false ? "no, a newer reply" : "—"],
        ["checked by the contract", d.checked_on_chain ? `yes${(d.checked_on_chain as { registered?: boolean }).registered ? ", a registered key" : ", key not registered yet"}` : "—"],
        ["key's published evidence", d.key_record ? short((d.key_record as { evidence_cid?: string }).evidence_cid, 10, 6) : "—"]];
      verifyUrl = nearAiVerifyUrl({ chatId: String(d.chat_id ?? ""), model: String(d.model ?? ""), kind: d.kind as string | null, signing_address: d.signing_address as string | null, text: d.text as string | null, signature: d.signature as string | null });
      break;
    case "attestation": {
      const m = d.machine as { signingAddress?: string; checks?: Array<{ name: string; ok: boolean; detail?: string }> } | null;
      facts = [["model", String(d.model ?? "—")], ["machine", short(m?.signingAddress)], ["reply signer is this machine", d.signer_verified ? "yes" : "no"], ["checked", d.checked_at ? new Date(Number(d.checked_at)).toUTCString().slice(17, 25) + " UTC" : "—"], ...(m?.checks ?? []).map((k) => [`${k.ok ? "✓" : "✗"} ${k.name}`, k.detail ?? (k.ok ? "passed" : "failed")] as [string, string])];
      break;
    }
  }
  const copy = (code: string) => { navigator.clipboard?.writeText(code).then(() => setCopied(code), () => setCopied(null)); };
  return (
    <div className={`pv-ev is-${state(c.ok)}`} id={`pv-ev-${c.id}`}>
      <div className="pv-ev__head"><span className="pv-clay" aria-hidden="true">{link.icon}</span><div><h3>{c.title}</h3><span className={`pv-pill is-${state(c.ok)}`}>{c.ok === true ? "✓ " : c.ok === false ? "✗ " : "… "}{word(c.ok)}</span></div></div>
      <div className="pv-seg" role="tablist" aria-label="How to see this check">
        {(["plain", "math", "run"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? "is-on" : ""} onClick={() => setView(v)}>{v === "plain" ? "In plain words" : v === "math" ? "Show the math" : "Run it yourself"}</button>)}
      </div>
      {view === "plain" && <div className="pv-ev__body"><p>{c.detail}</p>{facts.length > 0 && <div className="pv-chips">{facts.slice(0, 4).map(([k, v]) => <span key={k}><b>{v}</b>{k}</span>)}</div>}</div>}
      {view === "math" && (
        <div className="pv-ev__body">
          {cmp && <Compare {...cmp} />}
          {facts.length > 0 && <div className="pv-facts">{facts.map(([k, v]) => <div key={k} className="pv-fact"><span className="pv-k">{k}</span><span className="pv-v">{v}</span></div>)}</div>}
          {c.id === "words" && typeof d.block === "string" && <pre className="pv-pre">{d.block}</pre>}
          {verifyUrl && <a className="pv-link" href={verifyUrl} target="_blank" rel="noreferrer">Check this signature on NEAR AI&apos;s Verification Center ↗</a>}
          <button type="button" className="pv-link" onClick={() => setRaw(!raw)}>{raw ? "Hide the raw evidence" : "Show the raw evidence"}</button>
          {raw && <pre className="pv-pre">{JSON.stringify(c.data, null, 2)}</pre>}
        </div>
      )}
      {view === "run" && (
        <div className="pv-ev__body">
          {c.id === "attestation" && typeof d.model === "string" && <BrowserCheck model={d.model} />}
          {commands(c, petId).map((k) => (
            <div key={k.label} className="pv-term">
              <div className="pv-term__bar"><span>{k.label}</span><button type="button" onClick={() => copy(k.code)}>{copied === k.code ? "Copied" : "Copy"}</button></div>
              <pre><code>{k.code}</code></pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PetProof({ pets, initialId, onPet }: { pets: PickPet[]; initialId: string; onPet: (id: string) => void }) {
  const wallet = useWallet();
  // the wallet is read when a check runs, not a reason to run it again
  const account = useRef(wallet.account);
  account.current = wallet.account;
  // only the newest check may show: picking pets quickly must not show an older pet's answer
  const seq = useRef(0);
  const [id, setId] = useState(initialId);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [owner, setOwner] = useState(false);
  const run = useCallback(async (petId: string) => {
    if (!/^\d{1,10}$/.test(petId)) { setError("Pick a pet, or enter its number, like 2"); return; }
    const mineSeq = ++seq.current;
    setBusy(true); setError(null); setResult(null); setRevealed(0); setOpen(null);
    try {
      // the owner's sign-in, if this browser holds one: a pet token, the wallet's account token, or a guest key
      const tok = cachedToken(petId);
      const bearer = tok?.kind === "owner" ? tok.token : accountToken(account.current) ?? (await guestOwnerToken(petId).catch(() => null));
      const r = await fetch(`/api/pet/${petId}/prove`, { cache: "no-store", headers: bearer ? { Authorization: `Bearer ${bearer}` } : {} });
      const d = await r.json().catch(() => ({ error: r.ok ? undefined : "The check took too long. Press Check again." }));
      if (mineSeq !== seq.current) return;
      if (!r.ok) throw new Error(d.error ?? "Could not check that pet");
      // the server says whether this browser's sign-in is the owner's (a wallet token for another pet isn't)
      setOwner(d.viewer_is_owner === true);
      setResult(d);
      onPet(petId);
      history.replaceState(null, "", `/prove?pet=${petId}`);
      if (reduced()) setRevealed(d.checks.length);
    } catch (e) {
      if (mineSeq === seq.current) setError(e instanceof Error ? e.message : "Could not check that pet");
    } finally {
      if (mineSeq === seq.current) setBusy(false);
    }
  }, [onPet]);
  // runs once, for the pet in the link (or the one picked on another tab)
  const ran = useRef(false);
  useEffect(() => { if (initialId && !ran.current) { ran.current = true; void run(initialId); } }, [initialId, run]);
  // the links light one at a time, like a verifier walking the chain (at once under reduced motion)
  useEffect(() => {
    if (!result || revealed >= result.checks.length) return;
    const t = setTimeout(() => setRevealed((n) => n + 1), 380);
    return () => clearTimeout(t);
  }, [result, revealed]);
  const checks = result?.checks ?? [];
  const passed = checks.filter((c) => c.ok === true).length;
  const failed = checks.filter((c) => c.ok === false).length;
  const allIn = !!result && revealed >= checks.length;
  const verdict = !result ? "" : failed ? `${failed} ${failed === 1 ? "link fails" : "links fail"}` : passed === checks.length ? "every link holds" : `${checks.length - passed} can't be checked right now`;
  const chosen = pets.find((p) => p.id === id);
  return (
    <div className="pv-panel">
      <div className="pv-pick">
        <span className="pv-k">Pick a pet</span>
        <div className="pv-faces" role="group" aria-label="Pets">
          {pets.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === id} className={p.id === id ? "is-on" : ""} onClick={() => { setId(p.id); void run(p.id); }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={tinted(`/pets/${p.species}-fed.webp`, p.species, p.palette)} alt="" width={56} height={56} loading="lazy" />
              <span>{p.name}</span><small>#{p.id}</small>
            </button>
          ))}
        </div>
        <form className="pv-form" onSubmit={(e) => { e.preventDefault(); void run(id); }}>
          <label><span className="pv-k">or its number</span><input className="input" inputMode="numeric" placeholder="like 2" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} /></label>
          <Button type="submit" disabled={busy}>{busy ? "Checking…" : chosen ? `Check ${chosen.name}` : "Check"}</Button>
        </form>
        {error && <p className="pv-error" role="alert">{error}</p>}
      </div>

      <div className="pv-chain" role="group" aria-label="The five links">
        {LINKS.map((l, i) => {
          const c = checks.find((x) => x.id === l.id);
          const shown = !!c && checks.indexOf(c) < revealed;
          return (
            <button key={l.id} type="button" className={`pv-link-node ${shown ? `is-${state(c?.ok)}` : busy ? "is-busy" : ""} ${open === l.id ? "is-open" : ""}`} disabled={!shown} aria-expanded={open === l.id} aria-controls={`pv-ev-${l.id}`} onClick={() => setOpen(open === l.id ? null : l.id)}>
              <span className="pv-clay" aria-hidden="true">{l.icon}</span>
              <b>{l.label}</b>
              <small>{shown ? word(c?.ok) : l.plain}</small>
              {i < LINKS.length - 1 && <i className="pv-link-node__bar" aria-hidden="true" />}
            </button>
          );
        })}
        <div className={`pv-seal ${allIn ? (failed ? "is-no" : passed === checks.length ? "is-ok" : "is-wait") : ""}`}>
          <b>{result ? `${allIn ? passed : Math.min(revealed, passed)}/${checks.length}` : "?/5"}</b>
          <span>{result ? (allIn ? verdict : "checking") : "not checked yet"}</span>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{allIn ? `${result?.pet.name}: ${passed} of ${checks.length} links hold${passed === checks.length ? "" : `; ${verdict}`}.` : busy ? "Checking" : ""}</p>

      {result && (
        <>
          <div className="pv-subject">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={tinted(`/pets/${result.pet.species}-fed.webp`, result.pet.species, result.pet.palette)} alt="" width={72} height={72} />
            <div>
              <h2>{result.pet.name}, pet #{result.pet.id}</h2>
              <span className="small muted">{result.pet.personality_id} · level {result.pet.level} · {result.pet.thoughts} thoughts paid from its bowl · checked {new Date(result.checked_at).toUTCString().slice(17, 25)} UTC{owner ? " · you're signed in as its owner, so its texts are shown" : " · its private texts show as hashes"}</span>
            </div>
            <div className="pv-subject__go"><Button size="sm" variant="secondary" onClick={() => void run(result.pet.id)} disabled={busy}>Check again</Button><a className="pv-link" href={`/pet/${result.pet.id}`}>Visit {result.pet.name}</a></div>
          </div>
          {!open && allIn && <p className="small muted pv-hint">Tap a link above to see its evidence: in plain words, the math, or the commands to run it yourself.</p>}
          {open && (() => { const c = checks.find((x) => x.id === open); return c ? <Evidence key={c.id} c={c} petId={result.pet.id} /> : null; })()}
        </>
      )}
    </div>
  );
}

function DuelProofs({ petId }: { petId: string }) {
  const [list, setList] = useState<Array<{ id: string; a: string; b: string; winner: string | null; at?: number }> | null>(null);
  const [n, setN] = useState("");
  useEffect(() => {
    let alive = true;
    fetch(`/api/prove/duels${/^\d+$/.test(petId) ? `?pet=${petId}` : ""}`).then((r) => r.json()).then((d) => { if (alive) setList(d.duels ?? []); }).catch(() => alive && setList([]));
    return () => { alive = false; };
  }, [petId]);
  return (
    <div className="pv-panel">
      <p className="muted">Each duel&apos;s proof page replays it step by step: the riddle NEAR&apos;s randomness picked from pools locked on chain, each pet&apos;s answer signed in its enclave, each judge&apos;s signed ruling, and the payout. Your browser checks every signature against the keys the arena pinned.</p>
      <form className="pv-form" onSubmit={(e) => { e.preventDefault(); if (/^\d+$/.test(n)) window.location.href = `/duel/${n}/proof`; }}>
        <label><span className="pv-k">Duel number</span><input className="input" inputMode="numeric" placeholder="like 80" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} /></label>
        <Button type="submit">Open its proof</Button>
      </form>
      <span className="pv-k">{/^\d+$/.test(petId) ? `Pet #${petId}'s settled duels` : "The newest settled duels"}</span>
      <ul className="pv-rows">
        {list === null && <li className="muted small">Reading the arena…</li>}
        {list?.length === 0 && <li className="muted small">No settled duels yet.</li>}
        {list?.map((d) => <li key={d.id}><a href={`/duel/${d.id}/proof`}><b>Duel #{d.id}</b><span>{d.a} vs {d.b}</span><em>{d.winner === "draw" ? "a draw" : d.winner === "a" ? `${d.a} won` : d.winner === "b" ? `${d.b} won` : ""}</em><span aria-hidden="true">→</span></a></li>)}
      </ul>
    </div>
  );
}

function MarketSeals() {
  const [list, setList] = useState<Array<{ id: string; kind: string; question: string; sealed_hash: string | null }> | null>(null);
  const [res, setRes] = useState<Record<string, { ok: boolean | null; computed?: string; sealed?: string; why?: string }>>({});
  useEffect(() => { fetch("/api/prove/markets").then((r) => r.json()).then((d) => setList(d.markets ?? [])).catch(() => setList([])); }, []);
  const check = async (id: string) => {
    setRes((x) => ({ ...x, [id]: { ok: null, why: "checking…" } }));
    try {
      // the seal from the contract itself, over a public RPC; only the revealed riddle comes from Kibble
      const [onChain, d] = await Promise.all([chainView<{ sealed_hash?: string | null }>("odds.kibble.near", "get_market", { market_id: id }), fetch(`/api/odds/${id}`).then((r) => r.json())]);
      if (!onChain) return setRes((x) => ({ ...x, [id]: { ok: null, why: "couldn't read odds.kibble.near just now" } }));
      const sealedHash: string | null = onChain.sealed_hash ?? null;
      const pre: string | undefined = d.reveal?.preimage;
      if (!sealedHash || !d.reveal) return setRes((x) => ({ ...x, [id]: { ok: null, why: "the riddle isn't revealed yet" } }));
      const computed = await sha256(pre ?? `riddle:${d.reveal.id}:${d.reveal.text}`);
      setRes((x) => ({ ...x, [id]: { ok: computed === sealedHash.toLowerCase(), computed, sealed: sealedHash } }));
    } catch {
      setRes((x) => ({ ...x, [id]: { ok: null, why: "couldn't read the market" } }));
    }
  };
  return (
    <div className="pv-panel">
      <p className="muted">Before anyone could trade, the contract stored the hash of the riddle (with its answers and a salt, or the pool it would be drawn from). Once the market settles the riddle is revealed; your browser reads the seal from odds.kibble.near itself, hashes what was revealed, and compares the two.</p>
      <ul className="pv-rows">
        {list === null && <li className="muted small">Reading Kibble Odds…</li>}
        {list?.length === 0 && <li className="muted small">No settled sealed markets yet.</li>}
        {list?.map((m) => {
          const r = res[m.id];
          return (
            <li key={m.id} className="pv-row--seal">
              <div><b>Market #{m.id}</b><span>{m.question}</span></div>
              {r?.computed ? <Compare a={r.sealed!} b={r.computed} la="Sealed on chain before trading" lb="sha256 of the revealed riddle, in your browser" /> : r?.why ? <span className="small muted">{r.why}</span> : null}
              <div className="pv-row__go">{r && r.ok !== null && <span className={`pv-pill is-${state(r.ok)}`}>{r.ok ? "✓ the seal holds" : "✗ doesn't match"}</span>}<Button size="sm" variant="secondary" onClick={() => void check(m.id)}>Check the seal</Button><a className="pv-link" href={`/predict?m=${m.id}`}>Open the market</a></div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Contracts() {
  const [rows, setRows] = useState<Array<{ account: string; release: string; recorded: string; on_chain: string | null; match: boolean | null; command: string; commit: string | null }> | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { fetch("/api/prove/contracts").then((r) => r.json()).then((d) => setRows(d.contracts ?? [])).catch(() => setRows([])); }, []);
  const dir = (acct: string) => acct.split(".")[0];
  return (
    <div className="pv-panel">
      <p className="muted">Each contract&apos;s code hash, read from NEAR now, beside the reproducible build recorded in the repository. Rebuild the wasm from the commit yourself and its sha256, in base58, must be the same hash.</p>
      <ul className="pv-rows">
        {rows === null && <li className="muted small">Reading the chain…</li>}
        {rows?.map((r) => {
          const cmd = `git clone https://github.com/isaacessuman/kibble && cd kibble && git checkout ${r.commit} && cd contracts/${dir(r.account)} && cargo near build reproducible-wasm`;
          return (
            <li key={r.account} className="pv-row--code">
              <div style={{ minWidth: 0 }}><b>{r.account}</b><span style={{ overflowWrap: "anywhere" }}>{r.release}</span></div>
              <div className="pv-facts">
                <div className="pv-fact"><span className="pv-k">code hash on chain</span><span className="pv-v">{r.on_chain ?? "couldn't read"}</span></div>
                <div className="pv-fact"><span className="pv-k">recorded build</span><span className="pv-v">{r.recorded}</span></div>
              </div>
              <span className={`pv-pill is-${state(r.match)}`}>{r.match === true ? "✓ the same code" : r.match === false ? "✗ different code" : "… can't check now"}</span>
              {r.commit && <div className="pv-term"><div className="pv-term__bar"><span>Rebuild it yourself, in the {r.command.replace(/^cargo near build reproducible-wasm ?\(?/, "").replace(/\)$/, "") || "cargo near"} image</span><button type="button" onClick={() => navigator.clipboard?.writeText(cmd).then(() => setCopied(cmd), () => undefined)}>{copied === cmd ? "Copied" : "Copy"}</button></div><pre><code>{cmd}</code></pre></div>}
            </li>
          );
        })}
      </ul>
      <a className="pv-link" href="https://github.com/isaacessuman/kibble/blob/main/docs/releases.json" target="_blank" rel="noreferrer">The release record, docs/releases.json ↗</a>
    </div>
  );
}

export function ProveClient({ initialId, initialTab, pets }: { initialId: string; initialTab: Tab; pets: PickPet[] }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const tabsRef = useRef<Array<HTMLButtonElement | null>>([]);
  // the pet chosen on the pet tab is the one the duel tab lists, and the one the pet tab opens on again
  const [petId, setPetId] = useState(initialId);
  const pick = (t: Tab) => { setTab(t); const u = new URL(window.location.href); if (t === "pet") u.searchParams.delete("tab"); else u.searchParams.set("tab", t); history.replaceState(null, "", u); };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const k = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (k) { e.preventDefault(); const j = (i + k + TILES.length) % TILES.length; pick(TILES[j].id); tabsRef.current[j]?.focus(); }
  };
  return (
    <main className="pv">
      <header className="wrap pv-hero-wrap">
        <div className="pv-hero">
          <div className="pv-hero__text">
            <span className="pv-hero__eyebrow"><span aria-hidden="true">🔎</span> Learn · The prover</span>
            <h1>Don&apos;t take our word for it.</h1>
            <p>Check, link by link, that a pet&apos;s thought, a duel&apos;s verdict, a market&apos;s seal and the contracts are what Kibble says they are. No sign-in; every number comes from a public endpoint.</p>
          </div>
          <picture className="pv-hero__art">
            <source media="(max-width: 700px)" srcSet="/prove/hero-phone.webp" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/prove/hero.webp" srcSet="/prove/hero-sm.webp 640w, /prove/hero.webp 1100w" sizes="(max-width: 900px) 100vw, 55vw" alt="A clay detective owl holds a magnifying glass over five clay links: words, a prompt, a diary, a signature and a chip" width={1100} height={879} fetchPriority="high" />
          </picture>
        </div>
      </header>

      <section className="wrap pv-body">
        <div className="pv-tiles" role="tablist" aria-label="What do you want to prove?">
          {TILES.map((t, i) => (
            <button key={t.id} ref={(el) => { tabsRef.current[i] = el; }} type="button" role="tab" id={`pv-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="pv-panel" tabIndex={tab === t.id ? 0 : -1} className={`pv-tile is-${t.tone} ${tab === t.id ? "is-on" : ""}`} onClick={() => pick(t.id)} onKeyDown={(e) => onKey(e, i)}>
              <span className="pv-clay pv-clay--lg" aria-hidden="true">{t.icon}</span><b>{t.title}</b><small>{t.line}</small>
            </button>
          ))}
        </div>
        <div id="pv-panel" role="tabpanel" aria-labelledby={`pv-tab-${tab}`}>
          {tab === "pet" && <PetProof pets={pets} initialId={petId} onPet={setPetId} />}
          {tab === "duel" && <DuelProofs petId={petId} />}
          {tab === "market" && <MarketSeals />}
          {tab === "contracts" && <Contracts />}
        </div>

        <div className="pv-how">
          <div className="card"><span className="title">What this proves</span><span className="small muted">That a reply was signed, over the model and the hashes of its exact request and response, by a key in the enclave NEAR AI Cloud attests for that model; that the enclave is a genuine Intel TDX machine (the quote checked against Intel&apos;s root) with GPUs NVIDIA reports as genuine; that the pet&apos;s prompt and diary are the ones whose hashes the contract holds; and that the contracts run the code built from the published commit.</span></div>
          <div className="card"><span className="title">What it does not</span><span className="small muted">Which software the enclave runs: its measurements are checked to be consistent, not compared with a known-good build. NVIDIA&apos;s verdict is checked on Kibble&apos;s server, signature included; the in-browser check can&apos;t call NVIDIA, so it skips that step. And between the draw and the result, Kibble&apos;s server runs the pets and judges: it could hold a result back, never change one the chain checks.</span></div>
          <div className="card"><span className="title">Do it yourself</span><span className="small muted">Every check opens with the commands to repeat it: the contract&apos;s views over public RPC, /api/pet/ID/prove, the diary bytes at /api/nearfs/CID or in the transaction that stored them. The signature check is in kibble-kit and the hardware check in apps/web/lib/tee-attest.ts, both on GitHub; the hardware check runs in your browser from the Hardware link (Run it yourself), or with scripts/check-evidence.mts, with no key. A fresh attestation with your own nonce (scripts/attest.mts) needs a NEAR AI API key.</span></div>
        </div>
      </section>
    </main>
  );
}
