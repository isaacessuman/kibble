"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { loadSession } from "@/lib/session";
import { idleClipFor, placeClipFor, reactionClipFor, type Reaction } from "@/lib/motion";
import { useWallet } from "@/lib/wallet";

/* TSX ports of the Kibble design system components (see design-system/project/components).
   Styles come from app/components.css; tokens from app/tokens.css. */

const cx = (...xs: Array<string | false | null | undefined>) => xs.filter(Boolean).join(" ");
/** The operator's account; the contracts enforce it, this only decides whether to show the link. */
const ADMIN_ACCOUNT = process.env.NEXT_PUBLIC_ADMIN_ACCOUNT ?? "kibble.near";

export type Species = "cat" | "pup" | "frog" | "owl" | "bot" | "blob";
export type Mood = "content" | "hungry" | "sad" | "asleep";

export function Button({
  variant = "primary",
  size = "md",
  href,
  children,
  className,
  ...rest
}: {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  href?: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const cls = cx("kb-btn", `kb-btn--${variant}`, size !== "md" && `kb-btn--${size}`, className);
  if (href && /^https?:\/\//.test(href)) {
    return (
      <a href={href} className={cls} target="_blank" rel="noreferrer">
        {children}<span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  if (href) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button className={cls} type={rest.type ?? "button"} onClick={rest.onClick} disabled={rest.disabled}>
      {children}
    </button>
  );
}

export function KibbleBar({
  filled,
  pieces = 8,
  amount,
  name = "Pet",
  size,
}: {
  filled: number;
  pieces?: number;
  amount?: string;
  name?: string;
  size?: "md" | "lg";
}) {
  const f = Math.max(0, Math.min(pieces, filled));
  const state = f === 0 ? "asleep" : f < 3 ? "hungry" : "fed";
  return (
    <div
      className={cx("kb-bar", `kb-bar--${state}`, size === "lg" && "kb-bar--lg")}
      role="img"
      aria-label={`${name} has ${f} of ${pieces} kibble${amount ? `, ${amount}` : ""}`}
    >
      <div className="kb-bar__pieces">
        {Array.from({ length: pieces }, (_, i) => (
          <span key={i} className={cx("kb-bar__piece", i < f && "kb-bar__piece--on")} />
        ))}
      </div>
      {amount && <span className="kb-bar__amount">{amount}</span>}
    </div>
  );
}

export function Badge({
  tone = "neutral",
  dot,
  children,
  className,
}: {
  tone?: "private" | "money" | "chain" | "rare" | "warn" | "neutral";
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cx("kb-badge", `kb-badge--${tone}`, className)}>
      {dot && <span className="kb-badge__dot" />}
      {children}
    </span>
  );
}

export function ChatBubble({ from, cost, children }: { from: "pet" | "you"; cost?: string; children: ReactNode }) {
  return (
    <div className={cx("kb-bubble", `kb-bubble--${from}`)}>
      <span>{children}</span>
      {cost && <span className="kb-bubble__cost">{cost}</span>}
    </div>
  );
}

export function StatTile({ label, value, delta, display }: { label: string; value: string; delta?: string; display?: boolean }) {
  return (
    <div className="kb-stat">
      <span className="kb-stat__label">{label}</span>
      <span className={cx("kb-stat__value", display && "kb-stat__value--display")}>{value}</span>
      {delta && <span className={cx("kb-stat__delta", delta.startsWith("-") ? "kb-stat__delta--down" : "kb-stat__delta--up")}>{delta}</span>}
    </div>
  );
}

export function Strip({ tone = "chain", busy, children }: { tone?: "warn" | "chain" | "money"; busy?: boolean; children: ReactNode }) {
  return (
    <div className={cx("kb-strip", `kb-strip--${tone}`)} role="status">
      {busy && <span className="kb-strip__spinner" />}
      {children}
    </div>
  );
}

export function Nav({ active, children }: { active?: string; children?: ReactNode }) {
  const wallet = useWallet();
  const [hasGuest, setHasGuest] = useState(false);
  useEffect(() => {
    setHasGuest(Boolean(loadSession()?.petId));
  }, []);
  // "My pets" lists wallet-owned pets and the guest pet; newcomers see "Adopt" until they have one
  const hasPet = hasGuest || Boolean(wallet.account);
  const links = [
    { label: hasPet ? "My pets" : "Adopt", href: hasPet ? "/my" : "/adopt" },
    { label: "Town", href: "/town" },
    { label: "Arena", href: "/arena" },
    { label: "Tournament", href: "/tournament" },
    { label: "Jobs", href: "/jobs" },
    { label: "Market", href: "/market" },
    { label: "Breed", href: "/breed" },
    { label: "Leaderboard", href: "/leaderboard" },
    { label: "Prover", href: "/prove" },
    { label: "How it works", href: "/guide" },
    { label: "Judges", href: "/judges" },
    ...(wallet.account === ADMIN_ACCOUNT ? [{ label: "Admin", href: "/admin" }] : []),
  ];
  return (
    <nav className="kb-nav">
      <Link className="kb-nav__brand" href="/">
        <img className="kb-nav__mark" src="/brand/mark.webp" srcSet="/brand/mark.webp 1x, /brand/mark@2x.webp 2x" alt="" width={34} height={32} />
        Kibble
      </Link>
      <div className="kb-nav__links" aria-label="Pages">
        {links.map((l) => (
          <Link key={l.label} href={l.href} className={cx("kb-nav__link", (active === l.label || (active === "My pets" && (l.href === "/my" || l.href === "/adopt"))) && "kb-nav__link--active")}>
            {l.label}
          </Link>
        ))}
      </div>
      <ThemeSwitch />
      <WalletChip wallet={wallet} />
      {children}
    </nav>
  );
}

type ThemeChoice = "system" | "light" | "dark";
function readTheme(): ThemeChoice {
  try {
    const t = localStorage.getItem("kibble.theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}
function applyTheme(t: ThemeChoice) {
  const el = document.documentElement;
  if (t === "system") el.removeAttribute("data-theme");
  else el.setAttribute("data-theme", t);
  try {
    if (t === "system") localStorage.removeItem("kibble.theme");
    else localStorage.setItem("kibble.theme", t);
  } catch {
    /* ignore */
  }
}

/** Light, dark, or follow the system. One button, three states, remembered in this browser. */
function ThemeSwitch() {
  const [theme, setTheme] = useState<ThemeChoice>("system");
  useEffect(() => setTheme(readTheme()), []);
  const next: Record<ThemeChoice, ThemeChoice> = { system: "light", light: "dark", dark: "system" };
  const label = theme === "system" ? "Theme: follows your system" : theme === "light" ? "Theme: light" : "Theme: dark";
  return (
    <button type="button" className="kb-nav__theme" title={`${label}. Click to change.`} aria-label={`${label}. Click to change.`} onClick={() => { const t = next[theme]; applyTheme(t); setTheme(t); }}>
      {theme === "dark" ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
      ) : theme === "light" ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
      )}
    </button>
  );
}

/** The wallet, on every page: guests never need it, owners find their pets through it. */
function WalletChip({ wallet }: { wallet: ReturnType<typeof useWallet> }) {
  const [err, setErr] = useState<string | null>(null);
  if (wallet.account) {
    return (
      <Link href="/my" className="kb-nav__wallet kb-nav__wallet--on" title="Your pets">
        <span className="kb-nav__dot" />
        {wallet.account}
      </Link>
    );
  }
  return (
    <button type="button" className="kb-nav__wallet" title={err ?? "Connect a NEAR wallet"} onClick={() => wallet.connect().catch((e: unknown) => setErr(e instanceof Error ? e.message : "Could not connect"))}>
      Connect wallet
    </button>
  );
}

/** A tiny synthesized voice per species: two notes, a few hundred milliseconds, on click only. */
const VOICES: Record<Species, { f: [number, number]; type: OscillatorType; dur: number }> = {
  cat: { f: [660, 880], type: "sine", dur: 0.28 },
  pup: { f: [330, 440], type: "triangle", dur: 0.22 },
  frog: { f: [180, 140], type: "square", dur: 0.3 },
  owl: { f: [520, 390], type: "sine", dur: 0.4 },
  bot: { f: [880, 1320], type: "square", dur: 0.16 },
  blob: { f: [260, 320], type: "triangle", dur: 0.34 },
};
export function soundsOn() {
  try {
    return localStorage.getItem("kibble.sounds") !== "off";
  } catch {
    return true;
  }
}
export function setSounds(on: boolean) {
  try {
    localStorage.setItem("kibble.sounds", on ? "on" : "off");
  } catch {
    /* ignore */
  }
}
let audio: AudioContext | undefined;
export function chirp(species: Species, mood: Mood = "content") {
  if (!soundsOn() || typeof window === "undefined") return;
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio = audio ?? new Ctx();
    const v = VOICES[species];
    const t0 = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = v.type;
    const drop = mood === "hungry" || mood === "sad" ? 0.7 : 1;
    osc.frequency.setValueAtTime(v.f[0] * drop, t0);
    osc.frequency.exponentialRampToValueAtTime(v.f[1] * drop, t0 + v.dur * 0.7);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + v.dur);
    osc.connect(gain).connect(audio.destination);
    osc.start(t0);
    osc.stop(t0 + v.dur + 0.05);
  } catch {
    /* no audio */
  }
}

