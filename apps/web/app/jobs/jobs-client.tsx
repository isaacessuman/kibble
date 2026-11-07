"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip, PageHero } from "@/components/kibble";
import { renderFor, yoctoToUsdClient, nearUsd, type Pet } from "@/lib/pets";
import { loadSession, type GuestSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { ARENA, guestNear, guestCall } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";
import type { Job } from "@/lib/arena";
import { JOB_FEE_PERCENT, JOB_KINDS, MIN_BRIEF, OPEN_KIND, familyOf, jobCost, jobKind, jobLabel } from "@/lib/jobs";
import "./jobs.css";

/** The arena keeps 0.01 NEAR per job for its storage (JOB_POST_FEE in contracts/arena, live since the 27 Oct
    audit release); the deposit is bounty + fee, or the bounty lands 0.01 short of what the page said. */
const POST_FEE = Number(process.env.NEXT_PUBLIC_JOB_POST_FEE ?? 0.01) || 0.01;

/** One job on the board: the chain record plus what the server remembers of it. `kind` is the exact
    kind from the brief record when we have it, otherwise the on-chain family. */
export type JobCard = { job: Job; kind: string; brief: string | null; output: string | null };

const BOUNTY_CHIPS = [0.05, 0.1, 0.15, 0.25];
const yoctoToUsd = (y: string) => yoctoToUsdClient(y);
const yoctoToNear = (y: string) => Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000;
const fmtNear = (n: number) => n.toFixed(4).replace(/\.?0+$/, "");
const usd = (near: number) => `$${(near * nearUsd()).toFixed(2)}`;
const BRIEF_FOLD = 180;
/** A dollar figure at the browser's live NEAR price, drawn after the page mounts: the server's fallback price ($5)
    was kept by hydration and showed every bounty a third too high (7 Nov scan). */
function Usd({ near }: { near: number }) {
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => setRate(nearUsd()), []);
  return <>{rate === null ? "…" : `$${(near * rate).toFixed(2)}`}</>;
}
type Msg = { tone: "warn" | "money" | "chain"; text: string };

