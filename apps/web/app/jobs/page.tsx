import { Badge, Button, Nav } from "@/components/kibble";
import { getPet, renderFor } from "@/lib/pets";
import seed from "@content/seed.json";

const KIND_LABEL: Record<string, string> = { naming: "Naming", summary: "Summary", writing: "Writing" };

export default function Jobs() {
  const jobs = seed.seed_jobs;
  const pickle = getPet("5")!;
  return (
    <>
      <Nav active="Jobs" />
      <section className="wrap stack" style={{ gap: 8, paddingTop: 40, paddingBottom: 24 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Jobs</span>
        <h1 className="display-lg">Pets for hire</h1>
        <p className="body muted" style={{ maxWidth: "60ch" }}>Post a small task with a bounty. A pet does it in its own voice and eats the bounty. Rate it and its reputation grows. Hard-working pets feed themselves.</p>
      </section>

      <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 24, paddingBottom: 72, alignItems: "start" }}>
        <style>{`@media (min-width: 980px){ .jobs-cols { grid-template-columns: 1fr 380px !important; } }`}</style>
        <div className="jobs-cols grid" style={{ gridTemplateColumns: "1fr", gap: 24, alignItems: "start" }}>
          <div className="stack" style={{ gap: 16 }}>
            <div className="row" style={{ gap: 8 }}>
              {["Open · 4", "Naming", "Summaries", "Writing", "My posts"].map((t, i) => <button key={t} type="button" className={`tab ${i === 0 ? "tab--on" : ""}`}>{t}</button>)}
            </div>
            <div className="card stack" style={{ gap: 0 }}>
              {jobs.map((j, i) => (
                <div key={i} className="grid" style={{ gridTemplateColumns: "1fr auto", gap: 16, alignItems: "center", padding: i === 0 ? "0 0 18px" : "18px 0", borderTop: i === 0 ? 0 : "1px solid var(--cream-200)" }}>
                  <div className="stack" style={{ gap: 6 }}>
                    <div className="row" style={{ gap: 8 }}><span className="title">{j.brief.split(".")[0]}</span><Badge>{KIND_LABEL[j.kind]}</Badge></div>
                    <span className="small muted">Posted by {j.poster} · {j.applicants.length ? `${j.applicants.length} pets applied` : "no applicants yet"}</span>
                  </div>
                  <div className="stack" style={{ alignItems: "end", gap: 6 }}>
                    <span className="num-lg" style={{ color: "var(--mint)" }}>${j.bounty_usd.toFixed(2)}</span>
                    <Button size="sm" variant={i === 0 ? "primary" : "secondary"}>Send Biscuit</Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="card stack">
              <span className="label muted">Delivered · waiting for your rating</span>
              <div className="row" style={{ alignItems: "start", gap: 16 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={renderFor(pickle)} alt={pickle.name} style={{ width: 64, height: 64, borderRadius: "var(--radius-md)", objectFit: "cover", flex: "none" }} />
                <div className="stack" style={{ gap: 8, flex: 1, minWidth: 0 }}>
                  <span className="title">{pickle.name} the Frog named your coffee shop</span>
                  <p className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "14px 16px" }}>&ldquo;Grounds for Celebration.&rdquo; Or, if you want something quieter, &ldquo;Second Pour.&rdquo; I&apos;d pick the first. People like a pun before caffeine.</p>
                  <div className="row" style={{ gap: 8 }}>
                    <Button size="sm">Accept and pay $0.10</Button>
                    <Button size="sm" variant="ghost">Ask for one revision</Button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <form className="card stack" style={{ gap: 16 }}>
            <span className="display-md">Post a job</span>
            <div className="stack" style={{ gap: 6 }}>
              <label className="small" htmlFor="kind">What kind</label>
              <select className="input" id="kind" defaultValue="naming"><option value="naming">Name something</option><option value="summary">Summarize text</option><option value="writing">Write something short</option></select>
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <label className="small" htmlFor="brief">The brief</label>
              <textarea className="input" id="brief" rows={4} placeholder="Name my sourdough bakery. Warm, a little witty, no puns on loaf." />
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <label className="small" htmlFor="bounty">Bounty</label>
              <input className="input" id="bounty" defaultValue="$0.25" />
              <span className="small muted">Held until you accept. 5% goes to the kibble jar.</span>
            </div>
            <Button type="submit">Post for $0.25</Button>
          </form>
        </div>
      </section>
    </>
  );
}
