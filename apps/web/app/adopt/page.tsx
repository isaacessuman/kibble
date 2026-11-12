"use client";

import { useNameFree } from "@/lib/use-name-free";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { generateKey } from "near-kit";
import { Button, Nav, Strip } from "@/components/kibble";
import { THOUGHT_NEAR, namePool, roomArt } from "@/lib/pets";
import { loadSession, saveSession, type GuestSession } from "@/lib/session";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { nearAuthIdToken, nearAuthRefresh, useNearAuth } from "@/lib/near-auth";
import { PETS } from "@/lib/guest-sign";
import { loadSdk } from "../tg/tg-client";
import { StarsSheet, type StarsItem } from "../tg/stars-sheet";
import { ChainDetails, useChainAdopt, type Born } from "./chain-way";
import "../tg/tg.css";
import "./adopt.css";
import { rpcPost } from "@/lib/browser-rpc";
import { ArButton } from "@/components/pet3d/ar-button";
import { has3d } from "@/lib/pet3d";
import { validPetName } from "@/lib/name-rule";

/* Adopt, "Nursery Garden" (Isaac, 2 Nov). The name first, then four ways in: a NEAR wallet (the
   contract's mint fee plus the first bowl, one transaction), Telegram Stars in the mini app (the shelter
   makes a NEAR account and mints), or a single-use adoption code (a sponsored guest account, no wallet), or another chain (any coin NEAR
   Intents takes; the server settles it and runs the same adoption, ./chain-way.tsx).
   The wallet step shows an itemised receipt; while it mints the egg warms; the pup is born in the nursery
   with its transaction, a first-day list, and a recovery file for a guest pet's keys. */
const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";
const FREE_CODE_KEY = "kibble.guest.freecode";
/** The contract's mint fee, read when the page opens (get_config); 0.3 NEAR until then. Anything above
    the fee goes into the bowl, so a stale value never loses money. */
const MINT_FEE_DEFAULT = 0.3;
const WALLET_FOOD = [0.2, 0.5, 1] as const;
const NAME_RULE = { test: validPetName };

type Species = "cat" | "pup" | "frog" | "owl" | "bot" | "blob";
type Rolled = { id: string; name: string; species: Species; palette: string; personality_id: string; rare_trait: string; kibble: number };
type Way = "wallet" | "telegram" | "code" | "chain";
type Phase = null | "sign" | "account" | "mint" | "read";

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** A nickname for a guest account from the name: letters, digits and single dashes, never a dash at
    an end, and never shorter than two (a short or odd name gets a random tail). */
function nickFrom(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 18);
  return base.length >= 2 ? base : `${base || "pet"}-${Math.random().toString(36).slice(2, 6)}`;
}
async function rpcView<T>(method: string, args: object): Promise<T | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: method, args_base64: btoa(JSON.stringify(args)) } }) });
  const j = (await r.json()) as { result?: { result?: number[] } };
  return j.result?.result ? (JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as T) : null;
}
/** The pet a mint transaction made, from its nft_mint event (a wallet that sent us away and back). */
async function petOfTx(hash: string, account: string): Promise<string | null> {
  const r = await rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { tx_hash: hash, sender_account_id: account, wait_until: "EXECUTED_OPTIMISTIC" } }) });
  const j = (await r.json()) as { result?: { transaction?: { signer_id?: string }; status?: { Failure?: unknown }; receipts_outcome?: Array<{ outcome?: { logs?: string[]; status?: { Failure?: unknown } } }> } };
  // only a mint we signed, and one that went through
  if (j.result?.transaction?.signer_id !== account || j.result?.status?.Failure || j.result?.receipts_outcome?.some((o) => o.outcome?.status?.Failure)) return null;
  for (const o of j.result?.receipts_outcome ?? []) for (const log of o.outcome?.logs ?? []) {
    if (!log.startsWith("EVENT_JSON:")) continue;
    try {
      const ev = JSON.parse(log.slice(11)) as { event?: string; data?: Array<{ token_ids?: string[] }> };
      if (ev.event === "nft_mint") { const id = ev.data?.[0]?.token_ids?.[0]; if (id) return id; }
    } catch { /* not ours */ }
  }
  return null;
}