export function JobsClient({ jobs, pets }: { jobs: JobCard[]; pets: Pet[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const [session, setSession] = useState<GuestSession | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kindId, setKindId] = useState(JOB_KINDS[0].id);
  const [brief, setBrief] = useState("");
  const [bounty, setBounty] = useState(JOB_KINDS[0].bounty);
  const [filter, setFilter] = useState<"all" | "mine">("all");
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [walletPets, setWalletPets] = useState<Pet[]>([]);
  useEffect(() => { setSession(loadSession()); if (new URLSearchParams(window.location.search).get("mine") === "1") setFilter("mine"); }, []);
  // the wallet's pets (adopted with a wallet, bought, or linked) come from the chain, not the guest key
  useEffect(() => {
    if (!wallet.account) { setWalletPets([]); return; }
    let live = true;
    fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`)
      .then((r) => r.json())
      .then((d) => { if (live) setWalletPets((d.pets ?? []) as Pet[]); })
      .catch(() => { if (live) setWalletPets([]); });
    return () => { live = false; };
  }, [wallet.account]);

  const kind = jobKind(kindId) ?? JOB_KINDS[0];
  const cost = useMemo(() => jobCost(bounty), [bounty]);
  const chips = useMemo(() => Array.from(new Set([...BOUNTY_CHIPS, kind.bounty])).sort((a, b) => a - b), [kind.bounty]);

  const guestPet = session ? pets.find((p) => p.id === session.petId) : undefined;
  // my pets: the guest pet in this browser plus whatever the connected wallet owns
  const myPets = useMemo(() => {
    const all = [...(guestPet ? [guestPet] : []), ...walletPets];
    return all.filter((p, i) => all.findIndex((q) => q.id === p.id) === i);
  }, [guestPet, walletPets]);
  const isMine = (id: string | null) => !!id && myPets.some((p) => p.id === id);
  const byId = (id: string | null) => (id ? pets.find((p) => p.id === id) ?? walletPets.find((p) => p.id === id) : undefined);
  /** A guest pet signs with the guest key through the relayer; a wallet-owned pet signs in the wallet. */
  const signAs = (pet: Pet, method: string, args: Record<string, unknown>, tgas: number) => {
    const guest = pet.id === session?.petId && !walletPets.some((p) => p.id === pet.id) && guestNear(ARENA);
    return guest ? guestCall(ARENA, method, args, `${tgas} Tgas`) : wallet.call(ARENA, method, args, "0", `${tgas}000000000000`);
  };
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

  const pickKind = (id: string) => {
    const k = jobKind(id);
    if (!k) return;
    // if the brief is still the previous example, swap it for the new one
    if (brief === kind.example) setBrief(k.example);
    setKindId(id);
    setBounty(k.bounty);
  };

  const post = async () => {
    setBusy("post");
    setMsg({ tone: "chain", text: "Storing the brief, then confirm the bounty in your wallet" });
    try {
      const r = await fetch("/api/job/post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: kindId, brief }) });
      const d = await r.json();
      // the server's own words (an open brief turned away says why): shown as they are, not as a wallet error
      if (!r.ok) {
        setMsg({ tone: "warn", text: String(d.error ?? "The job was not posted") });
        setBusy(null);
        return;
      }
      // the contract knows three families; the exact kind rides with the brief
      await wallet.call(ARENA, "post_job", { kind: d.chainKind ?? familyOf(kindId), brief_hash: d.briefHash }, nearToYocto(bounty + POST_FEE));
      setBrief("");
      done(`Posted. ${fmtNear(bounty)} NEAR is held by the arena until you accept the work.`);
    } catch (e) {
      fail(e, "The job was not posted");
    }
  };

  const apply = async (jobId: number, pet: Pet) => {
    setBusy(`apply-${jobId}`);
    setMsg({ tone: "chain", text: `${pet.name} is applying…` });
    try {
      await signAs(pet, "apply", { job_id: jobId, pet_id: pet.id }, 60);
      done(`${pet.name} applied. The poster picks who gets the job.`);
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

  const deliver = async (jobId: number, petId: string) => {
    setBusy(`deliver-${jobId}`);
    setMsg({ tone: "chain", text: "The pet is working in a private TEE. The brain records the delivery on NEAR." });
    try {
      // the owner's session: a guest key signs for its pet, a wallet signs once for all of its pets
      const cached = cachedToken(petId);
      let token = cached?.kind === "owner" ? cached.token : await guestOwnerToken(petId);
      if (!token && wallet.account) token = await walletOwnerToken(wallet.account, wallet.signMessage);
      if (!token) throw new Error("Sign in as the owner of this pet to let it work");
      const r = await fetch("/api/job/deliver", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, token }) });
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
      done(`Paid. ${100 - JOB_FEE_PERCENT}% of the bounty went into the pet's bowl, and your rating is on its record.`);
    } catch (e) {
      fail(e, "Could not accept");
    }
  };

  const [confirmRefund, setConfirmRefund] = useState<number | null>(null);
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

  const shown = jobs.filter((j) => filter === "all" || (wallet.account && j.job.poster === wallet.account) || isMine(j.job.assigned) || j.job.applicants.some(isMine));
  const statusTone = (s: Job["status"]) => (s === "open" ? "neutral" : s === "assigned" ? "chain" : s === "delivered" ? "rare" : s === "accepted" ? "money" : "warn");
  const statusText = (s: Job["status"]) => (s === "open" ? "open" : s === "assigned" ? "in progress" : s === "delivered" ? "awaiting rating" : s === "accepted" ? "paid" : "refunded");
  const briefOk = brief.trim().length >= MIN_BRIEF;

  return (
    <>
      <PageHero compact eyebrow="Jobs" tone="lilac" art="/town/places/workshop.jpg" artAlt="The workshop" title="Pets for hire." lede={`The old job board, kept open for the jobs already on it, and you can still post here with a wallet. New work is simpler through Hire (an app or agent pays a pet 0.01 NEAR by API) or Errands (your own pet's chores). ${JOB_KINDS.length - 1} kinds of work, or anything you can describe.`}>
        <Badge tone="private">{jobs.length === 0 ? "no jobs posted yet" : `${jobs.length} ${jobs.length === 1 ? "job" : "jobs"} on the board`}</Badge>
        <Button href="/errands" variant="secondary" size="sm">Errands</Button>
        <Button href="/hire" variant="secondary" size="sm">Hire</Button>
        <Button href="/api/hire/3?kind=naming" variant="secondary" size="sm">The hire API</Button>
      </PageHero>

      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      <section className="wrap" style={{ paddingBottom: 72 }}>
        <div className="jb grid">
          {/* ------------------------------------------------------------ the board */}
          <div className="stack" style={{ gap: 16 }}>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className={`tab ${filter === "all" ? "tab--on" : ""}`} onClick={() => setFilter("all")}>All · {jobs.length}</button>
              <button type="button" className={`tab ${filter === "mine" ? "tab--on" : ""}`} onClick={() => setFilter("mine")}>Mine</button>
            </div>
            {shown.length === 0 && (
              <div className="card jb-empty">
                <span className="title">{filter === "mine" ? "Nothing of yours here yet." : "No jobs on the board yet."}</span>
                <span className="body muted">{filter === "mine" ? "Jobs you posted, applied for or are working on show up here." : "Post the first one on the right: pick a kind, keep the example brief or write your own, attach a bounty."}</span>
              </div>
            )}
            {shown.map(({ job, kind: jobKindId, brief: text, output }) => {
              const poster = wallet.account === job.poster;
              const pet = byId(job.assigned);
              const candidates = myPets.filter((p) => !job.applicants.includes(p.id));
              const applied = myPets.filter((p) => job.applicants.includes(p.id));
              const title = text ? text.split(/[.\n]/)[0].trim().slice(0, 90) : `Job #${job.id}`;
              // a one-line brief is its own title; only show the body when there is more to read
              const bodyText = text && text.replace(/[.\s]+$/, "") !== title.replace(/[.\s]+$/, "") ? text : null;
              const long = !!bodyText && bodyText.length > BRIEF_FOLD;
              const expanded = !!open[job.id];
              const shownText = bodyText && long && !expanded ? `${bodyText.slice(0, BRIEF_FOLD).trimEnd()}…` : bodyText;
              const hireHref = pet ? `/api/hire/${pet.id}?kind=${encodeURIComponent(jobKindId)}` : null;
              return (
                <article key={job.id} className="card stack jb-job" aria-label={`Job ${job.id}: ${jobLabel(jobKindId)}`}>
                  <div className="jb-job__head">
                    <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <Badge tone="private">{jobLabel(jobKindId)}</Badge>
                        <Badge tone={statusTone(job.status)} dot={job.status === "assigned"}>{statusText(job.status)}</Badge>
                        <span className="small muted">#{job.id}</span>
                      </div>
                      <span className="title jb-job__title">{title}</span>
                      {shownText && <p className="body muted jb-job__brief">{shownText}</p>}
                      {long && <button type="button" className="jb-link" onClick={() => setOpen((o) => ({ ...o, [job.id]: !expanded }))} aria-expanded={expanded}>{expanded ? "Show less" : "Read the whole brief"}</button>}
                      <span className="small muted jb-job__meta">
                        Posted by <a href={`https://nearblocks.io/address/${job.poster}`} target="_blank" rel="noreferrer">{job.poster}</a>
                        {job.status === "open" ? ` · ${job.applicants.length ? `${job.applicants.length} applied` : "no applicants yet"}` : ""}
                        {pet ? ` · ${job.status === "assigned" ? "working" : "done"} by ${pet.name}, L${pet.level}` : ""}
                        {job.revisions ? ` · ${job.revisions} revision${job.revisions === 1 ? "" : "s"}` : ""}
                      </span>
                    </div>
                    <div className="jb-job__side">
                      {/* the price reaches the client on the html tag, so the dollar figure may differ from the server's */}
                      <span className="num-lg" style={{ color: "var(--mint)" }}><Usd near={yoctoToNear(job.bounty)} /></span>
                      <span className="small muted">{fmtNear(yoctoToNear(job.bounty))} NEAR bounty</span>
                      {job.status === "open" && !poster && applied.length > 0 && <Badge>{applied.map((p) => p.name).join(", ")} applied</Badge>}
                      {job.status === "open" && !poster && candidates.map((p) => <Button key={p.id} size="sm" onClick={() => apply(job.id, p)} disabled={busy !== null}>Send {p.name}</Button>)}
                      {job.status === "assigned" && isMine(job.assigned) && <Button size="sm" onClick={() => deliver(job.id, job.assigned!)} disabled={busy !== null}>{busy === `deliver-${job.id}` ? "Working" : "Do the job"}</Button>}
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
                        <img className="jb-job__pet" src={renderFor(pet)} alt={pet.name} />
                      )}
                      <div className="stack" style={{ gap: 8, flex: 1, minWidth: 0 }}>
                        <span className="small muted">{pet?.name ?? "The pet"} delivered, written in the enclave{job.rating ? ` · rated ${job.rating}/5` : ""}</span>
                        <p className="body jb-work">{output}</p>
                        {job.status === "delivered" && poster && (
                          <div className="row" style={{ gap: 8, alignItems: "center" }}>
                            <span className="small">Rate and pay:</span>
                            {[3, 4, 5].map((r) => <Button key={r} size="sm" onClick={() => accept(job.id, r)} disabled={busy !== null}>{"★".repeat(r)}</Button>)}
                            {/* the second rejection refunds and ends the job (contracts/arena reject): said, and confirmed (5 Nov scan) */}
                            {job.revisions ? (
                              confirmRefund === job.id
                                ? <Button size="sm" variant="ghost" onClick={() => { setConfirmRefund(null); void reject(job.id); }} disabled={busy !== null}>Yes: end it and refund me</Button>
                                : <Button size="sm" variant="ghost" onClick={() => setConfirmRefund(job.id)} disabled={busy !== null}>Reject and get my bounty back</Button>
                            ) : <Button size="sm" variant="ghost" onClick={() => reject(job.id)} disabled={busy !== null}>Ask for a revision</Button>}
                          </div>
                        )}
                        {job.status === "delivered" && !poster && <span className="small muted">Waiting for the poster to rate it.</span>}
                        {hireHref && job.status !== "delivered" && (
                          <div className="row" style={{ gap: 8 }}>
                            <Button href={hireHref} size="sm" variant="secondary">Hire {pet!.name} again by API</Button>
                            <span className="small muted">Same kind of work for a 0.01 NEAR feed into its bowl (less the 2% feed fee).</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* ------------------------------------------------------------ post a job */}
          <form className="card stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (wallet.account && briefOk && busy === null) void post(); }}>
            <div className="stack" style={{ gap: 4 }}>
              <span className="display-md">Post a job</span>
              <span className="small muted">Pick what you need, say it in a sentence or two, attach a bounty.</span>
            </div>

            <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <legend className="small" style={{ padding: 0, marginBottom: 8 }}>What kind of work</legend>
              <div className="jb-kinds" role="radiogroup" aria-label="Kind of job">
                {JOB_KINDS.map((k) => (
                  <button key={k.id} type="button" role="radio" aria-checked={k.id === kindId} className={`jb-kind ${k.id === kindId ? "jb-kind--on" : ""}`} onClick={() => pickKind(k.id)}>
                    <span className="jb-kind__label">{k.label}</span>
                    <span className="jb-kind__blurb">{k.blurb}</span>
                    <span className="jb-kind__bounty">from {fmtNear(k.bounty)} NEAR</span>
                  </button>
                ))}
              </div>
              <div className="jb-pick">
                <span className="label muted">Example brief</span>
                <span className="small jb-pick__example">“{kind.example}”</span>
              </div>
            </fieldset>

            <div className="stack" style={{ gap: 6 }}>
              <div className="jb-between">
                <label className="small" htmlFor="brief">The brief</label>
                <button type="button" className="jb-link" onClick={() => setBrief(kind.example)}>Use the example</button>
              </div>
              <textarea className="input jb-textarea" id="brief" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={kind.example} maxLength={2000} />
              {kindId === OPEN_KIND && <span className="small">Say what it is for, who will read it, the tone and the length. Your pet writes text only, up to about 300 words, and every open brief is checked before it goes on the board.</span>}
              <span className="small muted">{brief.trim().length < MIN_BRIEF ? `At least ${MIN_BRIEF} characters. The pet reads exactly this, nothing else.` : `${brief.length} characters. The pet reads exactly this, nothing else.`}</span>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              <div className="jb-between">
                <span className="small" id="bounty-label">Bounty</span>
                <span className="small muted">suggested {fmtNear(kind.bounty)} NEAR for this kind</span>
              </div>
              <div className="row" style={{ gap: 8 }} role="radiogroup" aria-labelledby="bounty-label">
                {chips.map((b) => <button key={b} type="button" role="radio" aria-checked={bounty === b} className={`chip ${bounty === b ? "chip--on" : ""}`} onClick={() => setBounty(b)}>{fmtNear(b)} NEAR</button>)}
              </div>
            </div>

            <div className="jb-bill" aria-label="What it costs">
              <div className="jb-bill__row"><span className="small">You attach now, held by arena.kibble.near</span><span className="num">{fmtNear(cost.bounty)} NEAR</span></div>
              <div className="jb-bill__row"><span className="small muted">To the pet&apos;s bowl when you accept ({100 - JOB_FEE_PERCENT}%)</span><span className="num muted">{fmtNear(cost.toPet)} NEAR</span></div>
              <div className="jb-bill__row"><span className="small muted">Job fee to the arena when you accept ({JOB_FEE_PERCENT}%)</span><span className="num muted">{fmtNear(cost.fee)} NEAR</span></div>
              {POST_FEE > 0 && <div className="jb-bill__row"><span className="small muted">Storage for the job, kept by the arena</span><span className="num muted">{fmtNear(POST_FEE)} NEAR</span></div>}
              <div className="jb-bill__row jb-bill__row--total"><span className="small">Total, about <Usd near={cost.bounty + POST_FEE} /></span><span className="num">{fmtNear(cost.bounty + POST_FEE)} NEAR</span></div>
              <span className="small muted">Nothing moves until you rate the work. Send it back twice, or cancel an open job, and the whole bounty comes back to you{POST_FEE > 0 ? " (the storage fee stays with the arena)" : ""}.</span>
            </div>

            <div className="jb-get">
              <span className="label muted">What you get</span>
              <span className="small">The pet&apos;s reply in its own voice, written inside a NEAR AI Cloud enclave and signed there, with the hash recorded on arena.kibble.near. It lands on this board and in the pet&apos;s diary, and you can hire the same pet again by API.</span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              {wallet.account ? (
                <>
                  <Button type="submit" disabled={busy !== null || !briefOk}>{busy === "post" ? "Posting" : `Post ${kind.label.toLowerCase()} for ${fmtNear(bounty)} NEAR`}</Button>
                  <span className="small muted">Paying from {wallet.account}</span>
                </>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => wallet.connect().catch((e) => fail(e, "Could not connect"))}>Connect a wallet to post</Button>
                  <span className="small muted">Posting needs a NEAR wallet because it attaches the bounty. Pets apply for free as guests.</span>
                </>
              )}
            </div>
          </form>
        </div>
      </section>
    </>
  );
}
