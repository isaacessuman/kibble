"use client";

import { useEffect, useState } from "react";
import { loadSession } from "@/lib/session";
import { StarsSheet, resumeAdoption, type StarsItem } from "./stars-sheet";
import { useWallet } from "@/lib/wallet";
import { telegramCarry } from "@/lib/move";

const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";

/* The big pet (design A): the pet fills the screen with a speech bubble, three rings (full, happy,
   smart) and three big buttons. Inside Telegram it signs in with Telegram's initData, so the pets this
   person follows with @PlayKibbleBot show up at once; a guest pet or a wallet's pets join them. */

type TgPet = { id: string; name: string; species: string; level: number; xp: number; xpToNext: number; kibble: number; mood: string; savingsNear: number; img: string; streak: number; week: string[]; next: { name: string; left: number } | null; friends: number; line: string | null; riddle: { id: string; yes: number } | null };
type TgWebApp = { initData: string; CloudStorage?: Parameters<typeof telegramCarry>[0]; ready: () => void; expand: () => void; setHeaderColor?: (c: string) => void; setBackgroundColor?: (c: string) => void; BackButton?: { hide: () => void }; HapticFeedback?: { impactOccurred: (s: string) => void } };
declare global { interface Window { Telegram?: { WebApp?: TgWebApp } } }

const SDK = "https://telegram.org/js/telegram-web-app.js";
const HAPPY: Record<string, number> = { content: 90, hungry: 45, sad: 35, asleep: 5 };
const PICK = "kibble.tg.pet";

/** Telegram's Mini App script, loaded once; null outside Telegram (also used by /adopt). */
export function loadSdk(): Promise<TgWebApp | null> {
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  // outside Telegram's mini app there is nothing to load: no third-party script for ordinary visitors
  let launched = false;
  try { launched = !!sessionStorage.getItem("__telegram__initParams"); } catch { /* private mode */ }
  if (!launched && !/tgWebApp/.test(window.location.hash + window.location.search) && !/Telegram/i.test(navigator.userAgent)) return Promise.resolve(null);
  return new Promise((done) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.onload = () => done(window.Telegram?.WebApp ?? null);
    s.onerror = () => done(null);
    document.head.appendChild(s);
  });
}

function Ring({ label, pct, color, text }: { label: string; pct: number; color: string; text: string }) {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div className="tg-ring">
      <div className="tg-ring__dial" style={{ ["--p" as string]: p, ["--c" as string]: color }}><span>{text}</span></div>
      <b>{label}</b>
    </div>
  );
}