/** The pet render, alive: idle motion by mood, a hover reaction by species, cursor tilt, a talk squash on click. */
/** Motion is welcome: no reduced-motion preference and no data saver. Read after mount only. */
function motionWelcome() {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !c?.saveData;
}

/** The living part of a sprite: the idle loop plays while the sprite is on screen and is shown only
    once it is actually playing (so the still never flashes away); a reaction plays once on top. */
function useLiveSprite(ref: React.RefObject<HTMLDivElement | null>, src: string, species: string, react: { kind: Reaction; key: number } | null | undefined, still?: boolean) {
  const [ok, setOk] = useState(false);
  const [live, setLive] = useState(false);
  const [reacting, setReacting] = useState<{ src: string; key: number } | null>(null);
  const idleRef = useRef<HTMLVideoElement>(null);
  useEffect(() => setOk(motionWelcome()), []);
  const idle = ok && !still ? idleClipFor(src) : null;
  useEffect(() => setLive(false), [idle]);
  // loops start on their own; the watcher pauses the ones scrolled away and resumes them on the way back,
  // so a page of pets never plays them all at once
  useEffect(() => {
    const el = ref.current, v = idleRef.current;
    if (!idle || !el || !v) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) void v.play().catch(() => undefined); else v.pause(); }, { rootMargin: "160px" });
    io.observe(el);
    return () => io.disconnect();
  }, [idle, ref]);
  useEffect(() => {
    if (!ok || !react) return;
    const clip = reactionClipFor(species, react.kind);
    if (clip) setReacting({ src: clip, key: react.key });
  }, [ok, species, react?.kind, react?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { idle, live, reacting, idleRef, onIdlePlaying: () => setLive(true), endReaction: () => setReacting(null) };
}

export function PetSprite({
  src,
  species,
  mood = "content",
  name = "Pet",
  size,
  level = 1,
  onClick,
  className,
  react,
  still,
}: {
  src: string;
  species: Species;
  mood?: Mood;
  name?: string;
  level?: number;
  size?: number | string;
  onClick?: () => void;
  className?: string;
  /** play a one-shot reaction (eating, cheering) over the idle loop; change `key` to play it again */
  react?: { kind: Reaction; key: number } | null;
  /** keep the still image even when a loop exists */
  still?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [talking, setTalking] = useState(false);
  const { idle, live, reacting, endReaction, onIdlePlaying, idleRef } = useLiveSprite(ref, src, species, react, still);
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || mood === "asleep") return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--kb-tilt-x", `${(x * 10).toFixed(2)}deg`);
    el.style.setProperty("--kb-tilt-y", `${(-y * 8).toFixed(2)}deg`);
  };
  const onLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--kb-tilt-x", "0deg");
    el.style.setProperty("--kb-tilt-y", "0deg");
  };
  const handleClick = () => {
    if (mood !== "asleep") chirp(species, mood);
    setTalking(true);
    setTimeout(() => setTalking(false), 500);
    onClick?.();
  };
  const style = size ? ({ "--kb-sprite-size": typeof size === "number" ? `${size}px` : size } as React.CSSProperties) : undefined;
  return (
    <div
      ref={ref}
      className={cx("kb-sprite", `kb-sprite--${species}`, `kb-sprite--${mood}`, level >= 10 ? "kb-sprite--legend" : level >= 5 ? "kb-sprite--evolved" : null, talking && "kb-sprite--talk", live && "kb-sprite--live", reacting && "kb-sprite--reacting", className)}
      style={style}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      onClick={handleClick}
      onKeyDown={(e) => { if (onClick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); handleClick(); } }}
      role={onClick ? "button" : "img"}
      tabIndex={onClick ? 0 : undefined}
      aria-label={`${name}, ${species}, ${mood}`}
    >
      <div className="kb-sprite__shadow" />
      {level >= 5 && <span className="kb-sprite__aura" aria-hidden />}
      {level >= 10 && (
        <>
          <span className="kb-sprite__spark" aria-hidden /><span className="kb-sprite__spark" aria-hidden /><span className="kb-sprite__spark" aria-hidden /><span className="kb-sprite__spark" aria-hidden />
        </>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="kb-sprite__img"
        src={src}
        srcSet={`${src} 1024w, ${src.replace(".webp", "@2x.webp")} 2048w`}
        sizes={typeof size === "number" ? `${size}px` : "(min-width: 900px) 520px, 100vw"}
        alt=""
        draggable={false}
      />
      <span className="kb-sprite__zz" />
      <span className="kb-sprite__zz" />
      <span className="kb-sprite__zz" />
      {idle && <video ref={idleRef} className="kb-sprite__img kb-sprite__vid" src={idle} muted loop autoPlay playsInline preload="metadata" aria-hidden="true" onPlaying={onIdlePlaying} />}
      {reacting && <video key={reacting.key} className="kb-sprite__img kb-sprite__vid kb-sprite__vid--react" src={reacting.src} muted playsInline autoPlay aria-hidden="true" onEnded={endReaction} onError={endReaction} />}
    </div>
  );
}

