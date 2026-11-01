"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/lib/wallet";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { loadSession } from "@/lib/session";

/* The care circle (Phase 4, design A, "round table"): the circle's members orbit the pet, with the
   shared streak and who fed it today. The owner opens it and shares an invite link; friends join
   with a name. Social only: only the owner moves the pet's money. */

type Circle = { owner: string; size: number; max: number; members: Array<{ id: string; name: string; account?: string; fedThisWeek: boolean }>; fedToday: string[] } | null;
const COLORS = ["#ff7a1a", "#5a3fc4", "#1f9f73", "#d4433f", "#2a9de0", "#c98a00"];
const mineKey = (petId: string) => `kibble.circle.${petId}`;
const initial = (s: string) => s.trim().charAt(0).toUpperCase() || "?";

export function CircleCard({ petId, petName, species, isOwner = false }: { petId: string; petName: string; species: string; isOwner?: boolean }) {
  const wallet = useWallet();
  const [circle, setCircle] = useState<Circle | undefined>(undefined);
  const [link, setLink] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [mine, setMine] = useState<{ id: string; secret: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [streak, setStreak] = useState(0);

  const load = useCallback(() => fetch(`/api/pet/${petId}/circle`).then((r) => r.json()).then((d: { circle: Circle }) => setCircle(d.circle)).catch(() => setCircle(null)), [petId]);
  useEffect(() => {
    load();
    fetch(`/api/pet/${petId}/streak`).then((r) => r.json()).then((d: { streak?: number }) => setStreak(d.streak ?? 0)).catch(() => undefined);
    setJoinCode(new URLSearchParams(window.location.search).get("join"));
    try { setMine(JSON.parse(localStorage.getItem(mineKey(petId)) ?? "null")); } catch { /* private mode */ }
  }, [load, petId]);

  const ownerToken = async () => cachedToken(petId)?.kind === "owner" ? cachedToken(petId)!.token : (await guestOwnerToken(petId).catch(() => null)) ?? (wallet.account ? await walletOwnerToken(wallet.account, wallet.signMessage) : null);

  const invite = async () => {
    setBusy(true); setMsg(null);
    try {
      const tok = await ownerToken();
      if (!tok) throw new Error(`Connect the wallet that owns ${petName} first`);
      const r = await fetch(`/api/pet/${petId}/circle`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify({ action: "open" }) });
      const d = (await r.json()) as { code?: string; error?: string };
      if (!d.code) throw new Error(d.error ?? "Couldn't open the circle");
      const url = `${window.location.origin}/pet/${petId}?join=${d.code}`;
      setLink(url);
      await navigator.clipboard?.writeText(url).then(() => setMsg("Invite link copied. Send it to up to five friends."), () => setMsg("Copy the link below and send it to friends."));
      load();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Couldn't open the circle"); } finally { setBusy(false); }
  };

  const join = async () => {
    setBusy(true); setMsg(null);
    try {
      const account = wallet.account ?? loadSession()?.accountId;
      const r = await fetch(`/api/pet/${petId}/circle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "join", code: joinCode, name, account }) });
      const d = (await r.json()) as { id?: string; secret?: string; error?: string };
      if (!d.id || !d.secret) throw new Error(d.error ?? "Couldn't join");
      const m = { id: d.id, secret: d.secret };
      try { localStorage.setItem(mineKey(petId), JSON.stringify(m)); } catch { /* ignore */ }
      setMine(m); setJoinCode(null); setMsg(`You're in ${petName}'s circle. Feed ${petName} to keep the streak going.`);
      load();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Couldn't join"); } finally { setBusy(false); }
  };

  const leave = async () => {
    if (!mine) return;
    setBusy(true);
    await fetch(`/api/pet/${petId}/circle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "leave", member: mine.id, secret: mine.secret }) }).catch(() => undefined);
    try { localStorage.removeItem(mineKey(petId)); } catch { /* ignore */ }
    setMine(null); setBusy(false); load();
  };

  if (circle === undefined) return null;
  const people = circle ? [{ id: "owner", name: circle.owner.split(".")[0], fed: circle.fedToday.includes(circle.owner) }, ...circle.members.map((m) => ({ id: m.id, name: m.name, fed: Boolean(m.account && circle.fedToday.includes(m.account)) }))] : [];
  const n = people.length;
  return (
    <div className="card kb-circle">
      <div className="kb-circle__head">
        <span className="kb-streak__lbl">{petName}&apos;s care circle{circle ? ` · ${circle.size} of ${circle.max}` : ""}</span>
        {!joinCode && isOwner && <button type="button" className="kb-circle__btn" disabled={busy} onClick={invite}>{circle ? "Invite by link" : "Start a circle"}</button>}
      </div>
      <div className="kb-circle__table" role="group" aria-label={circle ? `${n} people raise ${petName}` : `${petName} has no circle yet`}>
        <div className="kb-circle__pet"><img src={`/pets/cut/${species}-fed.webp`} alt="" width={180} height={180} /></div>
        <div className="kb-circle__orbit">
          {people.map((p, i) => {
            const a = (i / Math.max(n, 1)) * 2 * Math.PI - Math.PI / 2;
            return <span key={p.id} role="img" aria-label={`${p.name}${p.fed ? ", fed today" : ""}`} className={`kb-circle__av${p.fed ? " is-fed" : ""}`} title={`${p.name}${p.fed ? " fed today" : ""}`} style={{ left: `${50 + 42 * Math.cos(a)}%`, top: `${50 + 42 * Math.sin(a)}%`, background: COLORS[i % COLORS.length] }}>{initial(p.name)}</span>;
          })}
        </div>
      </div>
      {circle ? (
        <>
          <b className="kb-circle__streak">{streak ? `🔥 ${streak}-day circle streak` : "Start the circle's streak today"}</b>
          <span className="small muted kb-circle__note">{circle.fedToday.length ? `Fed today by ${circle.fedToday.map((a) => a.split(".")[0]).join(" and ")}. ` : ""}{people.map((p) => p.name).join(", ")}. Only the owner, {circle.owner}, moves {petName}&apos;s money.</span>
        </>
      ) : (
        <span className="small muted kb-circle__note">Raise {petName} with up to five friends. Everyone sees who fed it and keeps one streak together. The owner keeps the pet and its money.</span>
      )}
      {joinCode && !mine && (
        <div className="kb-circle__join">
          <b>You&apos;re invited to help raise {petName}.</b>
          <div className="row" style={{ gap: 8 }}>
            <input className="kb-circle__input" placeholder="Your name" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
            <button type="button" className="kb-circle__btn" disabled={busy || name.trim().length < 2} onClick={join}>Join the circle</button>
          </div>
        </div>
      )}
      {mine && <button type="button" className="kb-circle__leave" disabled={busy} onClick={leave}>Leave the circle</button>}
      {link && <code className="kb-circle__link">{link}</code>}
      {msg && <span className="small kb-circle__msg" role="status">{msg}</span>}
    </div>
  );
}
