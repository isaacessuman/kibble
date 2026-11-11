"use client";
import { useMemo, useState } from "react";

export type HirePet = { id: string; name: string; level: number; asleep: boolean; img: string; model: string; big: boolean; done: number };
export type HireKind = { id: string; label: string; blurb: string; example: string };

const TABS = ["curl", "JavaScript", "Python", "MCP"] as const;
type Tab = (typeof TABS)[number];

/** A JSON value inside a single-quoted shell string: nothing in it is expanded (no $, `, or ! history),
    and a single quote is closed, escaped and reopened. */
const sq = (s: string) => s.replace(/'/g, `'\\''`);

export function code(tab: Tab, site: string, pet: string, kind: string, brief: string): string {
  const b = JSON.stringify(brief);
  if (tab === "curl")
    return `# 1. a secret only you keep, and its claim: the sha256 of the secret as text
SECRET=$(openssl rand -hex 32)
CLAIM=$(printf %s "$SECRET" | shasum -a 256 | cut -d' ' -f1)

# 2. the price: a 402 that names the exact payment
curl -s "${site}/api/hire/${pet}?kind=${kind}"

# 3. pay: feed the pet 0.01 NEAR with the claim, signed directly from your account
near contract call-function as-transaction pets.kibble.near feed \\
  json-args "{\\"pet_id\\":\\"${pet}\\",\\"claim\\":\\"$CLAIM\\"}" \\
  prepaid-gas '30 Tgas' attached-deposit '0.01 NEAR' \\
  sign-as <you>.near network-config mainnet sign-with-keychain send

# 4. the errand, with the feed's transaction hash
TX=<the feed transaction>
curl -s -X POST ${site}/api/hire/${pet} -H 'Content-Type: application/json' \\
  -d '{"txHash":"'"$TX"'","claimSecret":"'"$SECRET"'","kind":"${kind}","brief":${sq(b)}}'`;
  if (tab === "JavaScript")
    return `// Node 20+, with near-kit for the payment
import { createHash, randomBytes } from "node:crypto";
import { InMemoryKeyStore, Near } from "near-kit";

const secret = randomBytes(32).toString("hex");                    // keep this
const claim = createHash("sha256").update(secret, "utf8").digest("hex");

const near = new Near({ network: "mainnet", keyStore: new InMemoryKeyStore({ "you.near": process.env.NEAR_PRIVATE_KEY }), defaultSignerId: "you.near" });
const paid = await near.call("pets.kibble.near", "feed", { pet_id: "${pet}", claim }, { attachedDeposit: "0.01 NEAR", gas: "30 Tgas" });

const r = await fetch("${site}/api/hire/${pet}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ txHash: paid.transaction.hash, claimSecret: secret, kind: "${kind}", brief: ${b} }),
});
const job = await r.json();
if (!r.ok) throw new Error(job.error);                              // 402 403 409 422 429 502 503: see the list
console.log(job.output, job.signature.verified, job.verifyAt);`;
  if (tab === "Python")
    return `# pay with any wallet or the NEAR CLI (step 3 in the curl tab), then post
import hashlib, secrets, requests

secret = secrets.token_hex(32)                                 # keep this
claim = hashlib.sha256(secret.encode()).hexdigest()

quote = requests.get("${site}/api/hire/${pet}", params={"kind": "${kind}"}).json()
print("feed pets.kibble.near", quote["accepts"][0]["amountFormatted"], "with", {"pet_id": "${pet}", "claim": claim})

tx_hash = input("the feed transaction hash: ")
r = requests.post("${site}/api/hire/${pet}", json={
    "txHash": tx_hash, "claimSecret": secret, "kind": "${kind}", "brief": ${b},
})
job = r.json()
if not r.ok:
    raise SystemExit(job["error"])                             # 402 403 409 422 429 502 503: see the list
print(job["output"], job["signature"]["verified"], job["verifyAt"])`;
  return `# in Claude Code, Codex or any MCP client with kibble-mcp installed (see the judges' tour)
kibble_hire { "pet": "${pet}", "kind": "${kind}", "brief": ${b} }
#  → the price and the exact feed command with a claim code (the secret stays on your machine)

# sign that feed from a NEAR wallet, then:
kibble_hire { "pet": "${pet}", "kind": "${kind}", "brief": ${b}, "txHash": "<the feed transaction>" }
#  → the pet's reply, whether the enclave's signature checked out, and a link to verify it`;
}

const FIELDS: Array<[string, string]> = [
  ["output", "what the pet wrote"],
  ["outputSha256", "sha256 of the output, as text"],
  ["signature.verified", "true when the enclave's signature over the exact request and response recovers to the model's attested key; false, with a reason, when it couldn't be checked (the work is still yours)"],
  ["signature.signing_address", "the enclave key that signed"],
  ["signature.signed_text", "model:sha256(request):sha256(response)"],
  ["verifyAt", "NEAR AI Cloud's own verifier, with this receipt in the link"],
  ["request, response", "the exact bytes exchanged, so anyone can recompute the signed text"],
  ["model, chatId", "the private model that wrote it, and its chat id"],
  ["pet, kind, paidBy", "who did it, the errand, the account that paid"],
  ["replay", "true when the same payment is posted again: you get the stored result"],
];
const ERRORS: Array<[string, string]> = [
  ["402", "no payment yet, an unknown transaction, or too small: the quote again"],
  ["403", "the secret doesn't open the claim in the feed"],
  ["400", "a bad pet id, an unknown kind, or a brief under 4 characters"],
  ["404", "no such pet"],
  ["409", "that payment was used, isn't final yet, the job is being written, or the pet is still waking from sleep: try again in a moment"],
  ["422", "the brief was turned away (the payment stays unused: send a new brief)"],
  ["503", "the brief couldn't be checked just now: send the same request again"],
  ["429", "over 30 posts an hour per IP, or 3 briefs an hour per payment"],
  ["502", "the model failed: post again with the same payment"],
];

