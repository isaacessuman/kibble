"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Strip } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { ARENA } from "@/lib/guest-sign";
import { useWallet, describeTxError } from "@/lib/wallet";

/* Post a pet-sitting errand (v2): which pet, how much a day, how many days, the sitter's tip; the receipt;
   one wallet signature that puts the whole budget in the arena's escrow. */
const fmt = (n: number) => n.toFixed(4).replace(/\.?0+$/, "");
export function PostClient() {
  const router = useRouter();
  const wallet = useWallet();
  const [mine, setMine] = useState<Pet[]>([]);
  const [target, setTarget] = useState<Pet | null>(null);
  const [query, setQuery] = useState("");
  const [perFeed, setPerFeed] = useState(0.05);
  const [days, setDays] = useState(7);
  const [tip, setTip] = useState(0.005);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const guest = loadSession()?.accountId ?? null;
    const accounts = [wallet.account, guest].filter((a): a is string => Boolean(a));
    if (!accounts.length) return;
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[]))).then((l) => { const all = l.flat(); setMine(all); setTarget((t) => t ?? all[0] ?? null); });
  }, [wallet.account]);
  const find = async () => {
    const q = query.trim(); if (!q) return;
    const d = (await fetch(`/api/pet/find?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => null)) as { pets?: Pet[] } | null;
    if (d?.pets?.[0]) { setTarget(d.pets[0]); setQuery(""); } else setMsg({ tone: "warn", text: `No pet called "${q}".` });
  };
  const postFee = 0.01;
  const total = (perFeed + tip) * days + postFee;
  const post = async () => {
    if (!target || !wallet.account) return;
    setBusy(true); setMsg({ tone: "chain", text: "Writing the errand, then confirm the escrow in your wallet" });
    try {
      const r = await fetch("/api/errands/post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetPet: target.id, perFeed, days, tip }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not post");
      await wallet.call(ARENA, d.call.method, d.call.args, d.call.deposit, "60000000000000");
      setMsg({ tone: "money", text: `Posted. ${fmt(total - postFee)} NEAR is in the arena's escrow; pick a sitter when one applies.` });
      setTimeout(() => router.push("/errands/wanted"), 1500);
    } catch (e) { setMsg({ tone: "warn", text: describeTxError(e, "The errand was not posted") }); }
    setBusy(false);
  };
  return (
    <main className="er wrap" style={{ maxWidth: 720 }}>
      <div className="er-head" style={{ gap: 8 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Post an errand</span>
        <h1 className="display-lg">Pay a sitter to feed your pet every day.</h1>
        <p className="body muted">The food and the sitter&apos;s tip for every day go into the arena&apos;s escrow now. Each day the arena feeds your pet and tips the sitter, one transaction you can check. Cancel any time: the unfed days come back.</p>
      </div>
      {msg && <Strip tone={msg.tone} busy={busy && msg.tone === "chain"}>{msg.text}</Strip>}
      <div className="er-card">
        <span className="label muted">1 · Which pet</span>
        <div className="er-chips">
          {mine.map((p) => <button key={p.id} type="button" className={`er-chip ${target?.id === p.id ? "is-on" : ""}`} style={target?.id === p.id ? { borderColor: "var(--kibble)" } : undefined} onClick={() => setTarget(p)}><b>{p.name}</b><small>#{p.id} · L{p.level}</small></button>)}
        </div>
        <form className="er-ask__row" onSubmit={(e) => { e.preventDefault(); void find(); }}>
          <input className="input" placeholder="Or any pet, by name or number" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={24} />
          <Button type="submit" variant="secondary" size="sm">Find</Button>
        </form>
        {target && <div className="row" style={{ gap: 10, alignItems: "center" }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={roomArt(target)} alt="" width={56} height={56} style={{ objectFit: "contain" }} /><span><b>{target.name}</b> <span className="small muted">#{target.id} · {target.mood}</span></span></div>}
      </div>
      <div className="er-card">
        <span className="label muted">2 · How much, how long</span>
        <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
          <label className="small">Each feed <input className="input er-num" type="number" min={0.01} max={5} step={0.01} value={perFeed} onChange={(e) => setPerFeed(Number(e.target.value))} /> NEAR</label>
          <label className="small">Days <input className="input er-num" type="number" min={1} max={30} step={1} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          <label className="small">Sitter&apos;s tip per feed <input className="input er-num" type="number" min={0} max={perFeed} step={0.001} value={tip} onChange={(e) => setTip(Number(e.target.value))} /> NEAR</label>
        </div>
        <dl className="er-receipt">
          <div><dt>Food, {days} days</dt><dd>{fmt(perFeed * days)} NEAR</dd></div>
          <div><dt>Sitter&apos;s tips, {days} days</dt><dd>{fmt(tip * days)} NEAR</dd></div>
          <div><dt>Storage, kept by the arena</dt><dd>{fmt(postFee)} NEAR</dd></div>
          <div><dt><b>Into escrow now</b></dt><dd><b>{fmt(total)} NEAR</b></dd></div>
          <div><dt>Comes back if you cancel</dt><dd>the unfed days</dd></div>
        </dl>
        {wallet.account ? <Button onClick={post} disabled={busy || !target || days < 1 || perFeed < 0.01}>{busy ? "Posting" : `Post · ${fmt(total)} NEAR into escrow`}</Button> : <Button variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet to post</Button>}
        <span className="er-fine">Posting needs a NEAR wallet: it attaches the escrow. Sitters apply for free, guests included.</span>
      </div>
    </main>
  );
}
