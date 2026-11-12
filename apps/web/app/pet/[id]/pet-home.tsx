"use client";

import { newClaim } from "@/lib/claim-code";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FeedSheet } from "./feed-sheet";
import { Play } from "./play";
import { LinkWallet } from "./link-wallet";
import { FirstDay } from "./first-day";
import { Wardrobe } from "./wardrobe";
import { Pocket } from "./pocket";
import { SavingsJar } from "./savings-jar";
import { StreakCard } from "./streak-card";
import { CircleCard } from "./circle-card";
import { RivalryCard } from "./rivalry-card";
import { CompeteCard } from "./compete-card";
import { Diary } from "./diary";
import { MicButton, SpeakerToggle, useSpeech } from "./voice";
import { focusSession, loadSession } from "@/lib/session";
import { Badge, Button, ChatBubble, PetSprite, Strip } from "@/components/kibble";
import { LayeredPet } from "@/components/layered-pet";
import { Pet3D, type Pet3DHandle } from "@/components/pet3d/pet3d-lazy";
import { ArButton } from "@/components/pet3d/ar-button";
import { has3d } from "@/lib/pet3d";
import { outfitsOf } from "@/lib/looks";
import { dailyCapNear, isGhost, visitorMessageNear, kibbleFor, money, moodFor, nearUsd, personalityFor, lookFor, renderFor, roomArt, thoughtNear, tierFor, yoctoToUsdClient, type Pet } from "@/lib/pets";
import { accountToken, cachedToken, forgetToken, guestOwnerToken, paidToken, walletOwnerToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";
import { nearAiVerifyUrl } from "@/lib/near-ai-verify";
import { preferSealed, sealedPreferred, sendSealed, withSealedCopies, type EnclaveKey } from "./sealed-chat";

type Msg = { from: "pet" | "you"; text: string; cost?: string; chatId?: string; errandHref?: string; sealed?: boolean };

/** The pet home, "Cozy Den" (Isaac, 1 Nov): the pet in its room, three vitals, four tabs (Talk, Money,
 *  Life, Style) and one action bar (Feed, Talk, Play). Every reply is a real thought in a NEAR AI Cloud
 *  enclave, charged to the pet on chain. Owners and visitors see different tabs: nothing a visitor can't
 *  use is shown to them. */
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

type Tab = "talk" | "money" | "life" | "style";
const TABS: Array<{ id: Tab; label: string }> = [{ id: "talk", label: "Talk" }, { id: "money", label: "Money" }, { id: "life", label: "Life" }, { id: "style", label: "Style" }];
/** NEAR as people write it: 1 NEAR, 0.05 NEAR (never "1." or trailing zeros). */
const nearStr = (n: number) => `${+n.toFixed(4)}`;

/** Won – lost (– drawn): the rating's count when it has seen more duels than the pets contract's counters. */
function recordOf(pet: { duelWins: number; duelLosses: number }, skill?: { games: number; wins?: number; losses?: number; draws?: number } | null): string {
  if (skill?.wins !== undefined && skill.losses !== undefined && skill.games > pet.duelWins + pet.duelLosses) return `${skill.wins} – ${skill.losses}${skill.draws ? ` – ${skill.draws}` : ""}`;
  return `${pet.duelWins} – ${pet.duelLosses}`;
}

export function PetHome({ pet: initial, history = [], lastReceipt = null, others = [], challenge = null, skill = null, life = null, proof = null, refillable = false }: { pet: Pet; live?: boolean; /** a code-adopted guest pet: the shelter fills its bowl once */ refillable?: boolean; history?: Msg[]; lastReceipt?: Receipt | null; others?: Pet[]; challenge?: Challenge | null; skill?: { rating: number; games: number; form?: string; wins?: number; losses?: number; draws?: number } | null; life?: ReactNode; proof?: ReactNode }) {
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
  // a refreshed page brings the chain's numbers: take them (they used to be copied once, so a feed never showed)
  useEffect(() => { setBalance(initial.balanceUsd); }, [initial.balanceUsd]);
  useEffect(() => { setLevel((l) => Math.max(l, initial.level)); setXp({ xp: initial.xp, next: initial.xpToNext }); }, [initial.level, initial.xp, initial.xpToNext]);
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
  // sealed chat (Isaac's pick A, 10 Nov): the owner's choice, remembered on this device
  const [sealedOn, setSealedOn] = useState(false);
  const [enclave, setEnclave] = useState<EnclaveKey | null>(null);
  useEffect(() => { setSealedOn(sealedPreferred()); }, []);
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
      .then((d: { history?: Msg[] } | null) => { if (!gone && d?.history) { const h = withSealedCopies(d.history); setMsgs((now) => (now.length > h.length ? now : h)); } })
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
  // an earlier guest pet kept in this browser becomes the current one on its own page, so its keys act for it
  useEffect(() => setGuestOwns((focusSession(initial.id) ?? loadSession())?.petId === initial.id), [initial.id]);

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
      const outcome = (await wallet.call(PETS, "feed", { pet_id: initial.id, claim: claim.code }, yocto, "30000000000000")) as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined;
      // some wallets answer with the outcome only: its id is the transaction hash
      const hash = outcome?.transaction?.hash ?? outcome?.transaction_outcome?.id;
      if (!hash) throw new Error("The wallet did not return a transaction hash");
      const u = { txHash: hash, claimSecret: claim.secret, petId: initial.id, at: Date.now() };
      storeUnclaimed([...unclaimed().filter((x) => x.txHash !== hash), u]);
      const { token, messages } = await claimPaid(u);
      setAccess({ token, kind: "paid", left: messages });
      refreshSoon();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The payment did not go through");
    } finally {
      setAccessBusy(false);
    }
  };
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [error, setError] = useState<string | null>(null);
  const [feeding, setFeeding] = useState(false);
  const [tab, setTab] = useState<Tab>("talk");
  // the tab follows the address's #hash, on load and when a link on the page changes it
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); if (TABS.some((t) => t.id === h)) { setTab(h as Tab); return true; } return false; };
    // arriving on a tab's address (#style from the home page's AR section): show that tab, not the top of the page
    if (read()) setTimeout(() => document.getElementById("den-tab-talk")?.parentElement?.scrollIntoView({ block: "start" }), 60);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const pick = (t: Tab) => { setTab(t); try { window.history.replaceState(null, "", `#${t}`); } catch { /* ignore */ } };
  const sayRef = useRef<HTMLInputElement>(null);
  /** A feed or a payment takes a moment to land: read the chain now and twice more. */
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };
  // nothing scheduled here runs after the page is left (a refresh of the next page, say)
  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  const refreshSoon = () => { router.refresh(); later(() => router.refresh(), 4000); later(() => router.refresh(), 10000); };
  // the hunger ping on Telegram links here with ?feed=1: open the feed sheet straight away
  // (and ?feed=1 is taken off the address, so a reload after closing the sheet doesn't open it again)
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("feed") !== "1") return;
    setFeeding(true);
    url.searchParams.delete("feed");
    try { window.history.replaceState(null, "", url.pathname + url.search + url.hash); } catch { /* ignore */ }
  }, []);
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
      if (!r.ok || !d.ok) throw new Error(d.error ?? "The shelter could not help right now");
      setRefill("done");
      wake();
      router.refresh();
    } catch (e) {
      setRefill("idle");
      setError(e instanceof Error ? e.message : "The shelter could not help right now");
    }
  };
  const router = useRouter();
  // the server prices NEAR at a fixed rate and the browser at the live one: until it has mounted, the page
  // shows the server's kibble and mood, so the two renders agree
  const kibble = mounted ? kibbleFor(balance) : initial.kibble;
  // the contract puts a pet to sleep only at an empty bowl: under one piece of kibble it is hungry, not asleep
  // "sad" is the contract's neglect (no care for days), not a bowl level: kibble alone would read it as content
  // (7 Nov scan: Isaac #6 showed "Happy and well fed" while the chain said sad)
  const fromBowl = balance > 0 && moodFor(kibble) === "asleep" ? "hungry" : moodFor(kibble);
  const mood = !mounted ? initial.mood : initial.mood === "sad" && fromBowl === "content" ? "sad" : fromBowl;
  const pet = { ...initial, balanceUsd: balance, kibble, mood, level };
  const tier = tierFor(level);
  const moodLabel = { content: "Content", hungry: "Hungry", sad: "Neglected", asleep: "Asleep" }[mood];
  const moodTone = { content: "money", hungry: "warn", sad: "warn", asleep: "neutral" } as const;

  const send = async (given?: string) => {
    const text = (given ?? draft).trim();
    if (!text || mood === "asleep" || busy) return;
    setDraft("");
    setError(null);
    const seal = sealedOn && access?.kind === "owner";
    setMsgs((m) => [...m, { from: "you", text, ...(seal ? { sealed: true } : {}) }]);
    setBusy(true);
    try {
      let r: { ok: boolean; status: number }, d;
      if (seal) {
        const out = await sendSealed(pet.id, access!.token, text);
        r = { ok: out.status >= 200 && out.status < 300, status: out.status };
        d = out.d as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
        setEnclave(out.key);
      } else {
        const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId: pet.id, text, token: access?.token }) });
        r = res;
        d = await res.json().catch(() => ({}));
        if (!res.ok && !d.error && res.status >= 500) d.error = `${pet.name} couldn't answer just now. Try again in a moment.`;
      }
      if (r.status === 403 && !/sealed chat/i.test(d.error ?? "")) {
        forgetToken(pet.id);
        setAccess(null);
      }
      // 429 is the hourly cap, not the token's fault: the token stays, the message says to come back later
      if (r.status === 429) throw new Error(d.error ?? `${pet.name} needs a rest. Come back in a little while.`);
      if (!r.ok) throw new Error(d.error ?? "Something went wrong");
      if (typeof d.messagesLeft === "number" && d.messagesLeft >= 0) setAccess((a) => (a ? { ...a, left: d.messagesLeft } : a));
      setMsgs((m) => [...m, { from: "pet", text: d.reply, cost: d.proven === false ? "free, unproven" : `-${thoughtNear(level)} NEAR`, chatId: d.chatId, errandHref: typeof d.errandHref === "string" ? d.errandHref : undefined, ...(seal ? { sealed: true } : {}) }]);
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

  const isOwner = access?.kind === "owner";
  const closeFeed = useCallback(() => setFeeding(false), []);
  // the diary re-reads once the owner is signed in (its private lines need the token) and after a feed lands
  const [diaryTick, setDiaryTick] = useState(0);
  const onFedRef = useRef<() => void>(() => undefined);
  onFedRef.current = () => { setReaction({ kind: "eat", key: Date.now() }); wake(); const t = cachedToken(initial.id); if (t && !access) setAccess({ token: t.token, kind: t.kind }); refreshSoon(); later(() => setDiaryTick((n) => n + 1), 5000); };
  // stable for the sheet's own effects (they re-ran on every render before: focus jumped, polls restarted)
  const onFed = useCallback(() => onFedRef.current(), []);
  // the NEAR price is only known in the browser (the page's data-near-usd): figures from it wait for the mount,
  // so the server's HTML and the first client render agree
  const bowlNear = mounted ? balance / nearUsd() : null;
  const thoughtsLeft = bowlNear === null ? null : Math.floor(bowlNear / thoughtNear(level));
  const fmtInt = (n: number | null) => (n === null ? "…" : new Intl.NumberFormat("en-US").format(n));
  const worn = outfitsOf(pet.looks ?? {}, outfit);
  const wear = [worn.head, worn.neck, worn.face, pet.form && `form-${pet.form}`, pet.trait && `trait-${pet.trait}`].filter((x): x is string => !!x);
  const moodLine = { content: `Happy and well fed`, hungry: `A little hungry`, sad: `Missing you`, asleep: isGhost({ ...pet, mood }) ? `A ghost, dreaming` : `Fast asleep` }[mood];
  const demoOn = process.env.NEXT_PUBLIC_DEMO_TOOLS === "1";

  return (
    <section className="den wrap">
      {feeding && <FeedSheet petId={pet.id} petName={pet.name} onClose={closeFeed} onFed={onFed} />}

      {/* the room: the pet, how it feels, and a level-up when it happens */}
      <div className="den__stage" data-mood={mood}>
        <span className="den__mood" aria-live="polite"><i aria-hidden="true" />{moodLine}</span>
        {pet.trait && <span className="den__trait"><Badge tone="rare">{pet.trait}</Badge></span>}
        <div className="den__pet">
          {view3d && can3d ? (() => {
            const look = lookFor({ ...pet, outfit, mood });
            return (
              <div className={look.room || look.frame ? `pl-stage pl-frame-${look.frame ?? "none"}` : undefined} style={{ width: "100%", aspectRatio: "1 / 1", backgroundImage: look.room ? `url(${look.room})` : undefined, backgroundSize: "cover", position: "relative" }}>
                <Pet3D ref={pet3d} species={pet.species} palette={pet.palette} wear={wear} dye={mood === "content" ? pet.looks?.dye ?? null : null} mood={mood} className="den__3d" label={`${pet.name} in 3D: drag to turn, tap to make it hop`} />
              </div>
            );
          })() : (() => {
            const look = lookFor({ ...pet, outfit, mood });
            const staged = Boolean(look.room || look.frame);
            const art = look.layers
              ? <LayeredPet layers={look.layers} dye={look.dye} aurora={look.aurora} alt={pet.name} width={staged ? "min(300px, 80%)" : "min(340px, 100%)"} />
              : staged
                ? <PetSprite src={look.src} still={look.still} species={pet.species} mood={mood} name={pet.name} level={level} size="min(300px, 86%)" react={reaction} />
                // in the den: the cut-out, so the pet stands on the rug rather than in a square
                : <PetSprite src={roomArt({ ...pet, outfit, mood })} still species={pet.species} mood={mood} name={pet.name} level={level} size="100%" react={reaction} />;
            return staged ? <div className={`pl-stage pl-frame-${look.frame ?? "none"}`} style={{ width: "100%", aspectRatio: "1 / 1", backgroundImage: look.room ? `url(${look.room})` : undefined, background: look.room ? undefined : "var(--cream-100)" }}>{art}</div> : art;
          })()}
          {levelUp && (
            <div className="kb-levelup" aria-live="polite">
              {Array.from({ length: 18 }).map((_, i) => (
                <span key={i} className="kb-levelup__bit" style={{ left: "50%", top: "50%", background: ["var(--kibble)", "var(--mint-fill)", "var(--lilac)", "var(--gold-fill)"][i % 4], "--dx": `${Math.cos((i / 18) * Math.PI * 2) * (90 + (i % 3) * 40)}px`, "--dy": `${Math.sin((i / 18) * Math.PI * 2) * (70 + (i % 4) * 30) - 40}px` } as React.CSSProperties} />
              ))}
              <div className="kb-levelup__card">
                <span className="label" style={{ color: "var(--gold)" }}>Level up</span>
                <div className="display-md">{pet.name} is level {levelUp}</div>
                <span className="small">{tierFor(levelUp).name} · may think up to {dailyCapNear(levelUp).toFixed(2)} NEAR a day</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="den__id">
        <h1 className="display-lg">{pet.name}</h1>
        {/* two short lines on a phone, the owner cut short if it's long (12 Nov) */}
        <span className="small muted den__meta"><span>#{pet.id} · {cap(pet.species)} · {pet.personality} · {pet.ageDays} {pet.ageDays === 1 ? "day" : "days"} old</span><span className="den__meta-sep"> · </span><span className="den__owner" title={isOwner ? undefined : pet.owner}>{isOwner ? "yours" : `owned by ${pet.owner}`}</span></span>
        <span className="small muted den__brain">Thinks with {tier.model} ({tier.note}), {thoughtNear(level)} NEAR a thought, up to {dailyCapNear(level).toFixed(2)} NEAR a day. XP from thoughts, meals, duels and jobs.</span>
      </div>

      {/* three vitals: the bowl (and how long it lasts), the level, the rating */}
      <div className="den__vitals">
        <a className="den__vital" href={`/pet/${pet.id}/ledger`} aria-label={`Bowl: ${money(balance)}, about ${fmtInt(thoughtsLeft)} thoughts. Open the ledger`}>
          <span className="den__ico den__ico--bowl" aria-hidden="true">🥣</span>
          <span className="den__vtext"><span className="den__vlbl">Bowl</span><b>{money(balance)}</b><span className="den__meter" role="meter" aria-label="How full the bowl is" aria-valuemin={0} aria-valuemax={8} aria-valuenow={mounted ? kibble : initial.kibble}><i style={{ width: `${Math.min(100, ((mounted ? kibble : initial.kibble) / 8) * 100)}%` }} /></span><span className="den__vsub">≈ {fmtInt(thoughtsLeft)} thoughts</span></span>
        </a>
        <div className="den__vital">
          <span className="den__ring" style={{ "--p": `${Math.min(100, (100 * xp.xp) / Math.max(1, xp.next))}` } as React.CSSProperties} role="progressbar" aria-label="XP to the next level" aria-valuemin={0} aria-valuemax={xp.next} aria-valuenow={xp.xp}><b>{level}</b></span>
          <span className="den__vtext"><span className="den__vlbl">Level</span><b>{tier.name}</b><span className="den__vsub">{xp.xp} / {xp.next} XP</span></span>
        </div>
        {/* the rating counts every duel the arena settled; the pets contract's counters began later (5 Nov scan:
            Pickle showed 0 – 0 next to four results), so the fuller record is the one shown */}
        {(() => { const rec = recordOf(pet, skill); return (
        <a className="den__vital" href={`/pet/${pet.id}/ledger?show=duels`} aria-label={`Duels: ${rec}${skill?.games ? `, rated ${skill.rating}` : ""}`}>
          <span className="den__ico den__ico--star" aria-hidden="true">★</span>
          <span className="den__vtext"><span className="den__vlbl">{skill?.games ? "Rated" : "Duels"}</span><b>{skill?.games ? skill.rating : rec}</b><span className="den__vsub">{skill?.games ? `${rec}${skill.form ? ` · ${skill.form}` : ""}` : "no rated duels yet"}</span></span>
        </a>); })()}
      </div>

      {/* what needs the owner now, above everything else */}
      <div className="den__alerts">
        {isOwner && <FirstDay pet={pet} talked={msgs.some((m) => m.from === "pet")} onFeed={() => setFeeding(true)} challenge={challenge} />}
        {isOwner && challenge && <Strip tone="chain">{challenge.from} has challenged {pet.name} to a riddle duel for {nearStr(Number(BigInt(challenge.stake) / 1_000_000_000_000_000_000n) / 1_000_000)} NEAR. <a href={`/duel/${challenge.id}`}>Accept and watch live</a>.</Strip>}
        {isOwner && refillable && kibble <= 2 && refill !== "done" && (
          <div className="den__refill" role="group" aria-label="The shelter's one refill">
            <span className="den__refill-ico" aria-hidden="true">🥣</span>
            <div className="stack" style={{ gap: 4, minWidth: 0, flex: 1 }}>
              <b>The bowl is nearly empty</b>
              <span className="small muted">{pet.name} was adopted with a code, so the shelter fills its bowl once, while its refill jar lasts: about 0.098 NEAR, about {fmtInt(Math.floor(0.098 / thoughtNear(level)))} thoughts. After that, feeding is on you.</span>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <Button onClick={askRefill} disabled={refill === "busy"}>{refill === "busy" ? "Asking the shelter…" : "Ask the shelter (once)"}</Button>
                <Button variant="secondary" onClick={() => setFeeding(true)}>Feed it myself</Button>
              </div>
            </div>
          </div>
        )}
        {refill === "done" && <Strip tone="money">The shelter dropped about 0.098 NEAR of kibble into {pet.name}&apos;s bowl. That was its one refill: next time it&apos;s on you.</Strip>}
        {mood === "sad" && <Strip tone="warn">{pet.name} has gone three days or more without a thought. Talk to it: one reply clears this. Feeding alone does not.</Strip>}
        {mood === "hungry" && <Strip tone="warn">{pet.name} is hungry: under 3 of 8 kibble left. When the bowl is empty it falls asleep and can&apos;t talk until someone feeds it.</Strip>}
        {mood === "asleep" && (pet.abandoned && BigInt(pet.locked ?? "0") === 0n ? (
          // in the shelter: anyone may take it home; its owner can still feed it to keep it
          <div className="den__sleep den__sleep--shelter" role="status">
            <div className="den__sleep-row"><b>{pet.name} is in the shelter</b><span className="small muted">untouched {pet.quietDays ?? 14} days, bowl empty</span></div>
            <span className="small muted">Anyone may take {pet.name} home for its food; it keeps its diary and level. {isOwner ? "Feed it now to keep it yours." : "Its owner can still feed it first."}</span>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {!isOwner && <Button href={`/shelter?take=${pet.id}`}>Take {pet.name} home</Button>}
              <Button variant={isOwner ? "primary" : "secondary"} onClick={() => setFeeding(true)}>Feed {pet.name} to wake it</Button>
            </div>
          </div>
        ) : (
          // asleep: the 14-day clock to the shelter, and one feed by anyone resets it
          <div className="den__sleep" role="status">
            <div className="den__sleep-row"><b>{isGhost({ ...pet, mood }) ? `${pet.name} has faded to a ghost` : `${pet.name} is asleep`}</b><span className="small muted">day {Math.min(14, pet.quietDays ?? 0)} of 14</span></div>
            <span className="den__sleep-bar" role="meter" aria-label="Days asleep before the shelter" aria-valuemin={0} aria-valuemax={14} aria-valuenow={Math.min(14, pet.quietDays ?? 0)}><i style={{ width: `${Math.min(100, ((pet.quietDays ?? 0) / 14) * 100)}%` }} /></span>
            <span className="small muted">{isGhost({ ...pet, mood }) ? `It faded after ${pet.quietDays} quiet days and dreams one line a day. ` : "It dreams one line a day. "}On day 14 it goes to the shelter, where anyone may take it home (never a pet with savings or a used Base pocket). One feed, by anyone, wakes it and keeps it with {isOwner ? "you" : "its owner"}.</span>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Button onClick={() => setFeeding(true)}>Feed {pet.name} to wake it</Button></div>
          </div>
        ))}
      </div>

      <div className="den__tabs" role="tablist" aria-label={`${pet.name}'s rooms`}>
        {TABS.map((t) => <button key={t.id} id={`den-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls={`den-${t.id}`} className={tab === t.id ? "is-on" : ""} onClick={() => pick(t.id)}>{t.label}</button>)}
      </div>

      {/* ---- Talk: the chat, then tricks and visits */}
      <div id="den-talk" role="tabpanel" aria-labelledby="den-tab-talk" hidden={tab !== "talk"} className="den__panel">
        <div className="card den__chat">
          <div className="den__chathead">
            <span className="title">Chat</span>
            <span className="small muted">{access?.kind === "paid" ? `${access.left ?? "?"} paid messages left` : access ? `Each reply costs ${pet.name} ${thoughtNear(level)} NEAR from its bowl` : `Chats are private to ${pet.name}'s owner`}</span>
          </div>
          <div className="den__msgs">
            {msgs.length === 0 && <p className="body muted">Say hello. {pet.name} thinks inside a sealed enclave on NEAR AI Cloud and pays for each reply from its own bowl. Only {pet.name}&apos;s owner sees the chat; visitors see the town&apos;s lines.</p>}
            {msgs.map((m, i) => {
              if (m.sealed) return <div key={i} className={`den__sealed den__sealed--${m.from}`}><ChatBubble from={m.from} cost={m.cost}><span className="den__lock" aria-label="Sealed">🔒</span> {m.text}</ChatBubble></div>;
              const sys = m.from === "you" ? m.text.match(/^\[(.+?)\]\s*(.*)$/s) : null;
              if (sys && /^You bump into|^You visited|^You drop|says, bumping/.test(sys[1])) return <span key={i} className="small muted den__aside">{sys[1].replace(/\.$/, "")}</span>;
              if (sys && /^A visitor/.test(sys[1])) return <ChatBubble key={i} from="you" cost={m.cost}><span className="label" style={{ marginRight: 8, opacity: .8 }}>Visitor</span>{sys[2]}</ChatBubble>;
              if (sys) return <ChatBubble key={i} from="you" cost={m.cost}>{sys[2] || sys[1]}</ChatBubble>;
              if (m.from === "pet" && m.chatId && m.text !== "...") {
                return (
                  <div key={i} className="den__line">
                    <ChatBubble from="pet" cost={m.cost}>{m.text}{m.errandHref && <> <a className="den__link" href={m.errandHref}>Do it as an errand →</a></>}</ChatBubble>
                    <a className="den__share" href={`/card/${pet.id}?m=${encodeURIComponent(m.chatId)}`}
                      onClick={(e) => {
                        // chats are private: the owner's click is what makes this one line shareable
                        if (access?.kind !== "owner") return;
                        e.preventDefault();
                        const href = e.currentTarget.href;
                        fetch(`/api/pet/${pet.id}/share`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access.token}` }, body: JSON.stringify({ chatId: m.chatId }) })
                          .catch(() => undefined)
                          .finally(() => { window.location.href = href; });
                      }}>Share this line</a>
                  </div>
                );
              }
              return <ChatBubble key={i} from={m.from} cost={m.cost}>{m.text}{m.errandHref && <> <a className="den__link" href={m.errandHref}>Do it as an errand →</a></>}</ChatBubble>;
            })}
            {busy && <ChatBubble from="pet">…</ChatBubble>}
            {error && <Strip tone="warn">{error}</Strip>}
            {receipt && (
              <div className="den__receipt small">
                <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                  <span><Badge tone="private" dot>{receipt.verified ? "Signed" : "Private"}</Badge> <span className="muted" style={{ marginLeft: 8 }}>{receipt.verified ? "Signed by the enclave; checked against the key NEAR AI Cloud attests." : receipt.reason ? `Unproven, so not charged: ${receipt.reason}.` : "Thought inside a sealed enclave and signed by it."}</span></span>
                  <button type="button" className="den__link" onClick={() => setShowProof((v) => !v)}>{showProof ? "Hide proof" : "Show proof"}</button>
                </div>
                {showProof && (
                  <div className="den__proofgrid">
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
            <div className="den__way">
              {isWalletOwner ? (
                <>
                  <span className="body">This is your pet. Sign in once with your wallet (a signed message, no transaction) and every pet you own opens on this device for 30 days, or until you disconnect.</span>
                  <div className="row"><Button size="sm" onClick={signInWithWallet} disabled={accessBusy}>{accessBusy ? "Waiting for the wallet" : `Sign in as ${wallet.account}`}</Button></div>
                </>
              ) : wallet.account ? (
                <>
                  <span className="body">{pet.name} belongs to {pet.owner}. Visitors can talk to it by paying it: {visitorMessageNear(pet.level)} NEAR a message goes into its bowl (less the 2% feed fee). Its owner can read what you say; other visitors can&apos;t. Paid messages work in this browser for 7 days.</span>
                  <div className="row" style={{ gap: 8 }}>
                    <Button size="sm" onClick={() => payToTalk(+(visitorMessageNear(pet.level) * 10).toFixed(4))} disabled={accessBusy}>{accessBusy ? "Confirm in your wallet" : `10 messages for ${nearStr(visitorMessageNear(pet.level) * 10)} NEAR`}</Button>
                    <Button size="sm" variant="secondary" onClick={() => payToTalk(+(visitorMessageNear(pet.level) * 50).toFixed(4))} disabled={accessBusy}>{`50 for ${nearStr(visitorMessageNear(pet.level) * 50)} NEAR`}</Button>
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
          )}
          <form className="den__say" onSubmit={(e) => { e.preventDefault(); send(); }}>
            {isOwner && (
              <button type="button" className={`den__sealbtn${sealedOn ? " is-on" : ""}`} aria-pressed={sealedOn} onClick={() => { preferSealed(!sealedOn); setSealedOn(!sealedOn); }}
                title={sealedOn ? "Sealed: encrypted in this browser to the enclave" : "Turn on Sealed: encrypt your messages to the enclave"}>
                <span aria-hidden="true">🔒</span> Sealed <span className="den__sealbtn__dot" aria-hidden="true" />
              </button>
            )}
            <label htmlFor="say" className="sr-only">Message {pet.name}</label>
            <input ref={sayRef} className="input" id="say" placeholder={mood === "asleep" ? `${pet.name} is asleep` : access ? `Say something to ${pet.name}` : `Sign in or pay to talk to ${pet.name}`} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={mood === "asleep" || !access} />
            <MicButton petId={pet.id} token={access?.token} disabled={mood === "asleep" || busy || !access} onText={(t) => send(t)} onError={setError} />
            <Button type="submit" disabled={mood === "asleep" || busy || !access}>{busy ? "Thinking" : "Send"}</Button>
          </form>
          {isOwner && sealedOn && (
            <p className="small den__sealnote">
              <span aria-hidden="true">🔒</span> Sealed: your words are encrypted in this browser to the attested enclave{enclave ? <> <code title={enclave.signingAddress}>{enclave.signingAddress.slice(0, 10)}…</code></> : null}, and the reply is encrypted back to this browser. Kibble&apos;s server can&apos;t read either, and {pet.name} won&apos;t remember it: only this browser keeps a copy. The thought is still charged with its enclave signature.
            </p>
          )}
          {speech.supported && access && (
            <div className="row small muted den__speech">
              <span>Hold the mic to talk: Whisper on NEAR AI Cloud turns your voice into text.{access.kind === "paid" ? " Each recording uses one paid message, its reply another." : ""}</span>
              <SpeakerToggle on={speech.on} toggle={speech.toggle} name={pet.name} />
            </div>
          )}
        </div>
        <div id="den-play"><Play pet={pet} others={others} isOwner={isOwner} canTalk={Boolean(access) && mood !== "asleep"} onSay={(t) => send(t)} /></div>
      </div>

      {/* ---- Money: one panel for everything it has, then the jar and the pocket */}
      <div id="den-money" role="tabpanel" aria-labelledby="den-tab-money" hidden={tab !== "money"} className="den__panel">
        <div className="card den__money">
          <div className="den__coins">
            <div className="den__coin"><span className="den__vlbl">In the bowl</span><b>{money(balance)}</b><span className="den__vsub">{bowlNear === null ? "…" : nearStr(bowlNear)} NEAR · ≈ {fmtInt(thoughtsLeft)} thoughts</span></div>
            <div className="den__coin"><span className="den__vlbl">In savings</span><b>{nearStr(pet.savingsNear ?? 0)} NEAR</b><span className="den__vsub">staked, earning for the bowl</span></div>
            <div className="den__coin"><span className="den__vlbl">Earned so far</span><b>{money(pet.earnedUsd)}</b><span className="den__vsub">from duels, jobs, prizes and breeding fees</span></div>
          </div>
          <span className="small muted">{pet.name} pays {thoughtNear(level)} NEAR for each thought from its bowl, and at most {dailyCapNear(level).toFixed(2)} NEAR a day on thoughts. Anyone can feed it, from a NEAR wallet or with USDC on Base, Solana and other chains.</span>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Button onClick={() => setFeeding(true)}>Feed {pet.name}</Button>
            <Button variant="secondary" href={`/pet/${pet.id}/ledger`}>Ledger: every coin in and out</Button>
            {isOwner && !/\.(guests|players)\.kibble\.near$/.test(pet.owner ?? "") && <Button variant="secondary" href={`/market/${pet.id}?sell=1`}>Sell {pet.name}</Button>}
          </div>
        </div>
        <SavingsJar petId={pet.id} petName={pet.name} bowlNear={bowlNear ?? balance / nearUsd()} isWalletOwner={isWalletOwner} />
        <Pocket petId={pet.id} petName={pet.name} token={isOwner ? access?.token : undefined} isOwner={isOwner} />
      </div>

      {/* ---- Life: its letter, its friends, its record, its memory */}
      <div id="den-life" role="tabpanel" aria-labelledby="den-tab-life" hidden={tab !== "life"} className="den__panel">
        {/* on a phone the brain line lives here, so the vitals fit above the action bar */}
        <span className="small muted den__brain den__brain--life">Thinks with {tier.model} ({tier.note}), {thoughtNear(level)} NEAR a thought, up to {dailyCapNear(level).toFixed(2)} NEAR a day. XP from thoughts, meals, duels and jobs.</span>
        {isOwner && (
          <div className="card den__letter">
            <span className="den__envelope" aria-hidden="true">✉</span>
            <div className="stack" style={{ gap: 6, minWidth: 0 }}>
              <b>Today&apos;s letter from {pet.name}</b>
              <span className="small muted">What happened, how it feels, one small ask. Only you can read it, and it isn&apos;t charged to {pet.name}.</span>
            </div>
            <Button size="sm" href={`/pet/${pet.id}/letter`}>Read it</Button>
          </div>
        )}
        <StreakCard petId={pet.id} petName={pet.name} owner={isOwner} />
        <div className="kb-social">
          <CircleCard petId={pet.id} petName={pet.name} species={pet.species} isOwner={isOwner} />
          <RivalryCard petId={pet.id} />
        </div>
        <CompeteCard petId={pet.id} petName={pet.name} isOwner={isOwner} />
        {life}
        <Diary petId={pet.id} petName={pet.name} refreshKey={`${access?.kind ?? "-"}:${diaryTick}`} />
        <details className="card den__proof">
          <summary><span className="title">Proof &amp; memory</span><span className="small muted">How {pet.name}&apos;s thoughts stay private and checkable</span></summary>
          {proof}
        </details>
        {isOwner && demoOn && (
          <div className="row small" style={{ gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <span className="muted">Demo tools:</span>
            <button type="button" className="den__link" disabled={demoBusy} onClick={() => demo("xp")}>+40 XP</button>
            <button type="button" className="den__link" disabled={demoBusy} onClick={() => demo("days")}>skip 3 days</button>
            <button type="button" className="den__link" disabled={demoBusy} onClick={() => demo("starve")}>starve it</button>
            <button type="button" className="den__link" disabled={demoBusy} onClick={() => demo("fold")}>fold memory</button>
          </div>
        )}
      </div>

      {/* ---- Style: how it looks, and showing it off */}
      <div id="den-style" role="tabpanel" aria-labelledby="den-tab-style" hidden={tab !== "style"} className="den__panel">
        <div className="card den__looks">
          <b>How {pet.name} is shown</b>
          {can3d ? (
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <div className="pet-viewseg" role="group" aria-label="How to show the pet">
                <button type="button" aria-pressed={view3d} className={view3d ? "is-on" : ""} onClick={() => setView3d(true)}>3D</button>
                <button type="button" aria-pressed={!view3d} className={!view3d ? "is-on" : ""} onClick={() => setView3d(false)}>Picture</button>
              </div>
              <ArButton species={pet.species} palette={pet.palette} wear={wear} dye={mood === "content" && pet.looks?.dye && pet.looks.dye !== "dye-aurora" ? pet.looks.dye : null} name={pet.name} className="pet-arbtn" />
            </div>
          ) : <span className="small muted">{pet.name} is shown as its picture.</span>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Button variant="secondary" href={`/card/${pet.id}`}>Its share card</Button>
            <Button variant="secondary" href={`/passport/${pet.id}`}>Its passport</Button>
            <Button variant="secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`Meet ${pet.name}, my Kibble pet. It pays for its own thoughts on @NEARProtocol. Feed it from NEAR or another chain:`)}&url=${encodeURIComponent(`https://playkibble.com/pet/${pet.id}`)}`}>Share on X</Button>
            <Button variant="secondary" href="/shop">Looks shop</Button>
          </div>
        </div>
        {isOwner ? <Wardrobe pet={{ ...pet, outfit }} token={access!.token} onDressed={(v) => { absorb(v); router.refresh(); }} /> : <span className="small muted">Only {pet.name}&apos;s owner dresses it.</span>}
        {guestOwns && isOwner && <LinkWallet petId={initial.id} petName={initial.name} />}
      </div>

      {/* one action bar, always in reach */}
      <div className="den__bar" role="toolbar" aria-label={`Do something with ${pet.name}`}>
        <span className="den__who"><b>{pet.name}</b><span className="small muted">Level {level} · {money(balance)}</span></span>
        <Button className="den__feed" onClick={() => setFeeding(true)}>Feed</Button>
        <button type="button" className="den__act den__act--talk" onClick={() => { pick("talk"); setTimeout(() => { sayRef.current?.scrollIntoView({ block: "center" }); sayRef.current?.focus(); }, 30); }}>Talk</button>
        <button type="button" className="den__act den__act--play" onClick={() => { pick("talk"); setTimeout(() => document.getElementById("den-play")?.scrollIntoView({ block: "start" }), 30); }}>Play</button>
      </div>
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
