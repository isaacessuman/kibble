"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Strip } from "@/components/kibble";
import { roomArt, roomOf, type Pet } from "@/lib/pets";
import { useWallet, describeTxError } from "@/lib/wallet";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { loadSession } from "@/lib/session";
import { PETS, guestCall, guestNear } from "@/lib/guest-sign";
import { ERRANDS, fmt, type ErrandKind, type Plan, type Purse } from "@/lib/errand-plan";
import { OrdersCard } from "./orders-card";
import { SponsorCard } from "./sponsor-card";
import "./errands.css";

/* Errands, "Clay Den Desk" (Isaac, 2 Nov): the pet at its desk, three purses, "Ask {name} to…", the approval
   sheet (the pet explains, the owner signs once), B's receipt tape of what was done, and the standing
   orders (switched on with pets v18). Every number on the sheet comes from the server's plan. */

type Loaded = { owner: boolean; purse: Purse; errands: Array<{ at: number; text: string; ref?: string }>; kinds: typeof ERRANDS };
type Prepared = { id: string; plan: Plan; said: string; purse: Purse; pocket?: { depositAddress: string; amountInFormatted: string; amountOutFormatted: string; deadline: string; hash: string; payload: number[]; tx: unknown; version: 10 | 11; epoch?: number; contractTx?: unknown } };
type Phase = "" | "preparing" | "ready" | "signing" | "sending" | "waiting" | "recording";

const when = (at: number) => new Date(at).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
const txLink = (ref?: string) => {
  if (!ref) return null;
  const m = /^errand-(.+)$/.exec(ref);
  if (!m) return null;
  const h = m[1];
  return /^0x[0-9a-f]{64}$/i.test(h) ? { href: `https://basescan.org/tx/${h}`, short: h.slice(0, 8) } : /^[A-Za-z0-9]{32,64}$/.test(h) ? { href: `https://nearblocks.io/txns/${h}`, short: h.slice(0, 8) } : null;
};