export function TgHome() {
  const wallet = useWallet();
  const [pets, setPets] = useState<TgPet[] | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [inTelegram, setInTelegram] = useState(false);
  const [stars, setStars] = useState<{ items: StarsItem[]; gifts: boolean }>({ items: [], gifts: false });
  const [sheet, setSheet] = useState<"feed" | "adopt" | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    fetch("/api/stars/catalogue").then((r) => r.json()).then((j: { items: StarsItem[]; gifts: boolean }) => setStars(j)).catch(() => undefined);
  }, []);

  useEffect(() => {
    let off = false;
    (async () => {
      const wa = await loadSdk();
      const initData = wa?.initData ?? "";
      if (wa && initData) {
        setInTelegram(true);
        wa.ready();
        wa.expand();
        wa.setHeaderColor?.("#fbf7ef");
        wa.setBackgroundColor?.("#fbf7ef");
        wa.BackButton?.hide();
      }
      // pets carried over from the old address through Telegram's storage (lib/move.ts)
      if (wa && initData) await telegramCarry(wa.CloudStorage).catch(() => []);
      // a Stars adoption paid while the app was closed lands here first
      if (wa && initData) await resumeAdoption().catch(() => null);
      const guest = loadSession()?.petId;
      try { setPick(localStorage.getItem(PICK)); } catch { /* private mode */ }
      const r = await fetch("/api/tg/home", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData, ids: guest ? [guest] : [], account: wallet.account ?? undefined }) });
      const j = (await r.json().catch(() => ({ pets: [] }))) as { user: { name: string } | null; pets: TgPet[] };
      if (off) return;
      setWho(j.user?.name ?? null);
      setPets(j.pets ?? []);
    })();
    return () => { off = true; };
  }, [wallet.account, reload]);

  const pet = pets?.find((p) => p.id === pick) ?? pets?.[0] ?? null;
  const choose = (id: string) => {
    setPick(id);
    try { localStorage.setItem(PICK, id); } catch { /* ignore */ }
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light");
  };

  return (
    <div className={`tg${inTelegram ? " is-tg" : ""}`}>
      <main className="tg-main">
        {pets === null ? (
          <div className="tg-empty"><div className="tg-spin" aria-label="Loading" /></div>
        ) : !pet ? (
          <div className="tg-empty">
            <img src="/pets/cut/pup-fed.webp" alt="" width={200} height={200} className="tg-bob" />
            <h1>{who ? `Hi ${who}!` : "Hi!"} Adopt your first pet.</h1>
            <p>It lives on NEAR in its own account, which we make for you: no wallet to set up. It thinks with private AI and writes to you {inTelegram ? "here" : "in Telegram"} every morning.</p>
            {!inTelegram && <p className="tg-note">This page is Kibble&apos;s Telegram Mini App. <a href={`https://t.me/${TG_BOT}`}>Open it in Telegram</a> to adopt with Stars and get your pet&apos;s letters there.</p>}
            {inTelegram ? (
              <>
                <button className="tg-cta tg-cta--stars" onClick={() => setSheet("adopt")}>Adopt with Telegram Stars ⭐</button>
                <a className="tg-link" href="/adopt">or adopt with a wallet or an adoption code</a>
              </>
            ) : (
              <a className="tg-cta" href="/adopt">Adopt a pet</a>
            )}
            <a className="tg-link" href="/leaderboard">or meet the town&apos;s pets</a>
          </div>
        ) : (
          <>
            {pets && pets.length > 1 && (
              <div className="tg-chips" role="tablist" aria-label="Your pets">
                {pets.map((p) => <button key={p.id} role="tab" aria-selected={p.id === pet.id} className={p.id === pet.id ? "on" : ""} onClick={() => choose(p.id)}><img src={`/pets/cut/${p.species}-fed.webp`} alt="" width={28} height={28} />{p.name}</button>)}
              </div>
            )}
            <header className="tg-head">
              <div>
                <h1>{pet.name}</h1>
                <span>{pet.species} · level {pet.level}{pet.streak > 0 ? ` · ${pet.streak}-day streak 🔥` : ""}</span>
              </div>
              {pet.savingsNear > 0 && <span className="tg-jar">{pet.savingsNear.toFixed(2)} Ⓝ jar</span>}
            </header>
            <section className="tg-stage">
              <div className="tg-shadow" />
              <img src={pet.img} alt={pet.name} className="tg-pet tg-bob" />
              <p className="tg-bubble">{pet.mood === "hungry" ? "My bowl's nearly empty…" : pet.mood === "asleep" ? "Zzz… (feed me to wake me)" : pet.line ?? (pet.riddle ? "I saved you a riddle. Want it?" : "Hi! I missed you.")}</p>
            </section>
            <section className="tg-rings">
              <Ring label="Full" pct={(pet.kibble / 8) * 100} color="#ff7a1a" text={`${Math.round((pet.kibble / 8) * 100)}%`} />
              <Ring label="Happy" pct={HAPPY[pet.mood] ?? 60} color="#1f9f73" text={`${HAPPY[pet.mood] ?? 60}%`} />
              <Ring label="Smart" pct={(pet.xp / Math.max(1, pet.xpToNext)) * 100} color="#5a3fc4" text={`L${pet.level}`} />
            </section>
            <section className="tg-streak" aria-label={`${pet.streak}-day streak`}>
              <div className="tg-streak__row">{pet.week.map((st, i) => <i key={i} className={`is-${st}`}>{st === "cared" ? "🔥" : st === "frozen" ? "🧊" : ""}</i>)}</div>
              <span>{pet.next ? `${pet.next.left} more ${pet.next.left === 1 ? "day" : "days"} to the ${pet.next.name}` : "Both streak looks earned. One missed day a week is forgiven."}{pet.friends ? ` · fed by ${pet.friends} ${pet.friends === 1 ? "friend" : "friends"} this week` : ""}</span>
            </section>
            <section className="tg-actions">
              {inTelegram ? (
                <button className="tg-big tg-feed" onClick={() => setSheet("feed")}><span aria-hidden>🍲</span>Feed</button>
              ) : (
                <a className="tg-big tg-feed" href={`/pet/${pet.id}?feed=1`}><span aria-hidden>🍲</span>Feed</a>
              )}
              <a className="tg-big tg-talk" href={`/pet/${pet.id}#say`}><span aria-hidden>💬</span>Talk</a>
              <a className="tg-big tg-riddle" href={pet.riddle ? `/predict?m=${pet.riddle.id}` : "/race"}><span aria-hidden>❓</span>{pet.riddle ? `Riddle · ${pet.riddle.yes}%` : "Riddle"}</a>
            </section>
          </>
        )}
      </main>
      {sheet && (
        <StarsSheet
          mode={sheet}
          pet={sheet === "feed" && pet ? { id: pet.id, name: pet.name } : undefined}
          items={stars.items}
          gifts={stars.gifts}
          onClose={() => setSheet(null)}
          onAdopted={(s) => { choose(s.petId); setReload((n) => n + 1); }}
          onFed={() => setReload((n) => n + 1)}
        />
      )}
      <nav className="tg-tabs" aria-label="Kibble">
        <a className="on" href="/tg"><span aria-hidden>🐾</span>Pet</a>
        <a href="/predict"><span aria-hidden>❓</span>Odds</a>
        <a href="/shop"><span aria-hidden>🛍</span>Shop</a>
        <a href="/earn"><span aria-hidden>💧</span>Earn</a>
      </nav>
    </div>
  );
}
