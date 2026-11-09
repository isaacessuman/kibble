import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, Nav } from "@/components/kibble";
import { getJob, readBrief, readJobText } from "@/lib/arena";
import { feedReceipts } from "@/lib/hired";
import { getPetView } from "@/lib/near";
import { roomArt } from "@/lib/pets";
import { fromView } from "@/lib/live";
import "../../pet/[id]/errands/errands.css";

export const dynamic = "force-dynamic";
const near = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const fmt = (n: number) => n.toFixed(4).replace(/\.?0+$/, "");

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Errand #${id} · Kibble` };
}

/* A hired errand's own page (v2): the slip, the day beads, the sitter and the fed pet, one receipt per feed. */
export default async function HiredErrand({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const job = await getJob(Number(id)).catch(() => null);
  if (!job) notFound();
  const [text, sitterV, targetV, receipts] = await Promise.all([readJobText(job.id).then((t) => t ?? readBrief(job.brief_hash)).catch(() => null), job.assigned ? getPetView(job.assigned).catch(() => null) : null, job.feed ? getPetView(job.feed.target_pet).catch(() => null) : null, feedReceipts(job).catch(() => [])]);
  const sitter = sitterV ? fromView(sitterV) : null, target = targetV ? fromView(targetV) : null;
  const f = job.feed;
  return (
    <>
      <Nav active="Errands" />
      <main className="er wrap">
        <div className="er-top">
          <div className="er-card" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8, alignItems: "center" }}><Badge tone={f ? "money" : "private"}>{f ? "Meal sponsorship" : (text?.kind ?? job.kind)}</Badge><span className="small muted">#{job.id} · {job.status}</span></div>
            <h1 className="display-md" style={{ margin: 0 }}>{f ? `Feed ${target?.name ?? `#${f.target_pet}`} ${fmt(near(f.per_feed))} NEAR every day for ${f.days} days` : (text?.brief ?? `Job #${job.id}`).split("\n")[0]}</h1>
            {!f && text?.brief && text.brief.includes("\n") && <p className="body muted" style={{ margin: 0, whiteSpace: "pre-line" }}>{text.brief.split("\n").slice(1).join("\n").trim()}</p>}
            <span className="small muted">Sponsored by {job.poster}{f ? ` · ${fmt((near(f.per_feed) + near(f.tip)) * f.days)} NEAR put in escrow${near(f.tip) ? ` · the sitter gets ${fmt(near(f.tip))} per feed` : ""}` : ` · ${fmt(near(job.bounty))} NEAR bounty`}</span>
            {f && (
              <div className="er-beads" aria-label={`day ${f.fed} of ${f.days}`}>
                {Array.from({ length: f.days }, (_, i) => <span key={i} className={`er-bead ${i < f.fed ? "is-done" : ""}`} aria-hidden="true">{i + 1}</span>)}
                <span className="small muted" style={{ marginLeft: 8 }}>day {Math.min(f.fed + 1, f.days)} of {f.days}</span>
              </div>
            )}
            {text?.output && <p className="body" style={{ margin: 0, background: "var(--cream-100)", borderRadius: 14, padding: "12px 14px" }}>{text.output}</p>}
            <div className="row" style={{ gap: 10 }}><a className="kb-btn kb-btn--secondary kb-btn--sm" href={f ? `/pet/${f.target_pet}/errands` : "/errands"}>Back to errands</a></div>
          </div>
          <div className="er-card">
            <h2 className="display-sm">{f ? (sitter ? "The sitter and the pet" : "The pet") : "The pet"}</h2>
            <div className="row" style={{ gap: 18, alignItems: "flex-end" }}>
              {sitter && <div className="stack" style={{ alignItems: "center", gap: 4 }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={roomArt(sitter)} alt="" width={120} height={120} style={{ objectFit: "contain" }} /><b>{sitter.name}</b><span className="small muted">sitter · L{sitter.level} · {sitter.jobsDone} {sitter.jobsDone === 1 ? "job" : "jobs"}{sitter.rating ? ` · ${sitter.rating} rating` : ""}</span></div>}
              {target && <div className="stack" style={{ alignItems: "center", gap: 4 }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={roomArt(target)} alt="" width={120} height={120} style={{ objectFit: "contain" }} /><b>{target.name}</b><span className="small muted">{target.mood} · bowl {fmt(target.balanceUsd)} USD</span></div>}
              {!sitter && !f && <span className="small muted">Nobody took this one yet.</span>}
            </div>
            {f && (
              <>
                <h3 className="display-sm" style={{ fontSize: 16 }}>Receipts</h3>
                <div className="er-tape">
                  {receipts.length === 0 && <span className="er-tape__empty">The first feed lands within the hour of posting (or of assignment, with a sitter).</span>}
                  {receipts.map((r) => <div className="er-tape__row" key={r.day}><span className="ok">✓</span><span>day {r.day} · sent {target?.name ?? "the pet"} {fmt(near(f.per_feed))} NEAR{r.tx && <> · <a href={`https://nearblocks.io/txns/${r.tx}`} target="_blank" rel="noreferrer">tx {r.tx.slice(0, 8)}…</a></>}</span><span className="when">{new Date(r.at).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</span></div>)}
                </div>
                <span className="er-fine">every feed is a NEAR transaction anyone can check</span>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
