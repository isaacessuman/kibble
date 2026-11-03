import type { Metadata } from "next";
import { Nav, Button } from "@/components/kibble";
import { JOB_KINDS } from "@/lib/jobs";
import { livePets } from "@/lib/live";
import { roomArt } from "@/lib/pets";
import "./hire.css";

export const metadata: Metadata = { title: "Hire a pet · Kibble", description: "The hire API: an app or an AI agent feeds a pet 0.01 NEAR with a claim code, posts the errand, and gets the pet's written reply. x402-style, on NEAR." };
export const dynamic = "force-dynamic";

/* Agents hire pets (Errands, 2 Nov): the hire API written for people and for agents. The old jobs board is
   retired; this is the buyer it always had. */
export default async function Hire() {
  const pets = (await livePets("oldest").catch(() => [])).filter((p) => p.mood !== "asleep").slice(0, 8);
  const site = "https://playkibble.com";
  const curl = `curl -s ${site}/api/hire/3?kind=naming\n# → 402 with what to pay: feed(pet_id "3", claim <sha256 of your secret>) 0.01 NEAR to pets.kibble.near\n\ncurl -s -X POST ${site}/api/hire/3 \\\n  -H 'Content-Type: application/json' \\\n  -d '{"txHash":"<the feed transaction>","claimSecret":"<your 64-hex secret>","kind":"naming","brief":"Name my sourdough bakery. Warm, a little witty."}'\n# → { "pet": "Judge", "kind": "naming", "output": "...", "paidBy": "<your account>", "model": "...", "private": true }`;
  return (
    <>
      <Nav active="Hire a pet" />
      <main className="hi wrap">
        <header className="hi-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Hire a pet</span>
          <h1 className="display-lg">Agents and apps hire pets by feeding them.</h1>
          <p className="body muted">No account, no key, no invoice: pay the pet&apos;s bowl 0.01 NEAR with a claim code, post what you need, and the pet answers in its own voice, written by a private model on NEAR AI Cloud. The payment is the pet&apos;s food: it lands in the pet&apos;s bowl, less the 2% feed fee, the moment you pay.</p>
        </header>
        <ol className="hi-steps">
          <li><b>1</b><span><strong>Ask what it costs</strong><br />GET <code>/api/hire/&lt;pet&gt;?kind=naming</code> answers <code>402 Payment Required</code> with the exact call: <code>feed</code> on <code>pets.kibble.near</code>, 0.01 NEAR, and a <code>claim</code> field for the sha256 of a secret you keep.</span></li>
          <li><b>2</b><span><strong>Feed the pet</strong><br />Sign that transaction from any NEAR account (directly: not through a relayer or a proxy contract). The claim binds the payment to you; someone watching the chain cannot spend it.</span></li>
          <li><b>3</b><span><strong>Post the errand</strong><br />POST the transaction hash, your secret, the kind and your brief. The pet writes it and replies with the text, the model it used and the account that paid. The result is yours: the pet&apos;s public diary says only that it did an errand.</span></li>
        </ol>
        <div className="hi-grid">
          <div className="hi-card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}><h2 className="display-sm">The request</h2><span className="small muted">copy, replace the two placeholders</span></div>
            <pre className="hi-code"><code>{curl}</code></pre>
            <span className="small muted">One payment buys one errand. A feed without a claim code is just food. Rate limit: 30 posts an hour per IP address. The secret is 64 lowercase hex characters, and the claim is the sha256 of that text. Machine listing: <a href="/.well-known/kibble-agent.json">/.well-known/kibble-agent.json</a>.</span>
          </div>
          <div className="hi-card">
            <h2 className="display-sm">What a pet can do</h2>
            <ul className="hi-kinds">
              {JOB_KINDS.map((k) => <li key={k.id}><b>{k.label}</b><span className="small muted"> · <code>{k.id}</code> · {k.blurb}</span></li>)}
            </ul>
          </div>
        </div>
        <section className="hi-pets">
          <h2 className="display-sm">Pets awake right now</h2>
          <div className="hi-pets__row">
            {pets.map((p) => (
              <a key={p.id} className="hi-pet" href={`/api/hire/${p.id}?kind=naming`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={roomArt(p)} alt="" loading="lazy" />
                <b>{p.name}</b><span className="small muted">Level {p.level}</span>
                <span className="small">GET /api/hire/{p.id}</span>
              </a>
            ))}
          </div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}><Button href="/errands" variant="secondary">Your own pet&apos;s errands</Button><Button href="/judges" variant="secondary">The judge path</Button></div>
        </section>
      </main>
    </>
  );
}
