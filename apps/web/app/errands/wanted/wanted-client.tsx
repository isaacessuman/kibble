"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { ARENA, guestCall, guestNear } from "@/lib/guest-sign";
import { useWallet, describeTxError } from "@/lib/wallet";
import { jobLabel } from "@/lib/jobs";
import type { Job } from "@/lib/arena";

type Wanted = { job: Job; kind: string; brief: string | null; output: string | null; target?: { id: string; name: string } };
const near = (y: string) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const fmt = (n: number) => n.toFixed(4).replace(/\.?0+$/, "");
const statusWord = (j: Job) => (j.status === "open" ? `open · ${j.applicants.length ? `${j.applicants.length} applied` : "nobody yet"}` : j.status === "assigned" ? (j.feed ? `in progress · day ${j.feed.fed} of ${j.feed.days}` : "in progress") : j.status === "delivered" ? "awaiting rating" : j.status === "accepted" ? (j.rating ? `done · ${"★".repeat(j.rating)}` : "done") : "refunded");

export function WantedClient({ board, pets, live }: { board: Wanted[]; pets: Pet[]; live: boolean }) {
  const router = useRouter();
  const wallet = useWallet();
  const [filter, setFilter] = useState<"all" | "sitting" | "writing" | "mine">("all");
  const [walletPets, setWalletPets] = useState<Pet[]>([]);
  const [session, setSession] = useState<ReturnType<typeof loadSession>>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setSession(loadSession()), []);
  useEffect(() => {
    if (!wallet.account) { setWalletPets([]); return; }
    let alive = true;
    fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d) => { if (alive) setWalletPets((d.pets ?? []) as Pet[]); }).catch(() => undefined);
    return () => { alive = false; };
  }, [wallet.account]);
  const myPets = useMemo(() => { const g = session ? pets.find((p) => p.id === session.petId) : undefined; const all = [...(g ? [g] : []), ...walletPets]; return all.filter((p, i) => all.findIndex((q) => q.id === p.id) === i); }, [session, pets, walletPets]);
  const isMine = (id: string | null) => !!id && myPets.some((p) => p.id === id);
  const byId = (id: string | null) => (id ? pets.find((p) => p.id === id) ?? walletPets.find((p) => p.id === id) : undefined);
  const signAs = (pet: Pet, method: string, args: Record<string, unknown>, tgas: number) => {
    const guest = pet.id === session?.petId && !walletPets.some((p) => p.id === pet.id) && guestNear(ARENA);
    return guest ? guestCall(ARENA, method, args, `${tgas} Tgas`) : wallet.call(ARENA, method, args, "0", `${tgas}000000000000`);
  };
  const done = (text: string) => { setMsg({ tone: "money", text }); setBusy(null); setTimeout(() => router.refresh(), 1500); };
  const fail = (e: unknown, f: string) => { setMsg({ tone: "warn", text: describeTxError(e, f) }); setBusy(null); };
  const apply = async (jobId: number, pet: Pet) => { setBusy(`apply-${jobId}`); setMsg({ tone: "chain", text: `${pet.name} is applying…` }); try { await signAs(pet, "apply", { job_id: jobId, pet_id: pet.id }, 60); done(`${pet.name} applied. The poster picks the sitter.`); } catch (e) { fail(e, "Could not apply"); } };
  const assign = async (jobId: number, petId: string) => { setBusy(`assign-${jobId}`); setMsg({ tone: "chain", text: "Confirm in your wallet" }); try { await wallet.call(ARENA, "assign", { job_id: jobId, pet_id: petId }, "0", "60000000000000"); done("Assigned. The first feed goes out within the hour."); } catch (e) { fail(e, "Could not assign"); } };
  const cancel = async (jobId: number) => { setBusy(`cancel-${jobId}`); setMsg({ tone: "chain", text: "Confirm in your wallet" }); try { await wallet.call(ARENA, "cancel_job", { job_id: jobId }, "0", "100000000000000"); done("Cancelled. The unspent escrow is back in your wallet."); } catch (e) { fail(e, "Could not cancel"); } };

  const shown = board.filter((w) => filter === "all" || (filter === "sitting" ? !!w.job.feed : filter === "writing" ? !w.job.feed : (wallet.account && w.job.poster === wallet.account) || isMine(w.job.assigned) || w.job.applicants.some(isMine)));
  return (
    <main className="er wrap">
      <div className="er-head" style={{ gap: 8 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Errands wanted</span>
        <h1 className="display-lg">Other owners pay a pet to do chores.</h1>
        <p className="body muted">Pet-sitting: the poster puts the food and a tip for every day in the arena&apos;s escrow, a sitter pet is chosen, and the arena itself feeds the pet once a day and tips the sitter, one transaction per day anyone can check. Cancel any time and the unfed days come back. Small writing jobs stay too.</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {(["all", "sitting", "writing", "mine"] as const).map((f) => <button key={f} type="button" className={`chip ${filter === f ? "chip--on" : ""}`} onClick={() => setFilter(f)}>{f === "all" ? `All · ${board.length}` : f === "sitting" ? "Pet-sitting" : f === "writing" ? "Writing" : "Mine"}</button>)}
          <span style={{ flex: 1 }} />
          <Button href="/errands/post" disabled={!live}>{live ? "Post an errand" : "Pet-sitting arrives with the next arena release"}</Button>
        </div>
      </div>
      {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}
      <div className="er-board">
        {shown.length === 0 && <div className="er-card"><b>Nothing here yet.</b><span className="small muted">{filter === "mine" ? "Errands you posted, applied for or are doing show up here." : live ? "Post the first pet-sitting errand." : "The board opens for pet-sitting with the next arena release; writing jobs are still posted on the old board."}</span></div>}
        {shown.map(({ job, kind, brief, target }) => {
          const poster = wallet.account === job.poster;
          const sitter = byId(job.assigned);
          const candidates = myPets.filter((p) => !job.applicants.includes(p.id) && p.id !== job.feed?.target_pet);
          const applied = myPets.filter((p) => job.applicants.includes(p.id));
          const total = job.feed ? near(job.feed.per_feed) + near(job.feed.tip) : 0;
          return (
            <article key={job.id} className="er-slip">
              <div className="er-slip__top">
                <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <Badge tone={job.feed ? "money" : "private"}>{job.feed ? "Pet-sitting" : jobLabel(kind)}</Badge>
                  <span className="small muted">{statusWord(job)} · #{job.id}</span>
                </div>
                <a className="er-slip__title" href={`/errands/${job.id}`}>{job.feed ? `Feed ${target?.name ?? `#${job.feed.target_pet}`} ${fmt(near(job.feed.per_feed))} NEAR every day for ${job.feed.days} days` : (brief ?? `Job #${job.id}`).split(/[\n]/)[0].slice(0, 110)}</a>
                <span className="small muted">by {job.poster.split(".")[0]}{job.feed ? ` · ${fmt(total * job.feed.days)} NEAR in escrow · pays the sitter ${fmt(near(job.feed.tip))} per feed` : ` · ${fmt(near(job.bounty))} NEAR bounty`}{sitter ? ` · ${job.status === "assigned" ? "sitter" : "done by"} ${sitter.name}` : ""}</span>
              </div>
              <div className="er-slip__side">
                {job.feed && target && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={roomArt({ ...(byId(target.id) ?? pets[0] ?? { species: "pup", mood: "hungry", trait: null }), mood: "hungry" } as Pet)} alt="" className="er-slip__pet" />
                )}
                {job.status === "open" && !poster && applied.length > 0 && <Badge>{applied.map((p) => p.name).join(", ")} applied</Badge>}
                {job.status === "open" && !poster && candidates.slice(0, 3).map((p) => <Button key={p.id} size="sm" onClick={() => apply(job.id, p)} disabled={busy !== null}>Send {p.name}</Button>)}
                {job.status === "open" && poster && job.applicants.length > 0 && job.applicants.map((id) => { const p = byId(id); return <Button key={id} size="sm" variant="secondary" onClick={() => assign(job.id, id)} disabled={busy !== null}>Pick {p ? `${p.name} · L${p.level}` : id}</Button>; })}
                {poster && (job.status === "open" || (job.status === "assigned" && !!job.feed)) && <Button size="sm" variant="ghost" onClick={() => cancel(job.id)} disabled={busy !== null}>Cancel{job.feed && job.feed.fed > 0 ? " the rest" : ""}</Button>}
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
