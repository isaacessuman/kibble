"use client";

import { newClaim } from "@/lib/claim-code";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FeedSheet } from "./feed-sheet";
import { Play } from "./play";
import { LinkWallet } from "./link-wallet";
import { FirstDay } from "./first-day";
import { Wardrobe } from "./wardrobe";
import { Pocket } from "./pocket";
import { SavingsJar } from "./savings-jar";
import { MicButton, SpeakerToggle, useSpeech } from "./voice";
import { loadSession } from "@/lib/session";
import { Badge, Button, ChatBubble, KibbleBar, PetSprite, Strip } from "@/components/kibble";
import { LayeredPet } from "@/components/layered-pet";
import { Pet3D, type Pet3DHandle } from "@/components/pet3d/pet3d";
import { ArButton } from "@/components/pet3d/ar-button";
import { has3d } from "@/lib/pet3d";
import { outfitsOf } from "@/lib/looks";
import { dailyCapNear, isGhost, visitorMessageNear, kibbleFor, money, moodFor, nearUsd, personalityFor, lookFor, renderFor, thoughtNear, tierFor, yoctoToUsdClient, type Pet } from "@/lib/pets";
import { accountToken, cachedToken, forgetToken, guestOwnerToken, paidToken, walletOwnerToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";
import { nearAiVerifyUrl } from "@/lib/near-ai-verify";

type Msg = { from: "pet" | "you"; text: string; cost?: string; chatId?: string };

/** The pet home: device on the left, chat on the right. Every reply is a real thought in a
 *  NEAR AI Cloud enclave, charged to the pet on chain. */
type Receipt = { model: string; chatId: string; signing_address?: string; signature?: string; kind?: string; text?: string; verified?: boolean; reason?: string; tokens: { prompt: number; completion: number } };

type Challenge = { id: number; from: string; stake: string };

// a paid feed not yet turned into a chat session: kept in this browser until it is, so a failed
// exchange (a slow RPC, a dropped connection, a closed tab) never loses the payment
const UNCLAIMED = "kibble.talk.unclaimed";
type Unclaimed = { txHash: string; claimSecret: string; petId: string; at: number };
const unclaimed = (): Unclaimed[] => { try { return JSON.parse(localStorage.getItem(UNCLAIMED) ?? "[]") as Unclaimed[]; } catch { return []; } };
const storeUnclaimed = (list: Unclaimed[]) => { try { if (list.length) localStorage.setItem(UNCLAIMED, JSON.stringify(list)); else localStorage.removeItem(UNCLAIMED); } catch { /* private mode */ } };
// refusals no retry will change (used, failed, wrong pet, no claim code): the entry goes and the error shows
const FINAL_REFUSAL = /already used|did not succeed|did not feed|different pet|Bad transaction|no claim code|at least/i;

/** Exchange a paid feed for a session, retrying with backoff; the stored entry goes once it's settled either way. */
async function claimPaid(u: Unclaimed): Promise<{ token: string; messages: number }> {
  const done = () => storeUnclaimed(unclaimed().filter((x) => x.txHash !== u.txHash));
  for (let i = 0; ; i++) {
    try {
      const out = await paidToken(u.petId, u.txHash, u.claimSecret);
      done();
      return out;
    } catch (e) {
      if (e instanceof Error && FINAL_REFUSAL.test(e.message)) { done(); throw e; }
      if (i >= 3) throw new Error("Paid, but the chat didn't open yet. Reload this page in a minute: the payment is kept in this browser.");
      await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
    }
  }
}

export function PetHome({ pet: initial, history = [], lastReceipt = null, others = [], challenge = null }: { pet: Pet; live?: boolean; history?: Msg[]; lastReceipt?: Receipt | null; others?: Pet[]; challenge?: Challenge | null }) {
  const persona = personalityFor(initial.personality);
  const [outfit, setOutfit] = useState<string[]>(initial.outfit ?? []);
  // the pet in real 3D (Isaac, 27 Oct), unless it has none yet or is a ghost; a switch back to its picture
  const can3d = has3d(initial.species) && !isGhost(initial);
  const [view3d, setView3d] = useState(can3d);
  const pet3d = useRef<Pet3DHandle>(null);
  const speech = useSpeech(initial.species, initial.looks?.voice ?? null);
  const [balance, setBalance] = useState(initial.balanceUsd);
  const [level, setLevel] = useState(initial.level);
  const [xp, setXp] = useState({ xp: initial.xp, next: initial.xpToNext });
  const [levelUp, setLevelUp] = useState<number | null>(null);
  /** Take the pet's fresh on-chain view after anything that may change it. */
  const absorb = (v: { balance: string; level: number; xp: number; xp_to_next: number; outfit?: string[] }) => {
    setBalance(yoctoToUsdClient(v.balance));
    if (Array.isArray(v.outfit)) setOutfit(v.outfit);
    setXp({ xp: v.xp, next: v.xp_to_next });
    if (v.level > level) {
      setLevel(v.level);
      setLevelUp(v.level);
      setTimeout(() => setLevelUp(null), 3200);
    }
  };
  const [demoBusy, setDemoBusy] = useState(false);
  const demo = async (tool: "xp" | "days" | "starve" | "fold") => {
    if (!access || access.kind !== "owner") return;
    setDemoBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/demo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId: initial.id, token: access.token, tool }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Demo tool failed");
      if (d.pet) absorb(d.pet);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Demo tool failed");
    } finally {
      setDemoBusy(false);
    }
  };
  const [msgs, setMsgs] = useState<Msg[]>(history);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(lastReceipt);
  const [showProof, setShowProof] = useState(false);
  // who is talking: the owner (guest key or wallet), a paying visitor, or nobody yet
  const wallet = useWallet();
  const [access, setAccess] = useState<{ token: string; kind: "owner" | "paid"; left?: number } | null>(null);
  const [accessBusy, setAccessBusy] = useState(false);
  useEffect(() => {
    const t = cachedToken(initial.id);
    if (t) {
      setAccess({ token: t.token, kind: t.kind });
      return;
    }
    guestOwnerToken(initial.id).then((tok) => tok && setAccess({ token: tok, kind: "owner" })).catch(() => undefined);
  }, [initial.id]);
  // a payment for this pet that never became a session (tab closed, exchange failed): finish it now
  useEffect(() => {
    const u = unclaimed().find((x) => x.petId === initial.id);
    if (!u) return;
    setAccessBusy(true);
    claimPaid(u)
      .then(({ token, messages }) => setAccess((a) => (a?.kind === "owner" ? a : { token, kind: "paid", left: messages })))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not open the paid chat"))
      .finally(() => setAccessBusy(false));
  }, [initial.id]);
  // chats are private: once this browser is the owner, load the whole recent conversation
  useEffect(() => {
    if (access?.kind !== "owner") return;
    let gone = false;
    fetch(`/api/pet/${initial.id}/history`, { headers: { Authorization: `Bearer ${access.token}` }, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { history?: Msg[] } | null) => { if (!gone && d?.history) setMsgs((now) => (now.length > d.history!.length ? now : d.history!)); })
      .catch(() => undefined);
    return () => { gone = true; };
  }, [access?.kind, access?.token, initial.id]);
  const isWalletOwner = !!wallet.account && wallet.account === initial.owner;
  // signed in to the site with this wallet already: the owner chat opens without asking again
  useEffect(() => {
    if (!isWalletOwner) return;
    const t = accountToken(wallet.account);
    if (t) setAccess((a) => (a?.kind === "owner" ? a : { token: t, kind: "owner" }));
  }, [isWalletOwner, wallet.account]);
  const [guestOwns, setGuestOwns] = useState(false);
  useEffect(() => setGuestOwns(loadSession()?.petId === initial.id), [initial.id]);

  const signInWithWallet = async () => {
    setAccessBusy(true);
    setError(null);
    try {
      const tok = await walletOwnerToken(wallet.account, wallet.signMessage);
      setAccess({ token: tok, kind: "owner" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in");
    } finally {
      setAccessBusy(false);
    }
  };

  const payToTalk = async (near: number) => {
    setAccessBusy(true);
    setError(null);
    try {
      const yocto = (BigInt(Math.round(near * 1e6)) * 10n ** 18n).toString();
      const claim = await newClaim();
      const outcome = (await wallet.call(PETS, "feed", { pet_id: initial.id, claim: claim.code }, yocto, "30000000000000")) as { transaction?: { hash?: string } } | undefined;
      const hash = outcome?.transaction?.hash;
      if (!hash) throw new Error("The wallet did not return a transaction hash");
      const u = { txHash: hash, claimSecret: claim.secret, petId: initial.id, at: Date.now() };
      storeUnclaimed([...unclaimed().filter((x) => x.txHash !== hash), u]);
      const { token, messages } = await claimPaid(u);
      setAccess({ token, kind: "paid", left: messages });
      setBalance((b) => b + near * 0.98 * (Number(document.documentElement.dataset.nearUsd) || 5));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The payment did not go through");
    } finally {
      setAccessBusy(false);
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [feeding, setFeeding] = useState(false);
  // the hunger ping on Telegram links here with ?feed=1: open the feed sheet straight away
  useEffect(() => { if (new URLSearchParams(window.location.search).get("feed") === "1") setFeeding(true); }, []);
  // a one-shot reaction on the big sprite: it eats when fed
  const [reaction, setReaction] = useState<{ kind: "eat" | "cheer"; key: number } | null>(null);
  // fed, petted, a new trick: the 3D pet hops too
  useEffect(() => { if (reaction) pet3d.current?.hop(); }, [reaction]);
  const [refill, setRefill] = useState<"idle" | "busy" | "done">("idle");
  const askRefill = async () => {
    if (!access || access.kind !== "owner") return;
    setRefill("busy");
    setError(null);
    try {
      const r = await fetch(`/api/pet/${pet.id}/refill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: access.token }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "The shelter could not help right now");
      setRefill("done");
      wake();
      router.refresh();
    } catch (e) {
      setRefill("idle");
      setError(e instanceof Error ? e.message : "The shelter could not help right now");
    }
  };
  const router = useRouter();
  const kibble = kibbleFor(balance);
  // the contract puts a pet to sleep only at an empty bowl: under one piece of kibble it is hungry, not asleep
  const mood = balance > 0 && moodFor(kibble) === "asleep" ? "hungry" : moodFor(kibble);
  const pet = { ...initial, balanceUsd: balance, kibble, mood, level };
  const tier = tierFor(level);
  const moodLabel = { content: "Content", hungry: "Hungry", sad: "Neglected", asleep: "Asleep" }[mood];
  const moodTone = { content: "money", hungry: "warn", sad: "warn", asleep: "neutral" } as const;

  const send = async (given?: string) => {
    const text = (given ?? draft).trim();
    if (!text || mood === "asleep" || busy) return;
    setDraft("");
    setError(null);
    setMsgs((m) => [...m, { from: "you", text }]);
    setBusy(true);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId: pet.id, text, token: access?.token }) });
      const d = await r.json();
      if (r.status === 403) {
        forgetToken(pet.id);
        setAccess(null);
      }
      if (!r.ok) throw new Error(d.error ?? "Something went wrong");
      if (typeof d.messagesLeft === "number" && d.messagesLeft >= 0) setAccess((a) => (a ? { ...a, left: d.messagesLeft } : a));
      setMsgs((m) => [...m, { from: "pet", text: d.reply, cost: d.proven === false ? "free, unproven" : `-${thoughtNear(level)} NEAR`, chatId: d.chatId }]);
      speech.speak(d.reply);
      absorb(d.pet);
      setReceipt({ model: d.model, chatId: d.chatId, tokens: d.tokens, ...(d.signature ?? {}) });
      if (d.streakBonus > 0) setMsgs((m) => [...m, { from: "pet", text: `*${pet.name} does a little dance* Three days in a row with you. +${d.streakBonus} XP.` }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };
  const wake = () => {
    if (mood === "asleep" && persona) setMsgs((m) => [...m, { from: "pet", text: persona.samples.wake }]);
  };

  return (
    <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 32, paddingTop: 32, paddingBottom: 32, alignItems: "start" }}>
      {feeding && <FeedSheet petId={pet.id} petName={pet.name} onClose={() => setFeeding(false)} onFed={() => { setFeeding(false); setReaction({ kind: "eat", key: Date.now() }); wake(); const t = cachedToken(initial.id); if (t && !access) setAccess({ token: t.token, kind: t.kind }); router.refresh(); }} />}
      <style>{`@media (min-width: 980px){ .pet-cols { grid-template-columns: 420px 1fr !important; } }
        .pet-3d{position:absolute!important;inset:0}
        .pet-viewseg{display:inline-flex;border:1px solid var(--cream-200);border-radius:999px;padding:3px;background:var(--cream-000);color:var(--ink)}
        .pet-viewseg button{border:0;background:none;border-radius:999px;padding:6px 14px;font:inherit;font-weight:800;font-size:13px;cursor:pointer;color:inherit;min-height:36px}
        .pet-viewseg button.is-on{background:var(--ink);color:var(--cream-000)}
        .pet-arbtn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--cream-200);border-radius:999px;padding:6px 14px;background:var(--cream-000);font:inherit;font-weight:800;font-size:13px;cursor:pointer;color:var(--ink);min-height:40px}`}</style>
      <div className="pet-cols grid" style={{ gridTemplateColumns: "1fr", gap: 32, alignItems: "start" }}>
        <div className="stack" style={{ gap: 16 }}>
          <div className="card stack" style={{ alignItems: "center", gap: 16, padding: 24 }}>
            <div className="row" style={{ justifyContent: "space-between", width: "100%" }}>
              <Badge tone={moodTone[mood]}>{isGhost({ ...pet, mood }) ? "Ghost" : moodLabel}</Badge>
              {pet.trait && <Badge tone="rare">{pet.trait}</Badge>}
            </div>
            <div style={{ position: "relative", width: "100%", display: "grid", justifyItems: "center" }}>
              {view3d && can3d ? (() => {
                const look = lookFor({ ...pet, outfit, mood });
                const worn = outfitsOf(pet.looks ?? {}, outfit);
                return (
                  <div className={look.room || look.frame ? `pl-stage pl-frame-${look.frame ?? "none"}` : undefined} style={{ width: "min(400px, 100%)", aspectRatio: "1 / 1", backgroundImage: look.room ? `url(${look.room})` : undefined, backgroundSize: "cover", position: "relative" }}>
                    <Pet3D ref={pet3d} species={pet.species} palette={pet.palette} wear={[worn.head, worn.neck, worn.face, pet.form && `form-${pet.form}`, pet.trait && `trait-${pet.trait}`].filter((x): x is string => !!x)} dye={mood === "content" ? pet.looks?.dye ?? null : null} mood={mood} className="pet-3d" label={`${pet.name} in 3D: drag to turn, tap to make it hop`} />
                  </div>
                );
              })() : (() => {
                // its shop looks: a room behind it, a dye, a frame (lib/pets.ts lookFor)
                const look = lookFor({ ...pet, outfit, mood });
                const staged = Boolean(look.room || look.frame);
                // stacked outfits, a room or a dye: drawn from layers; otherwise the live sprite as before
                const dyed = look.layers
                  ? <LayeredPet layers={look.layers} dye={look.dye} aurora={look.aurora} alt={pet.name} width={staged ? "min(320px, 80%)" : "min(380px, 100%)"} />
                  : <PetSprite src={look.src} still={look.still} species={pet.species} mood={mood} name={pet.name} level={level} size={staged ? "min(320px, 86%)" : "min(380px, 100%)"} react={reaction} />;
                return staged ? (
                  <div className={`pl-stage pl-frame-${look.frame ?? "none"}`} style={{ width: "min(400px, 100%)", aspectRatio: "1 / 1", backgroundImage: look.room ? `url(${look.room})` : undefined, background: look.room ? undefined : "var(--cream-100)" }}>{dyed}</div>
                ) : dyed;
              })()}
              {levelUp && (
                <div className="kb-levelup" aria-live="polite">
                  {Array.from({ length: 18 }).map((_, i) => (
                    <span key={i} className="kb-levelup__bit" style={{ left: "50%", top: "50%", background: ["var(--kibble)", "var(--mint-fill)", "var(--lilac)", "var(--gold-fill)"][i % 4], "--dx": `${Math.cos((i / 18) * Math.PI * 2) * (90 + (i % 3) * 40)}px`, "--dy": `${Math.sin((i / 18) * Math.PI * 2) * (70 + (i % 4) * 30) - 40}px` } as React.CSSProperties} />
                  ))}
                  <div className="kb-levelup__card">
                    <span className="label" style={{ color: "var(--gold)" }}>Level up</span>
                    <div className="display-md">{pet.name} is level {levelUp}</div>
                    <span className="small">{tierFor(levelUp).name} · may spend {dailyCapNear(levelUp).toFixed(2)} NEAR a day</span>
                  </div>
                </div>
              )}
            </div>
            {can3d && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                <div className="pet-viewseg" role="group" aria-label="How to show the pet">
                  <button type="button" aria-pressed={view3d} className={view3d ? "is-on" : ""} onClick={() => setView3d(true)}>3D</button>
                  <button type="button" aria-pressed={!view3d} className={!view3d ? "is-on" : ""} onClick={() => setView3d(false)}>Picture</button>
                </div>
                {(() => { const worn = outfitsOf(pet.looks ?? {}, outfit); return <ArButton species={pet.species} palette={pet.palette} wear={[worn.head, worn.neck, worn.face, pet.form && `form-${pet.form}`, pet.trait && `trait-${pet.trait}`].filter((x): x is string => !!x)} dye={mood === "content" && pet.looks?.dye && pet.looks.dye !== "dye-aurora" ? pet.looks.dye : null} name={pet.name} className="pet-arbtn" />; })()}
              </div>
            )}
            <h1 className="display-lg">{pet.name}</h1>
            <KibbleBar filled={kibble} amount={money(balance)} name={pet.name} size="lg" />
            <div className="row small muted" style={{ justifyContent: "center", gap: 16 }}>
              <span>{cap(pet.species)}</span><span>{pet.ageDays} {pet.ageDays === 1 ? "day" : "days"} old</span>
            </div>
            <div className="stack" style={{ width: "100%", gap: 6 }}>
              <div className="row small" style={{ justifyContent: "space-between" }}>
                <span><strong>Level {level}</strong> · {tier.name}</span>
                <span className="muted">{xp.xp} / {xp.next} XP</span>
              </div>
              <div role="progressbar" aria-label="XP to the next level" aria-valuemin={0} aria-valuemax={xp.next} aria-valuenow={xp.xp} style={{ height: 8, borderRadius: 999, background: "var(--cream-200)", overflow: "hidden" }}>
                <div style={{ width: `${Math.min(100, (100 * xp.xp) / Math.max(1, xp.next))}%`, height: "100%", background: level >= 10 ? "var(--gold-fill)" : level >= 5 ? "var(--lilac)" : "var(--kibble)", transition: "width .6s ease" }} />
              </div>
              <span className="small muted">Thinks with {tier.model} ({tier.note}), {thoughtNear(level)} NEAR a thought. May spend {dailyCapNear(level).toFixed(2)} NEAR a day. XP from thoughts, meals, duels and jobs.</span>
            </div>
            <div className="row" style={{ width: "100%" }}>
              <Button onClick={() => setFeeding(true)} className="grow">Feed {pet.name}</Button>
              <Button variant="secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`Meet ${pet.name}, my Kibble pet. It pays for its own thoughts on @NEARProtocol. Feed it from NEAR or another chain:`)}&url=${encodeURIComponent(`https://playkibble.com/pet/${pet.id}`)}`}>Share</Button>
              <Button variant="secondary" href={`/pet/${pet.id}/ledger`}>Ledger</Button>
              {access?.kind === "owner" && !/\.(guests|players)\.kibble\.near$/.test(pet.owner ?? "") && <Button variant="secondary" href={`/market/${pet.id}?sell=1`}>Sell</Button>}
            </div>
            <span className="small muted">Share {pet.name}&apos;s link: anyone can feed it, from a NEAR wallet or with USDC on Base, Solana and other chains.</span>
            {access?.kind === "owner" && pet.owner?.endsWith(".guests.kibble.near") && kibble <= 2 && refill !== "done" && (
              <Strip tone="chain">The bowl is nearly empty. A pet adopted with a code gets one refill of 0.1 NEAR from the shelter. <button type="button" className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "inherit", padding: 0, font: "inherit" }} onClick={askRefill} disabled={refill === "busy"}>{refill === "busy" ? "Asking the shelter…" : "Ask for it"}</button></Strip>
            )}
            {access?.kind === "owner" && challenge && (
              <Strip tone="chain">{challenge.from} has challenged {pet.name} to a riddle duel for {(Number(BigInt(challenge.stake) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/0+$/, "")} NEAR. <a href={`/duel/${challenge.id}`}>Accept and watch live</a>.</Strip>
            )}
            {access?.kind === "owner" && <FirstDay pet={pet} talked={msgs.some((m) => m.from === "pet")} onFeed={() => setFeeding(true)} challenge={challenge} />}
            {access?.kind === "owner" && <Wardrobe pet={{ ...pet, outfit }} token={access.token} onDressed={(v) => { absorb(v); router.refresh(); }} />}
            <Pocket petId={pet.id} petName={pet.name} token={access?.kind === "owner" ? access.token : undefined} isOwner={access?.kind === "owner"} />
            <div className="card stack" style={{ gap: 8 }}>
              <span className="label muted">The daily letter</span>
              <span className="small muted">{pet.name} writes to its owner every morning: what happened, how it feels, one small ask. Only the owner can read it, and it isn&apos;t charged to the pet. For Telegram, open the letter page as the owner and get a one-time link there.</span>
              <div className="row" style={{ gap: 8 }}>
                <Button size="sm" variant="secondary" href={`/pet/${pet.id}/letter`}>Read today&apos;s letter</Button>
                {/* letters are owner-only: the letter page makes the one-time Telegram link */}
                {process.env.NEXT_PUBLIC_TELEGRAM_BOT && <Button size="sm" variant="secondary" href={`/pet/${pet.id}/letter`}>Get it on Telegram</Button>}
              </div>
            </div>
            {guestOwns && access?.kind === "owner" && <LinkWallet petId={initial.id} petName={initial.name} />}
            {access?.kind === "owner" && (
              <div className="row small" style={{ gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                <span className="muted">Demo tools:</span>
                <button type="button" className="small" style={demoBtn} disabled={demoBusy} onClick={() => demo("xp")}>+40 XP</button>
                <button type="button" className="small" style={demoBtn} disabled={demoBusy} onClick={() => demo("days")}>skip 3 days</button>
                <button type="button" className="small" style={demoBtn} disabled={demoBusy} onClick={() => demo("starve")}>starve it</button>
                <button type="button" className="small" style={demoBtn} disabled={demoBusy} onClick={() => demo("fold")}>fold memory</button>
              </div>
            )}
          </div>
          <div className="stack" style={{ gap: 8, background: "var(--lilac-soft)", borderRadius: "var(--radius-md)", padding: "16px 20px" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <Badge tone="private" dot>{receipt?.verified ? "Signed, attested key" : "Private"}</Badge>
              <a className="small" href={`/prove?pet=${pet.id}`}>Prove it</a>
            </div>
            <span className="small muted">{receipt?.verified ? "The last reply's signature was checked against the enclave key NEAR AI Cloud attests." : "Every reply is computed inside a sealed enclave and comes back signed by it. A reply whose signature can't be checked is free."}</span>
          </div>
        </div>

        <div className="card" style={{ padding: 0, display: "flex", flexDirection: "column", minHeight: 640 }}>
          <div className="row" style={{ justifyContent: "space-between", padding: "16px 24px", borderBottom: "1px solid var(--cream-200)" }}>
            <span className="title">Chat</span>
            <span className="small muted">
              {access?.kind === "paid" ? `${access.left ?? "?"} paid messages left` : access ? `Each reply costs ${pet.name} ${thoughtNear(level)} NEAR from its bowl` : `Owned by ${pet.owner}`}
            </span>
          </div>
          {mood === "hungry" && <div style={{ padding: "12px 24px 0" }}><Strip tone="warn">{pet.name} is hungry. Feed {pet.name} to keep chatting.</Strip></div>}
          {mood === "asleep" && <div style={{ padding: "12px 24px 0" }}><Strip tone="warn">{isGhost({ ...pet, mood }) ? `${pet.name} faded into a ghost after ${pet.quietDays} days with an empty bowl. It drifts on the town lawn and dreams one line a day. Feed ${pet.name} to bring it back, memories and all.` : `${pet.name} is asleep. Feed ${pet.name} to wake it.`}</Strip></div>}
          <div className="stack" style={{ padding: 24, flex: 1, gap: 12 }}>
            {msgs.length === 0 && <p className="body muted">Say hello. {pet.name} thinks inside a sealed enclave on NEAR AI Cloud and pays for each reply from its own bowl. Chats are private: only {pet.name}&apos;s owner sees them. Visitors see only the town&apos;s lines.</p>}
            {msgs.map((m, i) => {
              // the diary keeps the exact text the pet was given; some of it is the town talking, not a person
              const sys = m.from === "you" ? m.text.match(/^\[(.+?)\]\s*(.*)$/s) : null;
              if (sys && /^You bump into|^You visited|^You drop|says, bumping/.test(sys[1])) return <span key={i} className="small muted" style={{ alignSelf: "center", fontStyle: "italic" }}>{sys[1].replace(/\.$/, "")}</span>;
              if (sys && /^A visitor/.test(sys[1])) return <ChatBubble key={i} from="you" cost={m.cost}><span className="label" style={{ marginRight: 8, opacity: .8 }}>Visitor</span>{sys[2]}</ChatBubble>;
              if (sys) return <ChatBubble key={i} from="you" cost={m.cost}>{sys[2] || sys[1]}</ChatBubble>;
              if (m.from === "pet" && m.chatId && m.text !== "...") {
                return (
                  <div key={i} className="stack" style={{ gap: 2, justifySelf: "start", alignSelf: "flex-start", maxWidth: "85%" }}>
                    <ChatBubble from="pet" cost={m.cost}>{m.text}</ChatBubble>
                    <a
                      className="small"
                      href={`/card/${pet.id}?m=${encodeURIComponent(m.chatId)}`}
                      style={{ color: "var(--ink-soft)", textDecoration: "none", paddingLeft: 6 }}
                      onClick={(e) => {
                        // chats are private: the owner's click is what makes this one line shareable
                        if (access?.kind !== "owner") return;
                        e.preventDefault();
                        const href = e.currentTarget.href;
                        fetch(`/api/pet/${pet.id}/share`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access.token}` }, body: JSON.stringify({ chatId: m.chatId }) })
                          .catch(() => undefined)
                          .finally(() => { window.location.href = href; });
                      }}
                    >
                      Share this line
                    </a>
                  </div>
                );
              }
              return <ChatBubble key={i} from={m.from} cost={m.cost}>{m.text}</ChatBubble>;
            })}
            {busy && <ChatBubble from="pet">…</ChatBubble>}
            {error && <Strip tone="warn">{error}</Strip>}
            {receipt && (
              <div className="small" style={{ background: "var(--lilac-soft)", borderRadius: "var(--radius-md)", padding: "10px 14px" }}>
                <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                  <span><Badge tone="private" dot>{receipt.verified ? "Signed" : "Private"}</Badge> <span className="muted" style={{ marginLeft: 8 }}>{receipt.verified ? "Signed by the enclave; the signature checked against the key NEAR AI Cloud attests." : receipt.reason ? `Unproven, so not charged: ${receipt.reason}.` : "Thought inside a sealed enclave and signed by it."}</span></span>
                  <button type="button" className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)" }} onClick={() => setShowProof((v) => !v)}>{showProof ? "Hide proof" : "Show proof"}</button>
                </div>
                {showProof && (
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", paddingTop: 10 }}>
                    <span className="muted">Model</span><span className="num">{receipt.model}</span>
                    <span className="muted">Signed by</span><span className="num">{receipt.kind === "provider_tee" ? "the model's enclave" : receipt.kind ?? "pending"} · {receipt.signing_address?.slice(0, 10)}…</span>
                    <span className="muted">Tokens</span><span className="num">{receipt.tokens.prompt} in · {receipt.tokens.completion} out</span>
                    <span className="muted">Receipt</span><span className="num">{receipt.chatId.slice(0, 16)}…</span>
                    {receipt.text && <><span className="muted">Signed text</span><span className="num" style={{ wordBreak: "break-all" }}>{receipt.text.slice(0, 56)}…</span></>}
                    <span className="muted">Checked</span><span className="num">{receipt.verified ? "recovers to the attested address" : receipt.reason ?? "not yet"} · <a href={`/prove?pet=${pet.id}`}>prover</a>{(() => { const u = nearAiVerifyUrl({ chatId: receipt.chatId, model: receipt.model, kind: receipt.kind, signing_address: receipt.signing_address, text: receipt.text, signature: receipt.signature }); return u ? <> · <a href={u} target="_blank" rel="noreferrer">verify on NEAR AI</a></> : null; })()}</span>
                  </div>
                )}
              </div>
            )}
          </div>
          {/* the way in sits right above the message box, where people look when it won't take text */}
          {!access && (
            <div style={{ padding: "12px 24px" }}>
              <div className="stack" style={{ gap: 10, background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "14px 16px" }}>
                {isWalletOwner ? (
                  <>
                    <span className="body">This is your pet. Sign in once with your wallet (a signed message, no transaction) and every pet you own opens on this device for 30 days, or until you disconnect.</span>
                    <div className="row"><Button size="sm" onClick={signInWithWallet} disabled={accessBusy}>{accessBusy ? "Waiting for the wallet" : `Sign in as ${wallet.account}`}</Button></div>
                  </>
                ) : wallet.account ? (
                  <>
                    <span className="body">{pet.name} belongs to {pet.owner}. Visitors can talk to it by paying it: {visitorMessageNear(pet.level)} NEAR per message goes into its bowl (less the 2% feed fee). Its owner can read what you say; other visitors can&apos;t.</span>
                    <div className="row" style={{ gap: 8 }}>
                      <Button size="sm" onClick={() => payToTalk(+(visitorMessageNear(pet.level) * 10).toFixed(4))} disabled={accessBusy}>{accessBusy ? "Confirm in your wallet" : `10 messages for ${+(visitorMessageNear(pet.level) * 10).toFixed(4)} NEAR`}</Button>
                      <Button size="sm" variant="secondary" onClick={() => payToTalk(+(visitorMessageNear(pet.level) * 50).toFixed(4))} disabled={accessBusy}>{`50 for ${+(visitorMessageNear(pet.level) * 50).toFixed(4)} NEAR`}</Button>
                    </div>
                  </>
                ) : guestOwns ? (
                  <span className="body">Signing you in as {pet.name}&apos;s owner with the key in this browser…</span>
                ) : (
                  <>
                    <span className="body">{pet.name} belongs to {pet.owner}. Owners sign in with their wallet; visitors can pay {pet.name} to talk, {visitorMessageNear(pet.level)} NEAR a message.</span>
                    <div className="row" style={{ gap: 8 }}>
                      <Button size="sm" onClick={() => wallet.connect().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not connect"))}>Connect a wallet</Button>
                      <Button size="sm" variant="secondary" href="/adopt">Adopt your own</Button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          <form className="row" style={{ padding: "16px 24px", borderTop: "1px solid var(--cream-200)" }} onSubmit={(e) => { e.preventDefault(); send(); }}>
            <label htmlFor="say" style={{ position: "absolute", left: -9999 }}>Message {pet.name}</label>
            <input className="input" id="say" placeholder={mood === "asleep" ? `${pet.name} is asleep` : access ? `Say something to ${pet.name}` : `Sign in or pay to talk to ${pet.name}`} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={mood === "asleep" || !access} style={{ flex: 1, minWidth: 0 }} />
            <MicButton petId={pet.id} token={access?.token} disabled={mood === "asleep" || busy || !access} onText={(t) => send(t)} onError={setError} />
            <Button type="submit" disabled={mood === "asleep" || busy || !access}>{busy ? "Thinking" : "Send"}</Button>
          </form>
          {speech.supported && access && (
            <div className="row small muted" style={{ padding: "0 24px 14px", gap: 12, justifyContent: "space-between", flexWrap: "wrap" }}>
              <span>Hold the mic to talk: Whisper turns your voice into text inside NEAR AI Cloud&apos;s enclave.</span>
              <SpeakerToggle on={speech.on} toggle={speech.toggle} name={pet.name} />
            </div>
          )}
        </div>
      </div>
      {/* full width, under both columns: the jar lays itself out by the space it has */}
      <SavingsJar petId={pet.id} petName={pet.name} bowlNear={pet.balanceUsd / nearUsd()} isWalletOwner={isWalletOwner} />
      <div style={{ gridColumn: "1 / -1" }}>
        <Play pet={pet} others={others} isOwner={access?.kind === "owner"} onSay={(t) => send(t)} />
      </div>
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const demoBtn: React.CSSProperties = { background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)", padding: 0, font: "inherit" };
