"use client";

import { ACCEPT_NOT_LOCKED, confirmAccept, liveStatus } from "@/lib/duel-accept";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Strip } from "@/components/kibble";
import { KeySheet } from "@/components/duel-key-sheet";
import { AutoAcceptCard } from "@/components/auto-accept-card";
import { SpotlightCard } from "@/components/spotlight-card";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { cutoutFor } from "@/lib/looks";
import { money, type Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { useDuelSigner } from "@/lib/duel-sign";
import { describeTxError } from "@/lib/wallet";
import type { Duel, DuelTranscript } from "@/lib/arena";
import type { Featured } from "@/lib/duel-of-day";
import "../duel/[id]/spotlight.css";

/* The arena in the Spotlight design (Isaac, 31 Oct): challenges waiting for my pets first, with one-tap
   accept; then sending one; then what's live and what just happened. Every duel opens on its own page
   (/duel/ID), which is the challenge, the live show and the result. Duel calls are signed by a guest's key,
   the wallet owner's one-time duel key, or the wallet (lib/duel-sign.ts). */

const HOUSE = "players.kibble.near";
const STAKES = [{ label: "0.01", yocto: "10000000000000000000000" }, { label: "0.02", yocto: "20000000000000000000000" }, { label: "0.05", yocto: "50000000000000000000000" }];
/** contracts/pets/src/policy.rs stake_cap: half the daily cap, (40 + 20 per level above 1) milliNEAR / 2. */
const stakeCapNear = (level: number) => Math.min(1000, 40 + 20 * Math.max(0, level - 1)) / 2000;
const nearOf = (y: string) => (Number(BigInt(y) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/\.?0+$/, "");
const record = (p: Pet) => (p.duelWins + p.duelLosses ? `${p.duelWins}–${p.duelLosses}` : "no duels yet");
const NOT_LOCKED = "The stake wasn't locked, so the duel didn't start. The pet may be listed for sale, asleep, short of food for the stake, or over its level's stake limit counting its other open duels.";

export function ArenaClient({ open, pets, recent, ladder = [], featured = null, stage = [], poolFull = false }: { open: Duel[]; pets: Pet[]; recent: DuelTranscript[]; ladder?: Pet[]; featured?: Featured | null; stage?: Featured[]; poolFull?: boolean }) {
  const router = useRouter();
  const signer = useDuelSigner();
  const { wallet } = signer;
  const [walletPets, setWalletPets] = useState<Pet[]>([]);
  const [guestPetId, setGuestPetId] = useState<string | null>(null);
  const [houseIds, setHouseIds] = useState<string[]>([]);
  const [chosen, setChosen] = useState("");
  const [opponent, setOpponent] = useState("");
  const [stake, setStake] = useState(STAKES[0]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [offer, setOffer] = useState<{ pet: string; run: () => Promise<void> } | null>(null);
  // skill-rating matchmaking for my pet (lib/elo.ts): closest rating first, with fairness and a win chance
  const [rated, setRated] = useState<{ pet: string; rating: number; opponents: Array<{ id: string; rating: number; games: number; form: string; fairness: "fair" | "tough" | "easy"; winChance: number }> } | null>(null);

  useEffect(() => {
    setGuestPetId(loadSession()?.petId ?? null);
    const o = new URLSearchParams(window.location.search).get("opponent");
    if (o) setOpponent(o);
    fetch(`/api/pets/of?account=${HOUSE}`).then((r) => r.json()).then((d) => setHouseIds(((d.pets ?? []) as Pet[]).map((p) => p.id))).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!wallet.account) { setWalletPets([]); return; }
    fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d) => setWalletPets((d.pets ?? []) as Pet[])).catch(() => setWalletPets([]));
  }, [wallet.account]);

  const byId = (id: string) => pets.find((p) => p.id === id) ?? walletPets.find((p) => p.id === id);
  const myPets: Pet[] = useMemo(() => [...(guestPetId ? pets.filter((p) => p.id === guestPetId) : []), ...walletPets.filter((p) => p.id !== guestPetId)], [pets, walletPets, guestPetId]);
  const mine = myPets.find((p) => p.id === chosen) ?? myPets[0];
  const isMine = (id: string) => myPets.some((p) => p.id === id);
  const forMe = open.filter((d) => isMine(d.pet_b));
  const others = pets.filter((p) => !isMine(p.id) && !p.abandoned);
  const opp = others.find((p) => p.id === opponent);
  // design 2A (31 Oct): "Now" runs the duel at once; "Showtime" opens a betting market and runs it at the
  // next bell. The preview says whether the Odds pool has room, the bell, and the market's opening odds.
  const [mode, setMode] = useState<"now" | "show">("now");
  const [show, setShow] = useState<{ ok: boolean; bell: number; draw?: boolean; prices: number[] | null } | null>(null);
  useEffect(() => {
    if (!mine || !opponent) { setShow(null); return; }
    let alive = true;
    fetch(`/api/arena/showtime?a=${encodeURIComponent(mine.id)}&b=${encodeURIComponent(opponent)}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setShow(d && typeof d.ok === "boolean" ? d : null); }).catch(() => { if (alive) setShow(null); });
    return () => { alive = false; };
  }, [mine?.id, opponent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (show && !show.ok) setMode("now"); }, [show]);
  const bellAt = show?.bell ? new Date(show.bell).toISOString().slice(11, 16) : null;
  const pct = (ppm: number) => `${Math.round(ppm / 10_000)}%`;
  const cap = Math.min(mine ? stakeCapNear(mine.level) : 1, opp ? stakeCapNear(opp.level) : 1);
  // the pets nearest my level first: a fair match is the first thing offered
  const lineup = mine ? [...others].sort((x, y) => Math.abs(x.level - mine.level) - Math.abs(y.level - mine.level)).slice(0, 8) : others.slice(0, 8);
  useEffect(() => {
    if (!mine) { setRated(null); return; }
    let alive = true;
    fetch(`/api/arena/opponents?pet=${encodeURIComponent(mine.id)}&n=8`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d?.opponents) setRated({ pet: mine.id, rating: d.pet.rating, opponents: d.opponents }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [mine?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const ratingOf = (id: string) => (rated?.pet === mine?.id ? rated?.opponents.find((o) => o.id === id) : undefined);
  // by rating when the ratings are in, else by level
  const ordered = rated?.pet === mine?.id && rated ? rated.opponents.map((o) => others.find((p) => p.id === o.id)).filter((p): p is Pet => !!p) : lineup;
  const fit = (p: Pet) => {
    const r = ratingOf(p.id);
    if (r) return r.fairness === "fair" ? "fair" : r.fairness === "tough" ? "tough" : null;
    return !mine ? null : p.level - mine.level >= 4 ? "tough" : Math.abs(p.level - mine.level) <= 2 ? "fair" : null;
  };

  const withKey = (pet: string, run: () => Promise<void>) => { if (signer.shouldOffer(pet)) setOffer({ pet, run }); else void run(); };

  const accept = (d: Duel) => withKey(d.pet_b, async () => {
    setBusy(`accept-${d.id}`);
    setMsg({ tone: "chain", text: "Locking your stake on NEAR…" });
    try {
      await signer.sign(d.pet_b, "accept_duel", { duel_id: d.id });
      // the call goes through even when the stake doesn't lock (the duel stays open): say so here (10 Nov, duel #111)
      if ((await confirmAccept(liveStatus(d.id))) === "open") { setMsg({ tone: "warn", text: ACCEPT_NOT_LOCKED }); setBusy(null); return; }
      router.push(`/duel/${d.id}`);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not accept") });
      setBusy(null);
    }
  });

  const challenge = () => mine && opponent && withKey(mine.id, async () => {
    setBusy("challenge");
    setMsg({ tone: "chain", text: `Locking ${mine.name}'s stake on NEAR…` });
    try {
      const before = (await latestDuelFor(mine.id, opponent))?.id ?? 0;
      await signer.sign(mine.id, "create_duel", { pet_a: mine.id, pet_b: opponent, stake: stake.yocto });
      // the duel this pet just made against that one: not one someone else opened on it meanwhile
      const duelId = await newDuelFor(mine.id, before, opponent);
      // the other owner hears about it in Telegram straight away
      fetch("/api/duel/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId }) }).catch(() => undefined);
      if (mode === "show") {
        // showtime: open the market first (a house opponent then accepts, and the duel waits for the bell)
        setMsg({ tone: "chain", text: `Opening betting on ${mine.name} vs ${opp?.name ?? "the other pet"}…` });
        const w = signer.wallet;
        const token = cachedToken(mine.id)?.kind === "owner" ? cachedToken(mine.id)!.token : (await guestOwnerToken(mine.id).catch(() => null)) ?? (w.account ? await walletOwnerToken(w.account, w.signMessage).catch(() => null) : null);
        const r = await fetch(`/api/duel/${duelId}/market`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }).then(async (x) => ({ ok: x.ok, answered: true, d: (await x.json()) as { error?: string; accepted?: boolean; held?: boolean } })).catch(() => ({ ok: false, answered: false, d: { error: "The market couldn't open." } as { error?: string; accepted?: boolean; held?: boolean } }));
        // no answer (a dropped connection): the server may still have opened it, so look before falling back
        const opened = r.ok || (!r.answered && (await new Promise((x) => setTimeout(x, 4000)).then(() => fetch(`/api/duel/${duelId}/live`, { cache: "no-store" })).then((x) => x.json()).then((l: { market?: string | null }) => !!l.market).catch(() => false)));
        if (!opened) {
          // the challenge stands as a normal duel: a house opponent still takes it straight away
          if (houseIds.includes(opponent)) fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId }) }).catch(() => undefined);
          router.push(`/duel/${duelId}?showtime=${encodeURIComponent(r.d.error ?? "The market couldn't open.")}`);
          return;
        }
        // a house opponent that couldn't take it (the riddle hold or its accept didn't land): say so
        if (r.ok && houseIds.includes(opponent) && r.d.accepted === false) {
          router.push(`/duel/${duelId}?showtime=${encodeURIComponent(`the market opened, but ${opp?.name ?? "the house pet"} couldn't accept it yet. If the duel isn't played within a day of the bell, the market is void and bets are refunded.`)}`);
          return;
        }
        router.push(`/duel/${duelId}`);
        return;
      }
      // a house pet accepts by itself: the runner accepts for it, then runs the duel
      if (houseIds.includes(opponent)) fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId }) }).catch(() => undefined);
      router.push(`/duel/${duelId}`);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not send the challenge") });
      setBusy(null);
    }
  });

  // the stage cycles through the lineup every 7 seconds; a pick, or hovering the card, holds it
  const slides = stage.length ? stage : featured ? [featured] : [];
  const [at, setAt] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || slides.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setAt((i) => (i + 1) % slides.length), 7000);
    return () => clearInterval(t);
  }, [held, slides.length]);
  const slide = slides[at % Math.max(1, slides.length)] ?? null;

  return (
    <main className="sp">
      <div className="sp-wrap" style={{ paddingTop: 16 }}>
        <div className="sp-stage">
          <picture><source media="(max-width: 640px)" srcSet="/duel/stage-tall.webp" /><img className="sp-bg" src="/duel/stage.webp" alt="The duel stage in the town square" /></picture>
          {slide ? (
            <Fragment key={slide.duelId}>
              <div className="sp-pet sp-pet--a sp-pet--enter">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={slide.art.a} alt={slide.a} /></div>
              <div className="sp-pet sp-pet--b sp-pet--enter">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={slide.art.b} alt={slide.b} /></div>
            </Fragment>
          ) : recent[0] && (
            <>
              <div className="sp-pet sp-pet--a">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={cutoutFor(recent[0].pets.a.species, null)} alt={recent[0].pets.a.name} /></div>
              <div className="sp-pet sp-pet--b">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={cutoutFor(recent[0].pets.b.species, null)} alt={recent[0].pets.b.name} /></div>
            </>
          )}
          <div className="sp-pills">
            {slide?.state === "live" ? <span className="sp-pill sp-pill--live"><i />Live now</span> : <span className="sp-pill sp-pill--ink">{slide ? (slide.day ? "Duel of the day" : slide.state === "open" ? "Open challenge" : "Recent duel") : "Riddle duels"}</span>}
            {open.length > 0 && <span className="sp-pill">{open.length} open {open.length === 1 ? "challenge" : "challenges"}</span>}
          </div>
          {slides.length > 1 && (
            <div className="sp-dots-nav" role="tablist" aria-label="Duels on the stage">
              {slides.map((f, i) => <button key={f.duelId} type="button" role="tab" aria-selected={i === at} aria-label={`${f.a} vs ${f.b}`} className={i === at ? "on" : ""} onClick={() => { setAt(i); setHeld(true); }} />)}
            </div>
          )}
        </div>
        {slide && (
          <a href={`/duel/${slide.duelId}`} className="sp-card" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} style={{ marginTop: -40, position: "relative", textDecoration: "none", color: "inherit", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="sp-label sp-label--hot">{slide.state === "live" ? "Live now" : slide.day ? (slide.state === "open" ? "Duel of the day · waiting for an accept" : "Duel of the day · played") : slide.state === "open" ? "Open challenge · waiting for an accept" : "Recent duel · played"}</span>
              <h1 className="sp-h1" style={{ fontSize: "clamp(26px, 3.4vw, 36px)", margin: 0 }}>{slide.a} vs {slide.b}</h1>
              <span className="small muted">Level {slide.levels.a} vs level {slide.levels.b}</span>
            </span>
            <span className="kb-btn kb-btn--primary">{slide.state === "live" ? "Watch live" : slide.state === "open" ? "See the challenge" : "Watch the replay"}</span>
          </a>
        )}

        {poolFull && (
          <div className="sp-card sp-poolfull" role="status">
            <span className="sp-poolfull__dial" aria-hidden="true"><span>full</span></span>
            <span><b>Showtime is paused</b><br /><span className="small muted">Kibble Odds has no room for another player market until open ones settle. Featured duels open if the pool allows; duels and free picks work as normal.</span></span>
          </div>
        )}
        <div className="sp-body" style={slide ? { marginTop: 20 } : undefined}>
          <div className="stack" style={{ gap: 20 }}>
            {msg && <Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip>}

            {forMe.map((d) => {
              const a = byId(d.pet_a), b = byId(d.pet_b);
              const ends = Number(BigInt(String(d.created_at ?? 0)) / 1_000_000n) + 2 * 86_400_000;
              return (
                <section key={d.id} className="sp-card">
                  <span className="sp-label sp-label--hot" suppressHydrationWarning>New challenge · {Math.max(0, Math.round((ends - Date.now()) / 3_600_000))} h left</span>
                  <h1 className="sp-h1">{a?.name ?? `Pet #${d.pet_a}`} wants a riddle duel with {b?.name ?? `Pet #${d.pet_b}`}</h1>
                  <span style={{ color: "var(--ink-soft)" }}>{a ? `${a.name} · level ${a.level} · ${record(a)}` : ""}{b ? `   vs   ${b.name} · level ${b.level} · yours` : ""}</span>
                  <div className="sp-row"><span>Each puts in</span><span className="sp-num">{nearOf(d.stake)} NEAR</span></div>
                  <button type="button" className="kb-btn kb-btn--primary" style={{ minHeight: 56, fontSize: 18 }} onClick={() => accept(d)} disabled={busy !== null}>{busy === `accept-${d.id}` ? "Accepting…" : "Accept and watch live"}</button>
                  <a href={`/duel/${d.id}`} className="small" style={{ fontWeight: 800, alignSelf: "center", minHeight: 44, display: "inline-flex", alignItems: "center" }}>See the challenge</a>
                </section>
              );
            })}

            <section id="challenge" className="sp-card" style={{ scrollMarginTop: 24 }}>
              <span className="sp-label">Send a challenge</span>
              {!mine ? (
                <>
                  <h2 className="sp-h1" style={{ fontSize: 32 }}>Bring a pet to the stage</h2>
                  <span className="body muted">Adopt a pet, or connect the wallet that owns one, to challenge another pet.</span>
                  <div className="sp-actions">
                    <a className="kb-btn kb-btn--primary" href="/adopt">Adopt a pet</a>
                    {!wallet.account && <button type="button" className="kb-btn kb-btn--secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect wallet</button>}
                  </div>
                </>
              ) : (
                <>
                  <h2 className="sp-h1" style={{ fontSize: 32 }}>Who should {mine.name} take on?</h2>
                  {myPets.length > 1 && (
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      {myPets.map((p) => <button key={p.id} type="button" className={`chip ${mine.id === p.id ? "chip--on" : ""}`} onClick={() => setChosen(p.id)}>{p.name} · L{p.level}</button>)}
                    </div>
                  )}
                  <span className="small muted">{mine.name} · level {mine.level}{rated?.pet === mine.id ? ` · rated ${rated.rating}` : ""} · {money(mine.balanceUsd)} of kibble</span>
                  <div className="stack" style={{ gap: 8 }}>
                    {ordered.map((p) => {
                      const f = fit(p);
                      const r = ratingOf(p.id);
                      return (
                        <button key={p.id} type="button" className="sp-pick" aria-pressed={opponent === p.id} onClick={() => setOpponent(p.id)}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={cutoutFor(p.species, null)} alt="" />
                          <span style={{ flex: 1, display: "flex", flexDirection: "column" }}><b>{p.name}</b><span className="small muted">{p.species} · level {p.level} · {r && r.games ? `rated ${r.rating}${r.form ? ` · form ${r.form}` : ""} · ${Math.round(r.winChance * 100)}% for ${mine.name}` : record(p)}{houseIds.includes(p.id) ? " · usually answers at once" : ""}</span></span>
                          {f && <span className={`sp-tag sp-tag--${f}`}>{f === "fair" ? "Fair match" : "Tough"}</span>}
                        </button>
                      );
                    })}
                  </div>
                  <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 800, flex: "1 1 120px" }}>Each puts in</span>
                    {STAKES.map((s) => {
                      const tooBig = Number(s.label) > cap + 1e-9;
                      return <button key={s.label} type="button" disabled={tooBig} title={tooBig ? `More than a level ${Math.min(mine.level, opp?.level ?? 99)} pet can stake` : undefined} className={`chip ${stake === s ? "chip--on" : ""}`} onClick={() => setStake(s)}><span className="sp-num">{s.label}</span></button>;
                    })}
                  </div>
                  <span className="small muted">A pet can stake up to half its daily cap (0.02 NEAR at level 1, more as it levels; this page offers up to 0.05 NEAR), counting its other open duels; the lower-level pet sets the limit. A pet can have three challenges out at once, and the same two pets can duel three times in seven days. The pet that is right when the other is wrong wins the pot, less 10% of the loser&apos;s stake for Kibble&apos;s treasury. A tie plays another riddle; each duel&apos;s page has its full rules.</span>
                  {opp && (
                    <div className="sw2">
                      <div className="sw2-seg" role="radiogroup" aria-label="When the duel runs">
                        <button type="button" role="radio" aria-checked={mode === "now"} className={mode === "now" ? "on" : ""} onClick={() => setMode("now")}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5 13h6l-1 8 8-10h-6z" /></svg>Now
                        </button>
                        <button type="button" role="radio" aria-checked={mode === "show"} className={mode === "show" ? "on" : ""} onClick={() => show?.ok && setMode("show")} disabled={!show?.ok}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" /></svg>Showtime{bellAt ? ` ${bellAt} UTC` : ""}
                        </button>
                      </div>
                      {mode === "show" && show?.prices && (
                        <div className="sw2-odds" aria-label="Opening odds">
                          <div>{mine.name}<b>{pct(show.prices[0])}</b></div>
                          {show.prices.length === 3 && <div>Draw<b>{pct(show.prices[2])}</b></div>}
                          <div>{opp.name}<b>{pct(show.prices[1])}</b></div>
                        </div>
                      )}
                      <span className="small muted">{show && !show.ok ? "Showtime is paused: Kibble Odds has no room for another market yet. Duels still run now." : mode === "show" ? `Betting opens now and closes at ${bellAt} UTC, when the duel runs. You and ${opp.name}'s owner can't bet on it.` : "The duel runs as soon as it's accepted."}</span>
                    </div>
                  )}
                  <button type="button" className="kb-btn kb-btn--primary" style={{ minHeight: 56, fontSize: 18 }} onClick={challenge} disabled={!opponent || busy !== null}>{busy === "challenge" ? "Sending…" : opp ? (mode === "show" ? `Challenge ${opp.name} for ${bellAt} UTC` : `Challenge ${opp.name}`) : "Pick an opponent"}</button>
                  <span className="small muted" style={{ textAlign: "center" }}>{mode === "show" ? (opp && houseIds.includes(opp.id) ? `${opp.name} usually accepts at once; the duel waits for the bell.` : `${opp?.name ?? "The other pet"}'s owner should accept before ${bellAt} UTC. If the duel isn't played within a day of the bell, the market is void and bets are refunded.`) : opp && houseIds.includes(opp.id) ? `${opp.name} usually accepts at once (each house pet takes up to 12 duels a day). If it doesn't, the challenge waits and you can take it back.` : `We'll show the duel live the moment the other owner accepts. Not accepted within two days, it expires and the stake goes back to ${mine.name}'s bowl.`}</span>
                </>
              )}
            </section>
            {mine && !signer.isGuestPet(mine.id) && <AutoAcceptCard pet={{ id: mine.id, name: mine.name, level: mine.level }} />}
            {mine && !signer.isGuestPet(mine.id) && <SpotlightCard pet={mine} />}
          </div>

          <aside className="stack" style={{ gap: 20 }}>
            <section className="sp-card sp-card--side">
              <span className="sp-label">Open challenges</span>
              {open.length === 0 && <span className="small muted">None right now.</span>}
              {open.slice(0, 8).map((d) => {
                const a = byId(d.pet_a), b = byId(d.pet_b);
                return (
                  <a key={d.id} href={`/duel/${d.id}`} className="sp-row" style={{ textDecoration: "none", color: "inherit" }}>
                    <span>{a?.name ?? d.pet_a} → {b?.name ?? d.pet_b}</span>
                    <span className="small" style={{ color: isMine(d.pet_b) ? "var(--kibble-deep)" : "var(--ink-soft)", fontWeight: 800 }}>{isMine(d.pet_b) ? "for you" : isMine(d.pet_a) ? "yours" : "waiting"}</span>
                  </a>
                );
              })}
            </section>
            <section className="sp-card sp-card--side">
              <span className="sp-label">Just played</span>
              {recent.length === 0 && <span className="small muted">No duels yet.</span>}
              {recent.map((t) => {
                const w = t.referee.winner;
                return (
                  <a key={t.duelId} href={`/duel/${t.duelId}`} className="sp-row" style={{ textDecoration: "none", color: "inherit" }}>
                    <span>{w === "draw" ? `${t.pets.a.name} and ${t.pets.b.name} drew` : `${w === "a" ? t.pets.a.name : t.pets.b.name} beat ${w === "a" ? t.pets.b.name : t.pets.a.name}`}</span>
                    <span className="small muted">{t.estimate ? "on the estimates" : (t.rounds?.length ? t.rounds[t.rounds.length - 1].riddle.answer : t.riddle.answer)}</span>
                  </a>
                );
              })}
            </section>
            {ladder.length > 0 && (
              <section className="sp-card sp-card--side">
                <div className="row" style={{ justifyContent: "space-between" }}><span className="sp-label">The ladder</span><span className="row" style={{ gap: 12 }}><a className="small kb-standalone" href="/leaderboard?board=skill">All rankings</a><a className="small kb-standalone" href="/tournament">Sunday tournament</a></span></div>
                <p className="small muted" style={{ margin: "2px 0 6px" }}>Riddle duels won–lost, as the arena contract counts them. All rankings also count Sunday matches and draws, so their records are longer.</p>
                {ladder.map((p, i) => (
                  <div key={p.id} className="sp-row"><span><span className="sp-num muted">{i + 1}</span>&nbsp;&nbsp;{p.name} <span className="small muted">L{p.level}</span></span><span className="sp-num">{p.duelWins}–{p.duelLosses}</span></div>
                ))}
              </section>
            )}
          </aside>
        </div>
      </div>
      {offer && (
        <KeySheet
          name={byId(offer.pet)?.name ?? "your pet"}
          onApprove={async () => { const run = offer.run; try { await signer.setupKey(); setOffer(null); await run(); } catch (e) { setOffer(null); setMsg({ tone: "warn", text: describeTxError(e, "The duel key wasn't added") }); } }}
          onSkip={() => { const run = offer.run; signer.askEveryTime(); setOffer(null); void run(); }}
          onClose={() => setOffer(null)}
        />
      )}
    </main>
  );
}

async function latestDuelFor(petId: string, vs?: string): Promise<{ id: number; status: string } | null> {
  const r = await fetch(`/api/duel/latest?pet=${encodeURIComponent(petId)}${vs ? `&vs=${encodeURIComponent(vs)}` : ""}`, { cache: "no-store" }).catch(() => null);
  if (!r || !r.ok) return null;
  const d = (await r.json()) as { id?: number; status?: string };
  return d.id ? { id: Number(d.id), status: String(d.status) } : null;
}

/** The duel a create_duel just made, once its stake is locked; throws when the contract dropped it. */
async function newDuelFor(petId: string, before: number, vs?: string): Promise<number> {
  for (let i = 0; i < 8; i++) {
    const d = await latestDuelFor(petId, vs);
    if (d && d.id > before && d.status !== "locking") return d.id;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(NOT_LOCKED);
}