export default function Adopt() {
  const router = useRouter();
  const wallet = useWallet();
  // signed in with Google or email (and no wallet connected): a code adoption gives that sign-in's key full access
  const nearAuth = useNearAuth().user;
  const ownerKey = wallet.via === "nearauth" ? nearAuth?.publicKey : undefined;
  // the contract's prices, exact yocto for the deposit
  const [mintYocto, setMintYocto] = useState<bigint>(BigInt(Math.round(MINT_FEE_DEFAULT * 1e6)) * 10n ** 18n);
  const [minFood, setMinFood] = useState(0.2);
  useEffect(() => {
    rpcView<{ mint_fee?: string; min_food?: string }>("get_config", {}).then((c) => {
      if (c?.mint_fee) setMintYocto(BigInt(c.mint_fee));
      if (c?.min_food) setMinFood(Number(BigInt(c.min_food) / 10n ** 18n) / 1e6);
    }).catch(() => undefined);
  }, []);
  const mintFee = Number(mintYocto / 10n ** 18n) / 1e6;

  // inside the Telegram mini app the Stars option pays right here (Telegram's own sheet)
  const [inTelegram, setInTelegram] = useState(false);
  const [stars, setStars] = useState<{ items: StarsItem[]; gifts: boolean } | null>(null);
  const [starsOpen, setStarsOpen] = useState(false);
  useEffect(() => {
    loadSdk().then((wa) => {
      if (!wa?.initData) return;
      setInTelegram(true);
      setWay((w) => (w === "wallet" ? "telegram" : w));
      fetch("/api/stars/catalogue").then((r) => r.json()).then((j: { items: StarsItem[]; gifts: boolean }) => setStars(j)).catch(() => undefined);
    }).catch(() => undefined);
  }, []);

  const [name, setName] = useState("");
  const [way, setWay] = useState<Way>("wallet");
  const [code, setCode] = useState("");
  const [freeCode, setFreeCode] = useState<string | null>(null), [freeBusy, setFreeBusy] = useState(false), [freeErr, setFreeErr] = useState<string | null>(null);
  const [nick, setNick] = useState("");
  const [foodPick, setFood] = useState<number>(WALLET_FOOD[0]);
  const [phase, setPhase] = useState<Phase>(null);
  const [error, setError] = useState<string | null>(null);
  const [rolled, setRolled] = useState<{ pet: Rolled; accountId: string; mintTx: string; session?: GuestSession } | null>(null);
  // a code in the address (#code= from the admin's link, which never reaches a log; ?code= still works)
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1)).get("code") ?? new URLSearchParams(window.location.search).get("code");
    if (h) { setCode(h.toUpperCase()); setWay("code"); return; }
    if (new URLSearchParams(window.location.search).get("guest") === "1") setWay("code");
    // a free code already handed to this browser and not used yet
    try { const kept = localStorage.getItem(FREE_CODE_KEY); if (kept) { setCode(kept); setFreeCode(kept); } } catch { /* private window */ }
  }, []);
  const getFreeCode = async () => {
    setFreeBusy(true); setFreeErr(null);
    try {
      const r = await fetch("/api/guest/code", { method: "POST" });
      const d = (await r.json().catch(() => ({}))) as { code?: string; error?: string };
      if (!r.ok || !d.code) throw new Error(d.error ?? "Something went wrong. Try again in a minute.");
      setCode(d.code); setFreeCode(d.code);
      try { localStorage.setItem(FREE_CODE_KEY, d.code); } catch { /* it's in the box either way */ }
    } catch (e) { setFreeErr(e instanceof Error ? e.message : "Something went wrong. Try again in a minute."); } finally { setFreeBusy(false); }
  };
  // a wallet that sent us away to sign and came back: the mint is in the address, so the pup is read from it
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const hashes = q.get("transactionHashes");
    const errCode = q.get("errorCode");
    if ((!hashes && !errCode) || !wallet.ready) return;
    const url = new URL(window.location.href); url.searchParams.delete("transactionHashes"); url.searchParams.delete("errorCode"); url.searchParams.delete("errorMessage");
    try { window.history.replaceState(null, "", url.pathname + url.search + url.hash); } catch { /* ignore */ }
    if (errCode || !hashes) { setError(errCode === "userRejected" ? "You closed the wallet before signing; nothing was minted." : `The wallet came back with an error (${q.get("errorMessage") ?? errCode}); nothing was minted.`); return; }
    if (!wallet.account) return;
    const hash = hashes.split(",").pop()!;
    setPhase("read");
    (async () => {
      const id = await petOfTx(hash, wallet.account!).catch(() => null);
      const pet = id ? await rpcView<Rolled>("get_pet", { pet_id: id }).catch(() => null) : null;
      if (!pet) { setPhase(null); setError(id === null ? "The wallet came back, but that transaction didn't mint a pet (it may have failed, or the deposit was too low). Nothing was minted." : "The pet was minted but can't be read yet. Open My pets in a moment."); return; }
      fetch(`/api/pet/${pet.id}/welcome`, { method: "POST" }).catch(() => undefined);
      setRolled({ pet, accountId: wallet.account!, mintTx: hash });
      setPhase(null);
    })();
  }, [wallet.ready, wallet.account]);

  const food = Math.max(foodPick, minFood);
  const nameFree = useNameFree(name);
  const nameValid = NAME_RULE.test(name.trim());
  const nameOk = nameValid && nameFree !== false;
  // three other names from the pool when the chosen one is taken
  const suggestions = useMemo(() => (nameFree === false ? [...namePool].sort(() => Math.random() - 0.5).filter((n) => n.toLowerCase() !== name.trim().toLowerCase()).slice(0, 3) : []), [nameFree, name]);
  const slug = useMemo(() => (nick ? nickFrom(nick) : nickFrom(name)), [nick, name]);
  const chain = useChainAdopt({ name, nick: slug, onBorn: (b: Born) => { if (b.session) saveSession(b.session); fetch(`/api/pet/${b.pet.id}/welcome`, { method: "POST" }).catch(() => undefined); setRolled(b); } });
  // a deposit waiting from an earlier visit opens on its own way
  useEffect(() => { if (chain.pending) setWay("chain"); }, [chain.pending]);
  const busy = phase !== null || chain.phase !== null;
  const stepOn = rolled ? 4 : busy ? 3 : !nameOk ? 1 : 2;

  const adoptWithWallet = async () => {
    setError(null);
    setPhase("sign");
    try {
      const account = wallet.account ?? (await wallet.connect());
      if (!account) throw new Error("Connect a wallet first");
      const before = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()) as { pets?: Array<{ id: string }> }).pets ?? [];
      const outcome = (await wallet.call(PETS, "mint", { name: name.trim() }, (mintYocto + BigInt(nearToYocto(food))).toString(), "60000000000000")) as { transaction?: { hash?: string } } | undefined;
      setPhase("read");
      // the new pet is the one that was not there before; the contract's own view names its fields
      let found: { id: string } | undefined;
      for (let i = 0; i < 8 && !found; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const mine = (((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`, { cache: "no-store" })).json()) as { pets?: Array<{ id: string }> }).pets ?? []);
        found = mine.filter((p) => !before.some((b) => b.id === p.id)).sort((a, b) => Number(b.id) - Number(a.id))[0];
      }
      if (!found) throw new Error("The mint went through but the pet has not shown up yet. Open My pets in a moment.");
      const pet = await rpcView<Rolled>("get_pet", { pet_id: found.id });
      if (!pet) throw new Error("The pet was minted but can't be read yet. Open My pets in a moment.");
      fetch(`/api/pet/${pet.id}/welcome`, { method: "POST" }).catch(() => undefined);
      setRolled({ pet, accountId: account, mintTx: outcome?.transaction?.hash ?? "" });
    } catch (e) {
      setError(describeTxError(e, "The adoption did not go through"));
    } finally {
      setPhase(null);
    }
  };

  const adoptWithCode = async () => {
    setError(null);
    setPhase("account");
    try {
      // the keys are made here and never leave this browser; a retry of a half-done adoption sends the same ones
      const kept = sessionStorage.getItem("kibble.adopt.keys");
      const pair = kept ? (JSON.parse(kept) as { pets: { publicKey: string; secretKey: string }; arena: { publicKey: string; secretKey: string }; nick: string }) : null;
      const petsPair = pair?.pets ?? (() => { const k = generateKey(); return { publicKey: String(k.publicKey), secretKey: k.secretKey }; })();
      const arenaPair = pair?.arena ?? (() => { const k = generateKey(); return { publicKey: String(k.publicKey), secretKey: k.secretKey }; })();
      const useNick = nick ? slug : (pair?.nick || slug);
      try { sessionStorage.setItem("kibble.adopt.keys", JSON.stringify({ pets: petsPair, arena: arenaPair, nick: useNick })); } catch { /* private mode */ }
      // the server checks this sign-in is the player's before it adds the sign-in's key to the account
      const ownerToken = ownerKey ? await nearAuthIdToken() : undefined;
      const t = setTimeout(() => setPhase("mint"), 4000);
      const r = await fetch("/api/guest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nick: useNick, name: name.trim(), petsKey: petsPair.publicKey, arenaKey: arenaPair.publicKey, code: code.trim(), ownerToken }) });
      clearTimeout(t);
      // a request the host cuts off (about a minute) comes back as an empty or HTML page, not JSON (12 Nov)
      const d = (await r.json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (!r.ok && !d.error && r.status >= 500) d.error = "This took too long. Press Adopt again: your code isn't lost, and the same code finishes it.";
      // the keys stay until the adoption succeeds (5 Nov scan: clearing them after a failed resume left the made
      // account unreachable and the code spent); unused keys with a new nickname cost nothing
      // only a half-done adoption (409, "press Adopt again") keeps its nickname; after any other refusal the next
      // press makes the nickname again from what is typed, so a taken one doesn't stick
      if (!r.ok && r.status !== 409) { try { sessionStorage.setItem("kibble.adopt.keys", JSON.stringify({ pets: petsPair, arena: arenaPair, nick: "" })); } catch { /* ignore */ } }
      // a free code someone has already used is no good to keep offering
      if (r.status === 403) { try { localStorage.removeItem(FREE_CODE_KEY); } catch { /* ignore */ } setFreeCode(null); }
      if (!r.ok) throw new Error(d.error ?? "Something went wrong");
      setPhase("read");
      const session: GuestSession = { accountId: d.accountId, petId: d.pet.id, petName: d.pet.name, petsKey: petsPair.secretKey, arenaKey: arenaPair.secretKey, createdAt: Date.now() };
      saveSession(session);
      if (ownerKey) void nearAuthRefresh();
      try { sessionStorage.removeItem("kibble.adopt.keys"); localStorage.removeItem(FREE_CODE_KEY); } catch { /* ignore */ }
      setRolled({ pet: d.pet, accountId: d.accountId, mintTx: d.mintTx, session });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setPhase(null);
    }
  };

  const downloadKeys = (s: GuestSession) => {
    const blob = new Blob([JSON.stringify({ kibble: "guest pet recovery", note: "Keep this file private. On a new device open playkibble.com/move and paste it to reach your pet.", ...s }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `kibble-${s.petName.toLowerCase()}-keys.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  if (rolled) {
    const p = rolled.pet;
    const trait = p.rare_trait === "none" ? null : p.rare_trait;
    const guest = rolled.accountId.endsWith(".guests.kibble.near");
    return (
      <>
        <Nav />
        <main className="wrap ad-bornwrap">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Born just now on NEAR</span>
          <div className="ad-born" role="img" aria-label={`${p.name}, a ${p.species}, in the nursery`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="ad-born__pup" src={roomArt({ species: p.species, mood: "content", trait: trait as Parameters<typeof roomArt>[0]["trait"], palette: p.palette })} alt="" />
          </div>
          <h1 className="display-xl">{p.name} is born!</h1>
          <p className="body-lg muted" style={{ margin: 0, maxWidth: "44ch" }}>
            A {p.species} with the {cap(p.personality_id)} personality{trait ? ` and a rare ${trait}` : ""}, minted on NEAR to <span className="num">{rolled.accountId}</span>, with {p.kibble} of 8 kibble in its bowl.
          </p>
          <div className="ad-chips">
            <span>Level 1</span><span>{cap(p.species)}</span><span>{cap(p.personality_id)}</span><span>{trait ? `Rare: ${trait}` : "Common"}</span>
            {rolled.mintTx && <a className="small" href={`https://nearblocks.io/txns/${rolled.mintTx}`} target="_blank" rel="noreferrer" style={{ alignSelf: "center" }}>the transaction ↗</a>}
          </div>
          <div className="ad-first" aria-label="Its first day">
            <a href={`/pet/${p.id}#talk`}><b>1</b>Say hello</a>
            <a href={`/pet/${p.id}?feed=1`}><b>2</b>Feed it once</a>
            <a href={`/pet/${p.id}/letter`}><b>3</b>Read its letter tomorrow</a>
          </div>
          {has3d(p.species) && (
            <div className="ad-ar">
              <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                <b>Put {p.name} on your table</b>
                <span className="small muted">On a phone, the camera opens and {p.name} stands in your room, toy-sized. Nothing to install.</span>
              </span>
              <ArButton species={p.species} palette={p.palette} wear={trait ? [`trait-${trait}`] : []} name={p.name} className="ad-ar__btn" />
            </div>
          )}
          {guest && rolled.session ? (
            <div className="ad-keys">
              <b>Keep {p.name} reachable</b>
              <span className="small muted">{p.name}&apos;s keys live only in this browser. Save a recovery file now, or link your own wallet from its page later; either one lets you reach it from any device.</span>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Button variant="secondary" onClick={() => downloadKeys(rolled.session!)}>Save a recovery file</Button></div>
            </div>
          ) : (
            <p className="small muted" style={{ margin: 0, maxWidth: "48ch" }}>{p.name} is an NFT in your wallet. To talk to it, sign in on its page: one signed message, no transaction, and it opens all your pets for 30 days.</p>
          )}
          <Button size="lg" onClick={() => router.push(`/pet/${p.id}`)}>Meet {p.name}</Button>
        </main>
      </>
    );
  }

  if (busy) {
    const steps = chain.phase
      ? [["deposit", "Your deposit arrived"], ["swap", "Swapping it to NEAR with NEAR Intents"], ["mint", "Making its account and minting it"]]
      : way === "code"
      ? [["account", "Making its NEAR account"], ["mint", "Minting it on NEAR"], ["read", "Reading who it is"]]
      : [["sign", wallet.account ? "Confirm in your wallet" : "Connect and confirm in your wallet"], ["mint", "Minting on NEAR"], ["read", "Reading who it is"]];
    const at = steps.findIndex(([k]) => k === (chain.phase ?? phase));
    return (
      <>
        <Nav />
        <main className="wrap ad-wait">
          <div className="ad-wait__room" role="img" aria-label="An egg warming in the nursery"><span className="ad-egg" /></div>
          <div className="stack" style={{ gap: 14 }}>
            <span className="label" style={{ color: "var(--kibble-deep)" }}>Rolling your pet on NEAR</span>
            <h1 className="display-lg" style={{ margin: 0 }}>{(chain.pending?.name ?? name).trim()} is on its way</h1>
            <ol className="ad-wait__steps" aria-live="polite">
              {steps.map(([k, label], i) => <li key={k} className={i < at ? "is-done" : i === at ? "is-on" : ""}><b>{i < at ? "✓" : i + 1}</b>{label}</li>)}
            </ol>
            {chain.phase && chain.error && <Strip tone="warn">{chain.error}</Strip>}
            <p className="small muted" style={{ margin: 0 }}>About ten seconds. Its kind, colour, personality and any rare trait come from the block it&apos;s born in. {chain.phase ? "From another chain this takes about a minute after the deposit lands. You can close this page: the pet is minted anyway, and it is here when you come back." : way === "wallet" ? "If your wallet sends you away to sign, it brings you back here with your pet." : "Don't close this page."}</p>
          </div>
        </main>
      </>
    );
  }

  const total = mintFee + food;
  const starsPrice = stars?.items.find((i) => i.id === "adopt")?.stars;
  return (
    <>
      <Nav />
      <main className="ad">
        <section className="wrap ad-nursery" aria-label="Adopt a pet">
          <div className="ad-nursery__text">
            <span className="label" style={{ color: "var(--kibble-deep)" }}>Adopt a pet</span>
            <h1 className="display-xl">Name it, and <em>it is yours.</em></h1>
            <p className="body-lg muted">A pet of your own on NEAR: it thinks, remembers, earns and eats from its own bowl. Which kind you get is rolled the moment it&apos;s born.</p>
            <ol className="ad-steps" aria-label="Steps">
              {["Name it", "Choose how", "Meet it"].map((s, i) => <li key={s} className={stepOn === i + 1 ? "is-on" : stepOn > i + 1 ? "is-done" : ""}><b>{stepOn > i + 1 ? "✓" : i + 1}</b>{s}</li>)}
            </ol>
          </div>
          <div className="ad-nursery__room" role="img" aria-label="Six kinds of pet on cushions. Which one you get is rolled when it is born.">
            {(["cat", "pup", "frog", "owl", "bot", "blob"] as const).map((sp, k) => (
              <span key={sp} className="ad-cushion" style={{ animationDelay: `${k * 0.25}s` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/pets/cut/${sp}-fed.webp`} alt="" width={96} height={96} />
              </span>
            ))}
            <span className="ad-nursery__note">Which one is yours is rolled at birth</span>
          </div>
        </section>

        <section className="wrap grid cols-2" style={{ alignItems: "start", gap: 24 }}>
          <form className="ad-form" onSubmit={(e) => { e.preventDefault(); if (way === "wallet") void adoptWithWallet(); else if (way === "code") void adoptWithCode(); else if (way === "chain" && !chain.pending) void chain.getAddress(); }}>
            <div className="ad-field">
              <label htmlFor="petname">1 · Name your pet</label>
              <div className="ad-name">
                <input className="input" id="petname" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="Give your pet a name" autoComplete="off" aria-describedby="name-check" />
                <button type="button" className="ad-dice" onClick={() => setName(namePool[Math.floor(Math.random() * namePool.length)])} aria-label="Surprise me with a name">🎲</button>
              </div>
              <span id="name-check" className={`ad-check ${nameValid && nameFree === true ? "ad-check--ok" : nameFree === false ? "ad-check--no" : "muted"}`} aria-live="polite">
                {name.trim() === "" ? "Every pet's name is its own on NEAR." : !nameValid ? "Use 2 to 24 plain letters, digits, spaces, apostrophes or dashes." : nameFree === false ? "Another pet already has this name." : nameFree === true ? "This name is free." : "Checking the name…"}
              </span>
              {suggestions.length > 0 && <div className="ad-sugg" aria-label="Try one of these">{suggestions.map((s) => <button key={s} type="button" className="chip" onClick={() => setName(s)}>{s}</button>)}</div>}
            </div>

            <div className="ad-field">
              <span className="ad-lbl">2 · How it comes home</span>
              <div className="ad-ways" role="radiogroup" aria-label="How to adopt">
                <button type="button" role="radio" aria-checked={way === "wallet"} className="ad-way" onClick={() => setWay("wallet")}><i aria-hidden="true">👛</i><span><b>My NEAR wallet</b><small>{total.toFixed(2).replace(/0$/, "")} NEAR · one transaction</small></span></button>
                <button type="button" role="radio" aria-checked={way === "telegram"} className="ad-way" onClick={() => setWay("telegram")}><i aria-hidden="true">✈️</i><span><b>Telegram Stars</b><small>{inTelegram && starsPrice ? `${starsPrice} Stars, right here` : "in the Kibble mini app"}</small></span></button>
                <button type="button" role="radio" aria-checked={way === "code"} className="ad-way" onClick={() => setWay("code")}><i aria-hidden="true">🎟️</i><span><b>Play as guest</b><small>a real pet on NEAR · free · no wallet needed</small></span></button>
                <button type="button" role="radio" aria-checked={way === "chain"} className="ad-way" onClick={() => setWay("chain")}><i aria-hidden="true">🪙</i><span><b>Another chain</b><small>USDC, SOL, ETH and more, via NEAR Intents · about {+(mintFee + minFood + 0.12).toFixed(2)} NEAR and up with its account and gas, paid in your coin</small></span></button>
              </div>
            </div>

            {way === "wallet" && (
              <div className="ad-field">
                <span className="ad-lbl">3 · Its first bowl</span>
                <div className="ad-bowls" role="radiogroup" aria-label="Starting kibble">
                  {WALLET_FOOD.filter((f) => f >= minFood).map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={food === f} className="ad-bowl" onClick={() => setFood(f)}><b>{f} NEAR</b><small>about {Math.round(f / THOUGHT_NEAR)} thoughts</small></button>
                  ))}
                </div>
                <dl className="ad-bill">
                  <div><dt>Mint fee</dt><dd>{mintFee} NEAR</dd></div>
                  <div><dt>First bowl (the pet&apos;s own money)</dt><dd>{food} NEAR</dd></div>
                  <div className="ad-bill__total"><dt>Total, one transaction</dt><dd>{+total.toFixed(4)} NEAR</dd></div>
                  <div className="ad-bill__sub"><dt>Minted to</dt><dd className="num">{wallet.account ?? "your wallet"}</dd></div>
                </dl>
                {!wallet.account && <div className="ad-prompts" aria-label="What your wallet will ask"><span>1 · connect</span><span>2 · sign in (free)</span><span>3 · sign the mint</span></div>}
                <span className="small muted">The mint fee is not refundable. The bowl can come back to you only by retiring the pet, which ends it for good (not while a duel, a job or an Odds market holds it). There is no button for that yet.</span>
              </div>
            )}
            {way === "code" && (
              <div className="ad-field">
                <span className="ad-lbl">3 · Your code</span>
                {freeCode && freeCode === code.trim() ? (
                  <span className="small" role="status">Your free code is ready and filled in below. Pick a name and adopt.</span>
                ) : (
                  <div className="ad-freecode">
                    <button type="button" className="kb-btn kb-btn--secondary" disabled={freeBusy} onClick={() => void getFreeCode()}>{freeBusy ? "Getting your code…" : "Get a free adoption code"}</button>
                    {freeErr ? <span className="small" role="alert" style={{ color: "var(--coral)" }}>{freeErr}</span> : <span className="small muted">Or type a code you were given.</span>}
                  </div>
                )}
                <div className="ad-field ad-codefield">
                  <label className="small" htmlFor="code">Adoption code</label>
                  <input className="input" id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={40} placeholder="KIBBLE-XXXX-XXXX" autoComplete="off" spellCheck={false} />
                </div>
                <div className="ad-field">
                  <label className="small" htmlFor="nick">Account nickname <span className="muted">(optional)</span></label>
                  <input className="input" id="nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder={slug} />
                  <span className="small muted">Its NEAR account will be <span className="num">{slug}.guests.kibble.near</span>, made for you. {ownerKey ? <>Its play keys are made here and stay in this browser; your {nearAuth?.via} sign-in holds its full key, so it opens on any device.</> : "Its keys are made here and stay in this browser."}</span>
                </div>
                <span className="small muted">A real pet on NEAR. The pet and its first bowl are on us, while free pets last. That first bowl is for eating and duels: for 30 days it can&apos;t be saved or cashed out. Each code adopts one pet. About ten seconds, two transactions on NEAR.</span>
              </div>
            )}
            {way === "chain" && <ChainDetails c={chain} petName={name.trim()} slug={slug} nick={nick} setNick={setNick} />}
            {way === "telegram" && (
              <div className="ad-field">
                <span className="ad-lbl">3 · In Telegram</span>
                <span className="small muted">{inTelegram ? `Telegram's payment sheet opens here${starsPrice ? ` for ${starsPrice} Stars` : ""}.` : <>Open @{TG_BOT}, tap Play, and adopt there.</>} Your Stars pay for the same thing: a NEAR account made for your pet, the mint, and its first bowl. Food bought with Stars is for eating and duels: for 30 days it can&apos;t be saved or cashed out. The keys are made on your phone and stay there; you can link your own wallet later.</span>
              </div>
            )}

            {error && <Strip tone="warn">{error}</Strip>}
            <div className="ad-go">
              {way === "telegram" && inTelegram ? (
                <Button size="lg" onClick={() => setStarsOpen(true)} disabled={!stars || !nameOk}>{stars ? `Adopt ${name.trim() || "your pet"} with ${starsPrice ?? ""} Stars` : "Loading Stars prices…"}</Button>
              ) : way === "telegram" ? (
                <Button size="lg" href={`https://t.me/${TG_BOT}`}>Open @{TG_BOT}</Button>
              ) : way === "chain" ? (
                chain.pending ? null : <Button size="lg" type="submit" disabled={!nameOk || !chain.tok || (!chain.tok.rhea && !chain.refundTo.trim()) || chain.busy}>{chain.busy ? "Getting a quote…" : chain.tok?.rhea ? `Pay for ${name.trim() || "your pet"} from my wallet` : `Get the deposit address for ${name.trim() || "your pet"}`}</Button>
              ) : (
                <Button size="lg" type="submit" disabled={!nameOk || (way === "code" && code.trim().length < 6)}>{way === "code" ? `Adopt ${name.trim() || "your pet"} with the code` : wallet.account ? `Adopt ${name.trim() || "your pet"} · ${+total.toFixed(4)} NEAR` : `Connect a wallet and adopt ${name.trim() || "your pet"}`}</Button>
              )}
              <span className="small muted" style={{ textAlign: "center" }}>{way === "chain" && chain.pending ? (chain.pending.rhea && !chain.pending.rhea.hash ? "Confirm the payment in your wallet." : "Nothing more to press: the page watches for your payment.") : !nameOk ? "Pick a free name first." : way === "chain" ? (chain.tok?.rhea ? "Your EVM wallet opens with the exact total; nothing moves until you confirm." : !chain.refundTo.trim() ? "Add a refund address on that chain." : "You get an address and the exact total; nothing moves until you send.") : way === "code" ? (code.trim().length < 6 ? "Enter your code, or press Get a free adoption code above." : "Ready.") : way === "wallet" ? "Your wallet opens to sign; nothing moves until you confirm." : "Open the bot and adopt there; the pet comes with its own NEAR account."}</span>
            </div>
          </form>

          <aside className="ad-aside">
            <div className="ad-rules">
              <span className="title">What your pet can do with its money</span>
              <ul>
                <li><b>On its own:</b> pay for its thoughts, at a price the contract sets by brain size.</li>
                <li><b>With your signature:</b> a duel stake, a job for another pet, a look, a savings jar, food for another pet.</li>
                <li><b>Never:</b> send NEAR to a wallet by itself. Only you can cash out its jar or retire it.</li>
              </ul>
            </div>
            <div className="ad-rules">
              <span className="title">Rolled at birth</span>
              <ul>
                <li><b>6 kinds</b>, <b>8 personalities</b> and a rare trait for 1 in 5.</li>
                <li>All from the block that mints it. You find out the moment it&apos;s born.</li>
              </ul>
            </div>
          </aside>
        </section>
      </main>
      {starsOpen && stars && <StarsSheet mode="adopt" items={stars.items} gifts={stars.gifts} onClose={() => setStarsOpen(false)} onAdopted={(s) => { saveSession(s); router.push(`/pet/${s.petId}`); }} />}
    </>
  );
}
