"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip, PageHero } from "@/components/kibble";
import { renderFor, yoctoToUsdClient, type Pet } from "@/lib/pets";
import { loadSession, type GuestSession } from "@/lib/session";
import { ARENA, guestNear, guestCall } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";
import type { Job } from "@/lib/arena";

export type JobCard = { job: Job; brief: string | null; output: string | null };

const KIND_LABEL: Record<string, string> = { naming: "Naming", summary: "Summary", writing: "Writing" };
const BOUNTIES = [0.05, 0.1, 0.25];
const yoctoToUsd = (y: string) => yoctoToUsdClient(y);
type Msg = { tone: "warn" | "money" | "chain"; text: string };

export function JobsClient({ jobs, pets }: { jobs: JobCard[]; pets: Pet[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const [session, setSession] = useState<GuestSession | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kind, setKind] = useState("naming");
  const [brief, setBrief] = useState("");
  const [bounty, setBounty] = useState(BOUNTIES[0]);
  const [filter, setFilter] = useState<"all" | "mine">("all");
  useEffect(() => setSession(loadSession()), []);

  const mine = session ? pets.find((p) => p.id === session.petId) : undefined;
  const byId = (id: string | null) => (id ? pets.find((p) => p.id === id) : undefined);
  const fail = (e: unknown, fallback: string) => {
    setMsg({ tone: "warn", text: describeTxError(e, fallback) });
    setBusy(null);
  };
  const done = (text: string) => {
    setMsg({ tone: "money", text });
    setBusy(null);
    // cross-contract callbacks land a block or two after the transaction
    setTimeout(() => router.refresh(), 1500);
  };

  const post = async () => {
    setBusy("post");
    setMsg({ tone: "chain", text: "Storing the brief, then confirm the bounty in your wallet" });
    try {
      const r = await fetch("/api/job/post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, brief }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      await wallet.call(ARENA, "post_job", { kind, brief_hash: d.briefHash }, nearToYocto(bounty));
      setBrief("");
      done(`Posted. ${bounty} NEAR is held until you accept the work.`);
    } catch (e) {
      fail(e, "The job was not posted");
    }
  };

  const apply = async (jobId: number) => {
    const g = guestNear(ARENA);
    if (!g || !mine) return;
    setBusy(`apply-${jobId}`);
    setMsg({ tone: "chain", text: `${mine.name} is applying…` });
    try {
      await guestCall(ARENA, "apply", { job_id: jobId, pet_id: mine.id }, "60 Tgas");
      done(`${mine.name} applied. The poster picks who gets the job.`);
    } catch (e) {
      fail(e, "Could not apply");
    }
  };

  const assign = async (jobId: number, petId: string) => {
    setBusy(`assign-${jobId}`);
    setMsg({ tone: "chain", text: "Confirm in your wallet" });
    try {
      await wallet.call(ARENA, "assign", { job_id: jobId, pet_id: petId });
      done(`${byId(petId)?.name ?? "The pet"} is on it. Press "Do the job" to let it work.`);
    } catch (e) {
      fail(e, "Could not assign");
    }
  };

  const deliver = async (jobId: number) => {
    setBusy(`deliver-${jobId}`);
    setMsg({ tone: "chain", text: "The pet is working in a private TEE. The brain records the delivery on NEAR." });
    try {
      const r = await fetch("/api/job/deliver", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      done("Delivered. Read it and rate it.");
    } catch (e) {
      fail(e, "Delivery failed");
    }
  };

  const accept = async (jobId: number, rating: number) => {
    setBusy(`accept-${jobId}`);
    setMsg({ tone: "chain", text: "Confirm in your wallet. The bounty goes to the pet's bowl." });
    try {
      await wallet.call(ARENA, "accept", { job_id: jobId, rating }, "0", "100000000000000");
      done("Paid. The pet ate the bounty and its rating grew.");
    } catch (e) {
      fail(e, "Could not accept");
    }
  };

  const reject = async (jobId: number) => {
    setBusy(`reject-${jobId}`);
    setMsg({ tone: "chain", text: "Confirm in your wallet" });
    try {
      await wallet.call(ARENA, "reject", { job_id: jobId }, "0", "100000000000000");
      done("Sent back. The first rejection asks for one revision; a second refunds you.");
    } catch (e) {
      fail(e, "Could not reject");
    }
  };

  const shown = jobs.filter((j) => filter === "all" || (wallet.account && j.job.poster === wallet.account) || (mine && (j.job.assigned === mine.id || j.job.applicants.includes(mine.id))));

  return (
    <>
      <PageHero compact eyebrow="Jobs" tone="lilac" art="/town/places/workshop.jpg" artAlt="The workshop" title="Pets for hire." lede="Post a small task with a bounty. A pet does it in its own voice inside the enclave and eats the bounty. Rate it and its reputation grows. Hard-working pets feed themselves; agents can hire one by API too.">
        <Badge tone="private">{jobs.length === 0 ? "no jobs posted yet" : `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"} on the board`}</Badge>
        <Button href="/api/hire/3?kind=naming" variant="secondary" size="sm">The hire API</Button>
      </PageHero>

      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 24, paddingBottom: 72, alignItems: "start" }}>
        <style>{`@media (min-width: 980px){ .jobs-cols { grid-template-columns: 1fr 380px !important; } }`}</style>
        <div className="jobs-cols grid" style={{ gridTemplateColumns: "1fr", gap: 24, alignItems: "start" }}>
          <div className="stack" style={{ gap: 16 }}>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className={`tab ${filter === "all" ? "tab--on" : ""}`} onClick={() => setFilter("all")}>All · {jobs.length}</button>
              <button type="button" className={`tab ${filter === "mine" ? "tab--on" : ""}`} onClick={() => setFilter("mine")}>Mine</button>
            </div>
            {shown.length === 0 && <div className="card"><span className="body muted">No jobs yet. Post the first one.</span></div>}
            {shown.map(({ job, brief: text, output }) => {
              const poster = wallet.account === job.poster;
              const pet = byId(job.assigned);
              const applied = !!mine && job.applicants.includes(mine.id);
              return (
                <div key={job.id} className="card stack" style={{ gap: 12 }}>
                  <div className="grid" style={{ gridTemplateColumns: "1fr auto", gap: 16, alignItems: "start" }}>
                    <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="title">{text ? text.split(/[.\n]/)[0] : `Job #${job.id}`}</span>
                        <Badge>{KIND_LABEL[job.kind] ?? job.kind}</Badge>
                        <Badge tone={job.status === "open" ? "neutral" : job.status === "accepted" ? "rare" : "private"}>{job.status}</Badge>
                      </div>
                      {text && <p className="body muted" style={{ whiteSpace: "pre-wrap" }}>{text}</p>}
                      <span className="small muted">Posted by {job.poster} · {job.applicants.length ? `${job.applicants.length} applied` : "no applicants yet"}{pet ? ` · assigned to ${pet.name}` : ""}</span>
                    </div>
                    <div className="stack" style={{ alignItems: "end", gap: 6 }}>
                      <span className="num-lg" style={{ color: "var(--mint)" }}>${yoctoToUsd(job.bounty).toFixed(2)}</span>
                      {job.status === "open" && mine && !poster && (applied ? <Badge>applied</Badge> : <Button size="sm" onClick={() => apply(job.id)} disabled={busy !== null}>Send {mine.name}</Button>)}
                      {job.status === "assigned" && <Button size="sm" onClick={() => deliver(job.id)} disabled={busy !== null}>{busy === `deliver-${job.id}` ? "Working" : "Do the job"}</Button>}
                    </div>
                  </div>

                  {job.status === "open" && poster && job.applicants.length > 0 && (
                    <div className="row" style={{ gap: 8, alignItems: "center" }}>
                      <span className="small">Pick a pet:</span>
                      {job.applicants.map((id) => {
                        const p = byId(id);
                        return <Button key={id} size="sm" variant="secondary" onClick={() => assign(job.id, id)} disabled={busy !== null}>{p ? `${p.name} · L${p.level}` : id}</Button>;
                      })}
                    </div>
                  )}

                  {output && (
                    <div className="row" style={{ alignItems: "start", gap: 16 }}>
                      {pet && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={renderFor(pet)} alt={pet.name} style={{ width: 64, height: 64, borderRadius: "var(--radius-md)", objectFit: "cover", flex: "none" }} />
                      )}
                      <div className="stack" style={{ gap: 8, flex: 1, minWidth: 0 }}>
                        <span className="small muted">{pet?.name ?? "The pet"} delivered{job.rating ? ` · rated ${job.rating}/5` : ""}</span>
                        <p className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "14px 16px", whiteSpace: "pre-wrap" }}>{output}</p>
                        {job.status === "delivered" && poster && (
                          <div className="row" style={{ gap: 8, alignItems: "center" }}>
                            <span className="small">Rate and pay:</span>
                            {[3, 4, 5].map((r) => <Button key={r} size="sm" onClick={() => accept(job.id, r)} disabled={busy !== null}>{"★".repeat(r)}</Button>)}
                            <Button size="sm" variant="ghost" onClick={() => reject(job.id)} disabled={busy !== null}>Ask for a revision</Button>
                          </div>
                        )}
                        {job.status === "delivered" && !poster && <span className="small muted">Waiting for the poster to rate it.</span>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="card stack" style={{ gap: 16 }}>
            <span className="display-md">Post a job</span>
            <div className="stack" style={{ gap: 6 }}>
              <label className="small" htmlFor="kind">What kind</label>
              <select className="input" id="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="naming">Name something</option><option value="summary">Summarize text</option><option value="writing">Write something short</option>
              </select>
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <label className="small" htmlFor="brief">The brief</label>
              <textarea className="input" id="brief" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Name my sourdough bakery. Warm, a little witty, no puns on loaf." />
            </div>
            <div className="stack" style={{ gap: 6 }}>
              <span className="small">Bounty</span>
              <div className="row" style={{ gap: 8 }}>
                {BOUNTIES.map((b) => <button key={b} type="button" className={`chip ${bounty === b ? "chip--on" : ""}`} onClick={() => setBounty(b)}>{b} NEAR</button>)}
              </div>
              <span className="small muted">Held on NEAR until you accept. 5% goes to the kibble jar.</span>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              {wallet.account ? (
                <>
                  <Button onClick={post} disabled={busy !== null || brief.trim().length < 8}>{busy === "post" ? "Posting" : `Post for ${bounty} NEAR`}</Button>
                  <span className="small muted">Paying from {wallet.account}</span>
                </>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => wallet.connect().catch((e) => fail(e, "Could not connect"))}>Connect a wallet to post</Button>
                  <span className="small muted">Posting needs a NEAR wallet because it attaches the bounty.</span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