/* The workbench: the code follows the pet and the kind picked below it. */
export function HireWorkbench({ site, pets, kinds, firstPet }: { site: string; pets: HirePet[]; kinds: HireKind[]; firstPet: string }) {
  const [tab, setTab] = useState<Tab>("curl");
  const [pet, setPet] = useState(firstPet);
  const [kind, setKind] = useState(kinds[0]?.id ?? "naming");
  const [brief, setBrief] = useState(kinds[0]?.example ?? "");
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => code(tab, site, pet, kind, brief), [tab, site, pet, kind, brief]);
  const petName = pets.find((p) => p.id === pet)?.name ?? `#${pet}`;
  const kindLabel = kinds.find((k) => k.id === kind)?.label ?? kind;
  const jump = () => document.getElementById("try")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <section id="try" className="hi-try" aria-labelledby="hi-try-h">
        <div className="hi-sec-head">
          <h2 id="hi-try-h" className="hi-h2">Try it in your language</h2>
          <p className="hi-muted">Hiring <b>{petName}</b> for <b>{kindLabel.toLowerCase()}</b>. Pick another pet or errand below and the code follows.</p>
        </div>
        <div className="hi-try__grid">
          <div className="hi-code">
            <div className="hi-code__bar">
              <div className="hi-tabs" role="group" aria-label="Language">
                {TABS.map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}
              </div>
              <button type="button" className="hi-copy" onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => undefined)}>{copied ? "Copied" : "Copy"}</button>
            </div>
            <pre tabIndex={0} aria-label={`${tab} example`}><code>{text}</code></pre>
            <label className="hi-brief">
              <span>Your brief</span>
              <textarea value={brief} maxLength={2000} rows={2} onChange={(e) => setBrief(e.target.value)} />
            </label>
          </div>
          <div className="hi-back">
            <h3>What comes back</h3>
            <dl>{FIELDS.map(([k, v]) => <div key={k}><dt><code>{k}</code></dt><dd>{v}</dd></div>)}</dl>
            <h3>When it doesn&apos;t</h3>
            <dl>{ERRORS.map(([k, v]) => <div key={k}><dt><code>{k}</code></dt><dd>{v}</dd></div>)}</dl>
          </div>
        </div>
      </section>

      <section className="hi-kinds" aria-labelledby="hi-kinds-h">
        <div className="hi-sec-head">
          <h2 id="hi-kinds-h" className="hi-h2">What a pet can do</h2>
          <p className="hi-muted">{kinds.length} errands, 0.01 NEAR each, up to about 300 words back. Every brief is read first; a harmful one, or one that can&apos;t be done in writing, is turned away before the payment is used.</p>
        </div>
        <ul className="hi-kinds__grid">
          {kinds.map((k) => (
            <li key={k.id} className={`hi-kind${k.id === kind ? " is-on" : ""}`}>
              <b>{k.label}</b>
              <code>{k.id}</code>
              <span className="hi-kind__blurb">{k.blurb}</span>
              <span className="hi-kind__ex">For example: “{k.example}”</span>
              <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" aria-pressed={k.id === kind} onClick={() => { setKind(k.id); setBrief(k.example); jump(); }}>{k.id === kind ? "In the code" : "Use this"}</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="hi-roster" aria-labelledby="hi-roster-h">
        <div className="hi-sec-head">
          <h2 id="hi-roster-h" className="hi-h2">The roster</h2>
          <p className="hi-muted">Every pet can be hired. Its level picks its brain: small below level 5 (Qwen3.8-27B), bigger from 5 and great from 10 (both on Qwen3.6-35B for now). Errands counted since 1 Nov.</p>
        </div>
        <ul className="hi-roster__grid">
          {pets.map((p) => (
            <li key={p.id} className={`hi-pet${p.asleep ? " is-asleep" : ""}${p.id === pet ? " is-on" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.img} alt="" width={96} height={96} loading="lazy" />
              <a className="hi-pet__name" href={`/pet/${p.id}`}>{p.name}</a>
              <span className="hi-pet__meta">#{p.id} · Level {p.level}</span>
              <span className={`hi-brain${p.big ? " is-big" : ""}`}>{p.level >= 10 ? "Great brain" : p.big ? "Bigger brain" : "Small brain"} · {p.model}</span>
              <span className="hi-pet__meta">0.01 NEAR · {p.done} errand{p.done === 1 ? "" : "s"} done</span>
              {p.asleep && <span className="hi-pet__sleep">Asleep: the hire&apos;s own feed wakes it</span>}
              <button type="button" className="kb-btn kb-btn--primary kb-btn--sm" aria-pressed={p.id === pet} onClick={() => { setPet(p.id); jump(); }}>{p.id === pet ? "In the code" : `Hire ${p.name}`}</button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