export function ErrandsClient({ pet, sponsorLive = false }: { pet: Pet; sponsorLive?: boolean }) {
  const wallet = useWallet();
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [phase, setPhase] = useState<Phase>("");
  const sheet = useRef<HTMLDialogElement>(null);

  // the owner's session: a guest key for its own pet, or the wallet's one sign-in for all its pets
  useEffect(() => {
    let alive = true;
    (async () => {
      const cached = cachedToken(pet.id);
      let t: string | null = cached?.kind === "owner" ? cached.token : await guestOwnerToken(pet.id).catch(() => null);
      if (!t && wallet.account && wallet.account === pet.owner) t = await walletOwnerToken(wallet.account, wallet.signMessage).catch(() => null);
      if (alive) setToken(t);
    })();
    return () => { alive = false; };
  }, [pet.id, pet.owner, wallet.account, wallet.signMessage]);

  const load = useCallback(async (t: string | null) => {
    // the owner's token goes in a header, never in the URL (logs, referrers)
    const d = (await fetch(`/api/pet/${pet.id}/errand`, { cache: "no-store", headers: t ? { Authorization: `Bearer ${t}` } : {} }).then((r) => r.json()).catch(() => null)) as Loaded | null;
    if (d && "purse" in d) setData(d);
  }, [pet.id]);
  useEffect(() => { void load(token); }, [token, load]);
  // a link with ?do=unsave (the Telegram ping) or ?ask=<sentence> (the chat) opens the errand straight away
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !token || !data?.owner) return;
    const q = new URLSearchParams(window.location.search);
    const kind = q.get("do") as ErrandKind | null, asked = q.get("ask");
    if (!kind && !asked) return;
    auto.current = true;
    if (asked) { setText(asked); void (async () => { const r = await fetch(`/api/pet/${pet.id}/errand`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "parse", text: asked }) }).then((x) => x.json()).catch(() => null); if (r?.errand) void prepare(r.errand.kind, r.errand.args); })(); }
    else if (kind && ERRANDS.some((e) => e.kind === kind && !e.needs)) fromChip(kind);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const guestSession = typeof window !== "undefined" ? loadSession() : null;
  const isOwner = data?.owner ?? ((wallet.account && wallet.account === pet.owner) || guestSession?.petId === pet.id);

  const prepare = async (kind: ErrandKind, args: Record<string, unknown>) => {
    if (!token) { setNote({ tone: "warn", text: "Sign in as the owner first: connect the wallet that owns this pet." }); return; }
    setNote(null); setPhase("preparing"); setPrepared(null);
    try {
      const r = await fetch(`/api/pet/${pet.id}/errand`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "prepare", kind, args }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not prepare that");
      setPrepared(d as Prepared); setPhase("ready");
      requestAnimationFrame(() => sheet.current?.showModal());
    } catch (e) {
      setPhase(""); setNote({ tone: "warn", text: e instanceof Error ? e.message : "Could not prepare that" });
    }
  };
  const ask = async () => {
    const t = text.trim(); if (!t || !token) { if (!token) setNote({ tone: "warn", text: "Sign in as the owner first." }); return; }
    setNote(null);
    const r = await fetch(`/api/pet/${pet.id}/errand`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "parse", text: t }) }).then((x) => x.json()).catch(() => null);
    if (!r?.errand) { setNote({ tone: "chain", text: `${pet.name} tilts its head: that doesn't sound like an errand. Try "save half my kibble", "cash out 1 NEAR to me" or "swap the pocket USDC into the bowl".` }); return; }
    await prepare(r.errand.kind, r.errand.args);
  };
  const fromChip = (kind: ErrandKind) => {
    const p = data?.purse;
    if (!p) return;
    const half = Math.floor((p.bowlNear / 2) * 100) / 100;
    if (kind === "gift") { setText("feed "); setNote({ tone: "chain", text: `Say who and how much: "feed Dozer 0.05".` }); document.getElementById("er-ask")?.focus(); return; }
    const args = kind === "save" ? { amount: half } : kind === "unsave" ? { amount: Math.min(p.jarNear, Math.max(0.1, Math.floor((p.jarNear / 2) * 100) / 100)) } : kind === "cashout" ? { amount: Math.min(1, p.jarNear) } : kind === "pocket_swap" ? { amountUsdc: String(Math.min(50, Math.floor(p.pocketUsdc * 100) / 100)) } : {};
    void prepare(kind, args);
  };

  const approve = async () => {
    if (!prepared || !token) return;
    const { plan, id } = prepared;
    try {
      if (plan.call) {
        setPhase("signing");
        // a guest's own pet signs with its key through the relayer (no deposit); a wallet attaches the yocto
        const guest = /\.(guests|players)\.kibble\.near$/.test(pet.owner) && guestNear(PETS);
        let hash: string;
        if (guest) hash = (await guestCall(PETS, plan.call.method, plan.call.args, `${Math.round(Number(plan.call.gas) / 1e12)} Tgas`)).hash ?? "";
        else {
          // some wallets answer with the outcome only: its id is the transaction hash
          const out = (await wallet.call(PETS, plan.call.method, plan.call.args, plan.call.deposit, plan.call.gas)) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
          hash = out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
        }
        if (!hash) throw new Error("The wallet did not return the transaction hash; check the ledger in a minute.");
        setPhase("recording");
        const r = await fetch(`/api/pet/${pet.id}/errand`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "done", id, txHash: hash }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "The errand was signed but not recorded; it will show in the ledger.");
      } else if (prepared.pocket) {
        const pk = prepared.pocket;
        if (Date.now() > Date.parse(pk.deadline) - 60_000) throw new Error("That quote has run out (they last an hour). Ask again for a fresh one.");
        setPhase("signing");
        const args = pk.version === 11 ? { pet_id: pet.id, epoch: pk.epoch, tx: pk.contractTx } : { pet_id: pet.id, payload: pk.payload };
        const outcome = (await wallet.call(PETS, "pocket_sign", args, "1", "300000000000000")) as { status?: { SuccessValue?: string } } | undefined;
        const encoded = outcome?.status?.SuccessValue;
        if (!encoded) throw new Error("The wallet did not return the signature");
        const signature = JSON.parse(atob(encoded));
        // null: the MPC signer never answered and the contract counted nothing (pets after 5 Nov)
        if (!signature) throw new Error("The signer didn't return a signature, so nothing was signed. Try again in a minute.");
        setPhase("sending");
        const b = await fetch(`/api/pet/${pet.id}/pocket`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "broadcast", hash: pk.hash, signature, what: "an errand: USDC into the bowl" }) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as { txHash: string }; });
        setPhase("waiting");
        // the swap: 1-Click sees the deposit, swaps, and the contract credits the bowl
        let status = "PENDING_DEPOSIT";
        for (let i = 0; i < 40 && !["SUCCESS", "REFUNDED", "FAILED", "INCOMPLETE_DEPOSIT", "EXPIRED"].includes(status); i++) {
          await new Promise((r) => setTimeout(r, 6000));
          const s = await fetch(`/api/feed/status?depositAddress=${encodeURIComponent(pk.depositAddress)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
          status = s?.status ?? status;
        }
        if (status !== "SUCCESS") throw new Error(status === "PENDING_DEPOSIT" || status === "PROCESSING" ? `The USDC left the pocket (tx ${b.txHash.slice(0, 10)}…); the swap is still settling. The bowl updates when it lands.` : `The swap ended as ${status}; 1-Click refunds the pocket.`);
        setPhase("recording");
        await fetch(`/api/pet/${pet.id}/errand`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, step: "done", id, txHash: pk.depositAddress, baseTx: b.txHash }) });
      }
      sheet.current?.close();
      setPrepared(null); setPhase("");
      setNote({ tone: "money", text: `Done: ${plan.title.toLowerCase()}. The receipt is in ${pet.name}'s diary.` });
      setText("");
      void load(token);
    } catch (e) {
      setPhase("ready");
      setNote({ tone: "warn", text: describeTxError(e, "The errand did not go through") });
      sheet.current?.close();
    }
  };

  const p = data?.purse;
  return (
    <main className="er wrap">
      <div className="er-top">
        <div className="er-room" role="img" aria-label={`${pet.name} at its desk`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="er-room__bg" src={roomOf(pet.species)} alt="" />
          <div className="er-room__desk" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="er-room__pet" src={roomArt(pet)} alt="" />
          <span className="er-room__name">{pet.name} · L{pet.level}</span>
        </div>
        <div className="er-head">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Errands</span>
          <h1 className="display-lg">{pet.name} does chain chores for you.</h1>
          <p className="body muted">Ask in a sentence. {pet.name} explains what will move, you sign once, it does the rest and files the receipt in its diary. Nothing moves without your signature.</p>
          <div className="er-purses">
            <a className="er-purse" href={`/pet/${pet.id}/ledger`}><i aria-hidden="true">🥣</i><span className="er-purse__lbl">Bowl</span><b>{p ? `${fmt(p.bowlNear, 3)} NEAR` : "…"}</b><small>pays for thoughts</small></a>
            <a className="er-purse" href={`/pet/${pet.id}#money`}><i aria-hidden="true">🫙</i><span className="er-purse__lbl">Jar</span><b>{p ? `${fmt(p.jarNear, 2)} NEAR` : "…"}</b><small>{p ? `${fmt(p.rate * 100, 1)}% a year` : "savings"}</small></a>
            <a className="er-purse" href={`/passport/${pet.id}`}><i aria-hidden="true">👛</i><span className="er-purse__lbl">Pocket</span><b>{p && data?.owner ? `${fmt(p.pocketUsdc, 2)} USDC` : "on Base"}</b><small>{data?.owner ? "USDC on Base" : "owner sees it"}</small></a>
          </div>
        </div>
      </div>

      {note && <Strip tone={note.tone} busy={phase === "preparing"}>{note.text}</Strip>}

      <div className="er-ask">
        <form className="er-ask__row" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <label htmlFor="er-ask" className="sr-only">Ask {pet.name} to run an errand</label>
          <input id="er-ask" className="input" placeholder={`Ask ${pet.name} to…`} value={text} onChange={(e) => setText(e.target.value)} maxLength={200} disabled={!isOwner} />
          <Button type="submit" disabled={!isOwner || phase === "preparing" || !text.trim()}>{phase === "preparing" ? "Thinking" : "Ask"}</Button>
        </form>
        {!isOwner && <span className="small muted">Only {pet.name}&apos;s owner can send it on errands. {!wallet.account && <button type="button" className="den__link" onClick={() => wallet.connect().catch(() => undefined)}>Connect the wallet that owns it</button>}</span>}
        <div className="er-chips" aria-label="Errands to pick">
          {(data?.kinds ?? ERRANDS).map((k) => (
            <button key={k.kind} type="button" className="er-chip" onClick={() => fromChip(k.kind)} disabled={!isOwner || (!!k.needs && !data?.purse.v18) || phase === "preparing"}>
              <b>{k.label}</b><small>{k.needs && !data?.purse.v18 ? <span className="er-soon">couldn&apos;t read this from NEAR just now</span> : k.hint}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="er-grid">
        <div className="er-card">
          <h2 className="display-sm">Done</h2>
          <div className="er-tape" aria-live="polite">
            {data && data.errands.length === 0 && <span className="er-tape__empty">No errands yet. The first receipt lands here.</span>}
            {data?.errands.map((e, i) => { const l = txLink(e.ref); return (
              <div className="er-tape__row" key={`${e.at}-${i}`}><span className="ok" aria-hidden="true">✓</span><span>{e.text}{l && <> · <a href={l.href} target="_blank" rel="noreferrer">tx {l.short}…</a></>}</span><span className="when">{when(e.at)}</span></div>
            ); })}
          </div>
        </div>
        <OrdersCard petId={pet.id} petName={pet.name} isOwner={!!isOwner} isGuest={/\.(guests|players)\.kibble\.near$/.test(pet.owner)} />
        <SponsorCard pet={pet} live={sponsorLive} />
      </div>

      <dialog ref={sheet} className="er-sheet" onCancel={(e) => { if (phase !== "ready" && phase !== "") e.preventDefault(); }} onClose={() => { if (phase === "ready") { setPrepared(null); setPhase(""); } }} aria-labelledby="er-sheet-title">
        {prepared && (
          <div className="er-sheet__in">
            <button type="button" className="er-sheet__x" onClick={() => sheet.current?.close()} aria-label="Not now" disabled={phase !== "ready"}>✕</button>
            <div className="er-sheet__pet">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={roomArt(pet)} alt="" />
              <p className="er-bubble">{prepared.said}</p>
            </div>
            <h2 id="er-sheet-title">{prepared.plan.title}</h2>
            <dl className="er-receipt">
              {prepared.plan.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
            {prepared.plan.warnings.map((w) => <Strip key={w} tone="warn">{w}</Strip>)}
            {phase !== "ready" && <span className="er-step"><i aria-hidden="true" />{phase === "signing" ? "Confirm in your wallet" : phase === "sending" ? "Sending on Base" : phase === "waiting" ? "NEAR Intents is swapping; this takes about a minute" : "Writing the receipt"}</span>}
            <div className="er-sheet__actions">
              <Button onClick={approve} disabled={phase !== "ready"}>Approve · one signature</Button>
              <Button variant="secondary" onClick={() => sheet.current?.close()} disabled={phase !== "ready"}>Not now</Button>
            </div>
            <span className="er-fine">Nothing moves without your signature. The numbers come from the contract and the quote, not from {pet.name}.</span>
          </div>
        )}
      </dialog>
    </main>
  );
}
