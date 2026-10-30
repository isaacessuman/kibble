"use client";

import { useEffect, useState } from "react";
import { Badge, Button } from "@/components/kibble";
import { accountToken, cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";

type Letter = { day: string; text: string; at: number };
const date = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/* The letters themselves, for the pet's owner only (Isaac, 30 Oct): the pet writes them from its whole
   memory, chats included. The owner's sign-in (wallet, or the guest key in this browser) opens them. */
export function LetterClient({ pet, telegram }: { pet: { id: string; name: string; owner: string }; telegram: boolean }) {
  const wallet = useWallet();
  const [token, setToken] = useState<string | null>(null);
  const [data, setData] = useState<{ day: string; letter: Letter | null; past: Letter[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isWalletOwner = !!wallet.account && wallet.account === pet.owner;

  // a sign-in this browser already has: the pet's own guest key, a cached owner pass, or the site-wide wallet sign-in
  useEffect(() => {
    const c = cachedToken(pet.id);
    if (c?.kind === "owner") { setToken(c.token); return; }
    if (isWalletOwner) { const t = accountToken(wallet.account); if (t) { setToken(t); return; } }
    guestOwnerToken(pet.id).then((t) => t && setToken(t)).catch(() => undefined);
  }, [pet.id, isWalletOwner, wallet.account]);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/pet/${pet.id}/letter`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Could not open the letters"); setData(d); })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not open the letters"));
  }, [token, pet.id]);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try { setToken(await walletOwnerToken(wallet.account, wallet.signMessage)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not sign in"); }
    finally { setBusy(false); }
  };
  const toTelegram = async () => {
    if (!token) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/pet/${pet.id}/telegram-link`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error ?? "Could not make the link");
      window.location.href = d.url;
    } catch (e) { setError(e instanceof Error ? e.message : "Could not make the link"); setBusy(false); }
  };

  if (!token) {
    return (
      <section className="lt-letter">
        <span className="label muted">Private</span>
        <p className="body" style={{ margin: 0 }}>{pet.name}&apos;s letters are written for its owner, {pet.owner}, and only its owner can read them.</p>
        <div className="row" style={{ gap: 8 }}>
          {isWalletOwner ? <Button onClick={signIn} disabled={busy}>{busy ? "Waiting for the wallet" : `Sign in as ${wallet.account}`}</Button>
            : !wallet.account ? <Button onClick={() => wallet.connect().catch(() => undefined)}>Connect the owner&apos;s wallet</Button> : null}
          <Button variant="secondary" href={`/pet/${pet.id}`}>Visit {pet.name}</Button>
        </div>
        {error && <span className="small" style={{ color: "var(--coral)" }}>{error}</span>}
      </section>
    );
  }
  return (
    <>
      <section className="lt-letter">
        <span className="label muted">{data ? date(data.day) : "Today"}</span>
        {data?.letter ? <p className="lt-letter__text">{data.letter.text}</p> : <p className="body muted" style={{ margin: 0 }}>{data ? `${pet.name} is still thinking about what to write. Reload in a minute.` : "Opening the letter…"}</p>}
        <div className="row" style={{ gap: 8 }}>
          <Badge tone="private" dot>written in a TEE</Badge>
          <Badge tone="neutral">not charged</Badge>
          <Badge tone="neutral">for the owner only</Badge>
        </div>
        {error && <span className="small" style={{ color: "var(--coral)" }}>{error}</span>}
      </section>
      <section className="lt-sub">
        <div className="stack" style={{ gap: 6, flex: 1, minWidth: 240 }}>
          <span className="title">Get it on Telegram</span>
          <span className="small muted">{telegram ? `One message a morning from ${pet.name}, to you only. The link works once, for half an hour. The letters stop if ${pet.name} changes hands.` : "The Telegram bot is not switched on yet. This page is the stable link in the meantime; bookmark it."}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {telegram && <Button onClick={toTelegram} disabled={busy}>Get it on Telegram</Button>}
          <Button variant="secondary" href={`/pet/${pet.id}`}>Visit {pet.name}</Button>
        </div>
      </section>
      {data && data.past.length > 0 && (
        <section className="stack" style={{ gap: 12 }}>
          <span className="label muted">Earlier letters</span>
          {data.past.map((l) => (
            <article key={l.day} className="card stack lt-past">
              <span className="label muted">{date(l.day)}</span>
              <p className="body" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{l.text}</p>
            </article>
          ))}
        </section>
      )}
    </>
  );
}