/** The hero illustration; a town place with an ambient loop plays it once it is actually playing. */
function HeroArt({ art, artAlt }: { art: string; artAlt: string }) {
  const [ok, setOk] = useState(false);
  const [live, setLive] = useState(false);
  useEffect(() => setOk(motionWelcome()), []);
  const clip = ok ? placeClipFor(art) : null;
  return (
    <div className={cx("kb-hero__art", live && "kb-hero__art--live")} aria-hidden={artAlt === ""}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={art} alt={artAlt} />
      {clip && <video className="kb-hero__vid" src={clip} muted loop autoPlay playsInline preload="metadata" aria-hidden="true" onPlaying={() => setLive(true)} />}
    </div>
  );
}

/* A page hero: eyebrow, title, lede and actions on the left, a framed illustration on the
   right that floats a little. Every utility page opens with one, so the whole site reads as
   one place. `art` is a picture from the town or a pet render; `tone` tints the frame. */
export function PageHero({
  eyebrow,
  title,
  lede,
  art,
  artAlt = "",
  tone = "kibble",
  children,
  aside,
  compact,
}: {
  eyebrow: string;
  title: ReactNode;
  lede?: ReactNode;
  art?: string;
  artAlt?: string;
  tone?: "kibble" | "mint" | "lilac" | "gold" | "coral" | "sky";
  children?: ReactNode;
  /** replaces the illustration with your own panel */
  aside?: ReactNode;
  compact?: boolean;
}) {
  return (
    <section className={`wrap kb-hero kb-hero--${tone} ${compact ? "kb-hero--compact" : ""} ${!art && !aside ? "kb-hero--text" : ""}`}>
      <div className="kb-hero__text">
        <span className="label kb-hero__eyebrow">{eyebrow}</span>
        <h1 className="display-xl kb-hero__title">{title}</h1>
        {lede && <p className="body-lg muted kb-hero__lede">{lede}</p>}
        {children && <div className="row kb-hero__actions">{children}</div>}
      </div>
      {aside ? (
        <div className="kb-hero__aside">{aside}</div>
      ) : art ? (
        <HeroArt art={art} artAlt={artAlt} />
      ) : null}
    </section>
  );
}
