"use client";

import { useEffect, useState } from "react";
import { Button, Strip } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { ARENA } from "@/lib/guest-sign";
import { useWallet, describeTxError } from "@/lib/wallet";

/* Sponsor a pet's meals (Isaac, 2 Nov: the hired-errands board folded into Errands). Anyone with a wallet
   puts a week of food for any pet into the arena's escrow; the arena feeds it once a day, one transaction
   anyone can check; cancel any time and the unfed days come back. No sitter: the arena does the feeding
   (the arena follow-up release makes the sitter optional; until it is live the card says so). */

type Sponsorship = { id: number; poster: string; target: { id: string; name: string } | null; perFeed: number; days: number; fed: number; status: string; nextAt: number | null };
const fmt = (n: number) => n.toFixed(4).replace(/\.?0+$/, "");

export function SponsorCard({ pet, live }: { pet: Pet; live: boolean }) {
  const wallet = useWallet();
  const [perFeed, setPerFeed] = useState(0.05);
  const [days, setDays] = useState(7);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [list, setList] = useState<Sponsorship[]>([]);
  const load = async () => {
    const d = (await fetch(`/api/errands/sponsorships?pet=${pet.id}${wallet.account ? `&poster=${encodeURIComponent(wallet.account)}` : ""}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)) as { sponsorships?: Sponsorship[] } | null;
    if (d?.sponsorships) setList(d.sponsorships);
  };
  useEffect(() => { void load(); }, [pet.id, wallet.account]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = perFeed * days + 0.01;
  const post = async () => {
    if (!wallet.account) return;
    setBusy("post"); setMsg({ tone: "chain", text: "Writing it down, then confirm the escrow in your wallet" });
    try {
      const r = await fetch("/api/errands/post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetPet: pet.id, perFeed, days, tip: 0 }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not sponsor");
      await wallet.call(ARENA, d.call.method, d.call.args, d.call.deposit, "60000000000000");
      setMsg({ tone: "money", text: `${fmt(perFeed * days)} NEAR is in escrow for ${pet.name}: the first meal goes out within the hour, then one a day for ${days} days.` });
      setOpen(false);
      setTimeout(() => void load(), 2000);
    } catch (e) { setMsg({ tone: "warn", text: describeTxError(e, "The sponsorship was not posted") }); }
    setBusy(null);
  };
  const cancel = async (id: number) => {
    setBusy(`cancel-${id}`); setMsg({ tone: "chain", text: "Confirm in your wallet" });
    try { await wallet.call(ARENA, "cancel_job", { job_id: id }, "0", "100000000000000"); setMsg({ tone: "money", text: "Cancelled: the unfed days are back in your wallet." }); setTimeout(() => void load(), 2000); }
    catch (e) { setMsg({ tone: "warn", text: describeTxError(e, "Could not cancel") }); }
    setBusy(null);
  };
  return (
    <div className="er-card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h2 className="display-sm">Sponsor {pet.name}&apos;s meals</h2>
        {!live && <span className="er-soon">arrives with the next arena release</span>}
      </div>
      <span className="small muted">A week of food in the arena&apos;s escrow: it feeds {pet.name} once a day, less the 2% feed fee, one transaction anyone can check. Cancel any time; the unfed days come back. For a friend&apos;s pet, a ghost on the lawn, or your own while you&apos;re away.</span>
      {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}
      {list.length > 0 && (
        <div className="er-tape">
          {list.map((s) => (
            <div className="er-tape__row" key={s.id}>
              <span className={s.status === "accepted" ? "ok" : ""} aria-hidden="true">{s.status === "accepted" ? "✓" : "·"}</span>
              <span><a href={`/errands/${s.id}`}>{fmt(s.perFeed)} NEAR a day for {s.days} days</a> · day {Math.min(s.fed + 1, s.days)} of {s.days} · by {s.poster.split(".")[0]}{s.status === "refunded" ? " · cancelled" : s.status === "accepted" ? " · done" : ""}{wallet.account === s.poster && (s.status === "open" || s.status === "assigned") && <> · <button type="button" className="den__link" onClick={() => cancel(s.id)} disabled={busy !== null}>cancel the rest</button></>}</span>
              <span className="when">{s.status === "accepted" || s.status === "refunded" ? "" : s.nextAt ? `next ${new Date(s.nextAt).toLocaleDateString([], { weekday: "short" })}` : "first meal within the hour"}</span>
            </div>
          ))}
        </div>
      )}
      {!open ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {wallet.account ? <Button size="sm" onClick={() => setOpen(true)} disabled={!live}>Sponsor a week of meals</Button> : <Button size="sm" variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet to sponsor</Button>}
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 14, flexWrap: "wrap", alignItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={roomArt(pet)} alt="" width={48} height={48} style={{ objectFit: "contain" }} />
            <label className="small">Each day <input className="input er-num" type="number" min={0.01} max={5} step={0.01} value={perFeed} onChange={(e) => setPerFeed(Number(e.target.value))} /> NEAR</label>
            <label className="small">Days <input className="input er-num" type="number" min={1} max={30} step={1} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          </div>
          <dl className="er-receipt">
            <div><dt>Food, {days} days</dt><dd>{fmt(perFeed * days)} NEAR</dd></div>
            <div><dt>Storage, kept by the arena</dt><dd>0.01 NEAR</dd></div>
            <div><dt><b>Into escrow now</b></dt><dd><b>{fmt(total)} NEAR</b></dd></div>
            <div><dt>Comes back if you cancel</dt><dd>the unfed days</dd></div>
          </dl>
          <div className="row" style={{ gap: 8 }}>
            <Button size="sm" onClick={post} disabled={busy !== null || days < 1 || perFeed < 0.01 || perFeed * days < 0.01}>{busy === "post" ? "Posting" : `Sponsor · ${fmt(total)} NEAR`}</Button>
            <Button size="sm" variant="secondary" onClick={() => setOpen(false)} disabled={busy !== null}>Not now</Button>
          </div>
        </div>
      )}
    </div>
  );
}
