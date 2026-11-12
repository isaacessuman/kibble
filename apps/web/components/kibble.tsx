"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { loadSession } from "@/lib/session";
import { idleClipFor, placeClipFor, reactionClipFor, type Reaction } from "@/lib/motion";
import { connectedWalletName, useWallet } from "@/lib/wallet";
import { nearAuthLogin, useNearAuth } from "@/lib/near-auth";
import { rpcPost } from "@/lib/browser-rpc";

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
    // an API endpoint is a document to open, not a page to prefetch (a prefetch of a paid endpoint answers 402)
    if (href.startsWith("/api/")) return <a href={href} className={cls}>{children}</a>;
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

/** The leaf a self-sustaining pet wears: its savings pay for at least a thought a day. */
export function LeafBadge({ label = "Feeds itself", compact = false }: { label?: string; compact?: boolean }) {
  return (
    <span className={`kb-leaf${compact ? " kb-leaf--sm" : ""}`} title="Estimated: at about 4% a year, its savings earn the price of a basic thought a day" aria-label={compact ? label : undefined}>
      <svg viewBox="0 0 24 24" width={compact ? 14 : 16} height={compact ? 14 : 16} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15" /><path d="M5 19l7-7" /></svg>
      {!compact && label}
    </span>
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

type NavEntry = { label: string; href: string; desc: string; img: string };
type NavGroup = { id: "town" | "arena" | "odds" | "learn"; label: string; entries: NavEntry[] };
/* Five places (Isaac, 31 Oct, for the DeFi track): your pets; Town for a pet's life and its economy;
   Arena for the games; Kibble Odds for every market (the DeFi product, in one place); Learn.
   Each entry's picture is a small square cut from the artwork of the page it opens (public/nav), so the
   menu shows the place, not a stand-in pet. */
const NAV_GROUPS: NavGroup[] = [
  { id: "town", label: "Town", entries: [
    { label: "Town", href: "/town", desc: "Walk, drive and race round the harbour and ten islands in 3D, as your pet", img: "/nav/town.webp" },
    { label: "Errands", href: "/errands", desc: "Your pet does chain chores; sponsor any pet's meals", img: "/nav/errands.webp" },
    { label: "Shop", href: "/shop", desc: "Looks for your pet, cosmetics only", img: "/nav/shop.webp" },
    { label: "Market", href: "/market", desc: "Buy and sell pets with their kibble inside", img: "/nav/market.webp" },
    { label: "Breed", href: "/breed", desc: "The nursery: two pets, one new pet", img: "/nav/breed.webp" },
    { label: "Shelter", href: "/shelter", desc: "Pets asleep and alone for two weeks: take one home", img: "/nav/shelter.webp" },
  ] },
  { id: "arena", label: "Arena", entries: [
    { label: "Arena", href: "/arena", desc: "Riddle duels for real kibble", img: "/nav/arena.webp" },
    { label: "Tournament", href: "/tournament", desc: "Sundays: a riddle bracket for a cup", img: "/nav/tournament.webp" },
    { label: "Riddle race", href: "/race", desc: "One riddle a day: answer it before your pet does, inside a minute", img: "/nav/race.webp" },
    { label: "Leaderboard", href: "/leaderboard", desc: "Who leads, who is hungry", img: "/nav/leaderboard.webp" },
  ] },
  { id: "odds", label: "Kibble Odds", entries: [
    { label: "Odds home", href: "/odds", desc: "The pool, the volume and what's open now", img: "/nav/odds.webp" },
    { label: "Predict", href: "/predict", desc: "Duels, riddles and Sundays to bet on", img: "/nav/predict.webp" },
    { label: "Trade odds", href: "/trade", desc: "Season shares with candlesticks", img: "/nav/trade.webp" },
    { label: "Earn", href: "/earn", desc: "Back the pool: share its fees, and its losses", img: "/nav/earn.webp" },
    { label: "Lottery", href: "/odds/lottery", desc: "One pet drawn each Saturday: its tickets share the pot", img: "/nav/lottery.webp" },
    { label: "My positions", href: "/predict?view=mine", desc: "Your shares, fills and claims", img: "/nav/positions.webp" },
    { label: "Rules", href: "/odds/rules", desc: "How markets open, settle and pay", img: "/nav/rules.webp" },
  ] },
  { id: "learn", label: "Learn", entries: [
    { label: "How it works", href: "/guide", desc: "The whole game on one page", img: "/nav/guide.webp" },
    { label: "Prover", href: "/prove", desc: "Check a pet's prompt, diary and signature yourself", img: "/nav/prover.webp" },
    { label: "Judges", href: "/judges", desc: "The tour for judges, stop by stop", img: "/nav/judges.webp" },
    { label: "Ways to earn", href: "/money", desc: "Every way to earn, safest first, and an estimator", img: "/nav/earn.webp" },
    { label: "Stats", href: "/stats", desc: "Pets, thoughts, treasuries and top pets, from the chain", img: "/nav/stats.webp" },
    { label: "Hire a pet", href: "/hire", desc: "The API: agents and apps pay a pet to do an errand", img: "/nav/hire.webp" },
    { label: "Rob Pudding", href: "/rob", desc: "Try to talk a pet out of its money, and watch NEAR refuse", img: "/nav/rob.webp" },
  ] },
];
const groupOf = (active?: string) => NAV_GROUPS.find((g) => g.entries.some((e) => e.label === active))?.id;

const NAV_ICONS = {
  home: <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />,
  map: <><path d="M9 4l6 2 5-2v14l-5 2-6-2-5 2V6z" /><path d="M9 4v14M15 6v14" /></>,
  arena: <><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8" /></>,
  odds: <><path d="M4 20V4M4 20h16" /><path d="M8 15l3-4 3 2 5-6" /></>,
  town: <><path d="M9 4l6 2 5-2v14l-5 2-6-2-5 2V6z" /><path d="M9 4v14M15 6v14" /></>,
  learn: <><path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h9" /></>,
} as const;
function NavIcon({ name }: { name: keyof typeof NAV_ICONS }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{NAV_ICONS[name]}</svg>;
}

function NavEntries({ group, onPick }: { group: NavGroup; onPick: () => void }) {
  return (
    <ul className="kb-menu__list">
      {group.entries.map((e) => (
        <li key={e.href}>
          <Link href={e.href} className="kb-menu__entry" onClick={onPick}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={e.img} alt="" width={52} height={52} loading="lazy" />
            <span className="kb-menu__text"><span className="kb-menu__title">{e.label}</span><span className="kb-menu__desc">{e.desc}</span></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Nav({ active, children }: { active?: string; children?: ReactNode }) {
  const wallet = useWallet();
  const [hasGuest, setHasGuest] = useState(false);
  const [open, setOpen] = useState<NavGroup["id"] | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setHasGuest(Boolean(loadSession()?.petId));
  }, []);
  // close the open menu on a click elsewhere or on Escape
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || sheetRef.current?.contains(t)) return;
      setOpen(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  // "My pets" lists wallet-owned pets and the guest pet; newcomers see "Adopt" until they have one
  const hasPet = hasGuest || Boolean(wallet.account);
  const mine = { label: hasPet ? "My pets" : "Adopt", href: hasPet ? "/my" : "/adopt" };
  const isAdmin = wallet.account === ADMIN_ACCOUNT;
  const groups = isAdmin
    ? NAV_GROUPS.map((g) => (g.id === "learn" ? { ...g, entries: [...g.entries, { label: "Admin", href: "/admin", desc: "Balances, top-ups and the treasury", img: "/brand/mark@2x.webp" }] } : g))
    : NAV_GROUPS;
  const activeGroup = groupOf(active) ?? (active === "Admin" ? "learn" : undefined);
  // a pet page is "My pets" only for someone with pets: a visitor on another pet's page saw "Adopt" lit (12 Nov)
  const mineActive = (active === "My pets" && hasPet) || active === "Adopt";
  const openGroup = groups.find((g) => g.id === open);
  return (
    <>
      <nav className="kb-nav">
        <Link className="kb-nav__brand" href="/">
          <img className="kb-nav__mark" src="/brand/mark.webp" srcSet="/brand/mark.webp 1x, /brand/mark@2x.webp 2x" alt="" width={34} height={32} />
          Kibble
        </Link>
        <div className="kb-nav__links" ref={menuRef}>
          <Link href={mine.href} className={cx("kb-nav__link", mineActive && "kb-nav__link--active")}>{mine.label}</Link>
          {groups.map((g) => (
            <div key={g.id} className="kb-menu">
              <button type="button" className={cx("kb-nav__link kb-nav__drop", activeGroup === g.id && "kb-nav__link--active", open === g.id && "kb-nav__drop--open")} aria-expanded={open === g.id} aria-controls={`menu-${g.id}`} onClick={() => setOpen(open === g.id ? null : g.id)}>
                {g.label}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 10l5 5 5-5" /></svg>
              </button>
              {open === g.id && (
                <div id={`menu-${g.id}`} className="kb-menu__panel">
                  <NavEntries group={g} onPick={() => setOpen(null)} />
                </div>
              )}
            </div>
          ))}
        </div>
        <ThemeSwitch />
        <WalletChip wallet={wallet} />
        {/* a page's own nav button (the home page's Adopt): hidden on phones, where it wrapped to a second row
            under the logo and the page shows the same action large (5 Nov scan) */}
        {children && <span className="kb-nav__extra">{children}</span>}
      </nav>
      <BackBar hasPet={hasPet} />
      {/* phones: the same five places as a bottom bar; the three groups open as a sheet */}
      <div className="kb-tabbar" ref={sheetRef}>
        {openGroup && (
          <div id={`sheet-${openGroup.id}`} className="kb-tabbar__sheet" role="dialog" aria-label={openGroup.label}>
            <span className="kb-tabbar__grip" aria-hidden="true" />
            <NavEntries group={openGroup} onPick={() => setOpen(null)} />
          </div>
        )}
        <nav className="kb-tabbar__bar" aria-label="Main">
          <Link href={mine.href} className={cx("kb-tabbar__tab", mineActive && "kb-tabbar__tab--on")}><NavIcon name="home" />{mine.label}</Link>
          {groups.map((g) => (
            <button key={g.id} type="button" className={cx("kb-tabbar__tab", (activeGroup === g.id || open === g.id) && "kb-tabbar__tab--on")} aria-expanded={open === g.id} aria-controls={`sheet-${g.id}`} onClick={() => setOpen(open === g.id ? null : g.id)}>
              <NavIcon name={g.id} />{g.id === "odds" ? "Odds" : g.label}
            </button>
          ))}
        </nav>
      </div>
      {open && <div className="kb-tabbar__scrim" aria-hidden="true" />}
    </>
  );
}

/** Where a subpage leads back to (Isaac, 31 Oct: "subpages have no way back to the main page"). Market
    subpages draw their own "Back to the street", so they aren't listed here. */
export function backFor(path: string, hasPet: boolean): { href: string; label: string } | null {
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/pet\/([^/]+)\/(ledger|letter)/))) return { href: `/pet/${m[1]}`, label: "Back to the pet" };
  if ((m = path.match(/^\/(?:card|passport)\/([^/]+)/))) return { href: `/pet/${m[1]}`, label: "Back to the pet" };
  if (/^\/portrait\//.test(path)) return { href: "/shop", label: "Back to the shop" };
  if (/^\/pet\/[^/]+\/?$/.test(path)) return hasPet ? { href: "/my", label: "Back to my pets" } : { href: "/leaderboard", label: "Back to all pets" };
  if ((m = path.match(/^\/duel\/([^/]+)\/proof/))) return { href: `/duel/${m[1]}`, label: "Back to the duel" };
  if (/^\/duel\//.test(path) || /^\/tournament\/?$/.test(path)) return { href: "/arena", label: "Back to the arena" };
  if (/^\/race\/?$/.test(path)) return hasPet ? { href: "/my", label: "Back to my pets" } : { href: "/arena", label: "Back to the arena" };
  if (/^\/odds\//.test(path)) return { href: "/odds", label: "Back to Kibble Odds" };
  return null;
}

function BackBar({ hasPet }: { hasPet: boolean }) {
  const path = usePathname() ?? "";
  const back = backFor(path, hasPet);
  if (!back) return null;
  return (
    <div className="kb-back">
      <Link href={back.href} className="kb-back__link">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        {back.label}
      </Link>
    </div>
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

/** The wallet, on every page: guests never need it, owners find their pets through it. Signed out, it is
    "Sign in" with two ways in: Google or email (NEAR Auth, lib/near-auth.ts) and a NEAR wallet; with no
    NEAR Auth client id set it stays "Connect wallet". Signed in, the account name opens a menu (a sheet
    on phones) with My pets, the address and Disconnect or Sign out. */
function WalletChip({ wallet }: { wallet: ReturnType<typeof useWallet> }) {
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<{ name: string | null; near: string | null }>({ name: null, near: null });
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nearAuth = useNearAuth();
  const account = wallet.account;
  const social = wallet.via === "nearauth" ? nearAuth.user : null;
  // close on a click elsewhere or on Escape
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  // which wallet and how much NEAR, read when the menu opens
  useEffect(() => {
    if (!open || !account) return;
    let live = true;
    if (!social) void connectedWalletName().then((name) => live && setInfo((i) => ({ ...i, name })));
    void rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "final", account_id: account } }) })
      .then((r) => r.json())
      .then((j: { result?: { amount?: string } }) => { if (live && j.result?.amount) setInfo((i) => ({ ...i, near: (Number(BigInt(j.result!.amount!) / 10n ** 20n) / 1e4).toFixed(2) })); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [open, account, social]);
  const chevron = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 10l5 5 5-5" /></svg>;
  if (account || social) {
    const copy = () => {
      if (!account) return;
      navigator.clipboard.writeText(account).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined);
    };
    return (
      <div className="kb-acct" ref={ref}>
        <button type="button" className={cx("kb-nav__wallet kb-nav__wallet--on", open && "kb-nav__wallet--open")} aria-expanded={open} aria-controls="kb-acct-menu" onClick={() => setOpen(!open)}>
          <span className="kb-nav__dot" />
          <span className="kb-acct__name">{account ?? social?.email ?? "Signed in"}</span>
          {chevron}
        </button>
        {open && (
          <>
            <div className="kb-acct__scrim" aria-hidden="true" />
            <div id="kb-acct-menu" className="kb-acct__panel" role="menu" aria-label="Your account">
              <span className="kb-tabbar__grip kb-acct__grip" aria-hidden="true" />
              <div className="kb-acct__head">
                <span className="kb-acct__label">{social ? `Signed in with ${social.via}` : info.name ? `Connected with ${info.name}` : "Connected"}</span>
                {social?.email && account && <span className="kb-acct__bal">{social.email}</span>}
                {account ? <span className="kb-acct__id">{account}</span> : <span className="kb-acct__bal">No NEAR account yet. Adopt a pet with Play as guest and its NEAR account is made for this sign-in.</span>}
                {account && info.near && <span className="kb-acct__bal">{info.near} NEAR</span>}
              </div>
              <hr className="kb-acct__hr" />
              {account ? (
                <>
                  <Link role="menuitem" className="kb-acct__item" href="/my" onClick={() => setOpen(false)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>My pets
                  </Link>
                  <button role="menuitem" type="button" className="kb-acct__item" onClick={copy}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg>{copied ? "Copied" : "Copy address"}
                  </button>
                  <a role="menuitem" className="kb-acct__item" href={`https://nearblocks.io/address/${account}`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>View on NearBlocks
                  </a>
                </>
              ) : (
                <Link role="menuitem" className="kb-acct__item" href="/adopt" onClick={() => setOpen(false)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>Adopt a pet
                </Link>
              )}
              <hr className="kb-acct__hr" />
              <button role="menuitem" type="button" className="kb-acct__item kb-acct__item--out" onClick={() => { setOpen(false); void wallet.disconnect(); }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10" /></svg>{social ? "Sign out" : "Disconnect"}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }
  const connect = () => wallet.connect().catch((e: unknown) => setErr(e instanceof Error ? e.message : "Could not connect"));
  if (!nearAuth.enabled) {
    return (
      <button type="button" className="kb-nav__wallet" title={err ?? "Connect a NEAR wallet"} onClick={connect}>
        Connect wallet
      </button>
    );
  }
  return (
    <div className="kb-acct" ref={ref}>
      <button type="button" className={cx("kb-nav__wallet", open && "kb-nav__wallet--open")} title={err ?? "Sign in with Google, email or a NEAR wallet"} aria-expanded={open} aria-controls="kb-signin-menu" onClick={() => setOpen(!open)}>
        Sign in
        {chevron}
      </button>
      {open && (
        <>
          <div className="kb-acct__scrim" aria-hidden="true" />
          <div id="kb-signin-menu" className="kb-acct__panel" role="menu" aria-label="Sign in">
            <span className="kb-tabbar__grip kb-acct__grip" aria-hidden="true" />
            {/* the popup has to open inside this click, so nothing is awaited before nearAuthLogin */}
            <button role="menuitem" type="button" className="kb-acct__item" onClick={() => { setOpen(false); nearAuthLogin().catch((e: unknown) => { setErr(e instanceof Error ? e.message : "Could not sign in"); setOpen(true); }); }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>Continue with Google or email
            </button>
            <button role="menuitem" type="button" className="kb-acct__item" onClick={() => { setOpen(false); void connect(); }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M16 12h2M3 9h15" /></svg>Connect a NEAR wallet
            </button>
            {err && <span className="kb-acct__bal" role="alert" style={{ padding: "6px 12px" }}>{err}</span>}
          </div>
        </>
      )}
    </div>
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
export function motionWelcome() {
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
        // the cut-outs (public/pets/cut) come in one size, with no @2x file
        srcSet={src.includes("/cut/") ? undefined : `${src} 1024w, ${src.replace(".webp", "@2x.webp")} 2048w`}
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

/* A page hero in the Sky style of the landing page: a centred eyebrow pill, a big title whose
   last phrase turns Kibble orange, the lede and actions, then the page's place in Kibble Town
   rising out of a warm sky. A pet render (`art` under /pets/) bobs on a disc in front of the
   place; `aside` floats as a card over the place's foot. The hero keeps its light sky in dark mode,
   like the landing hero, so its colours are its own. */
const TONE_PLACE: Record<string, string> = { kibble: "diner", mint: "lawn", lilac: "workshop", gold: "market", coral: "arena", sky: "shelter" };
function withAccent(title: ReactNode): ReactNode {
  if (typeof title !== "string") return title;
  const comma = title.lastIndexOf(", ");
  let cut = comma > 0 ? comma + 2 : -1;
  if (cut < 0) {
    const words = title.split(" ");
    if (words.length < 3) return title;
    const n = words.length >= 6 ? 3 : 2;
    cut = words.slice(0, words.length - n).join(" ").length + 1;
  }
  return <>{title.slice(0, cut)}<span className="kb-sky__accent">{title.slice(cut)}</span></>;
}
function SkyBand({ art, artAlt, tone, compact }: { art?: string; artAlt: string; tone: string; compact?: boolean }) {
  const pet = art?.startsWith("/pets/") ? art : undefined;
  const place = art && !pet ? art : `/town/places/${TONE_PLACE[tone] ?? "lawn"}.jpg`;
  const [ok, setOk] = useState(false);
  const [live, setLive] = useState(false);
  useEffect(() => setOk(motionWelcome()), []);
  const clip = ok ? placeClipFor(place) : null;
  return (
    <div className={cx("kb-sky__band", compact && "kb-sky__band--compact")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="kb-sky__map" src="/town/map.webp" alt="" />
      {pet ? (
        <span className="kb-sky__disc kb-bob">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={pet} alt={artAlt} />
        </span>
      ) : (
        <span className={cx("kb-sky__tile kb-bob", live && "kb-sky__tile--live")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={place} alt={artAlt} />
          {clip && <video src={clip} muted loop autoPlay playsInline preload="metadata" aria-hidden="true" onPlaying={() => setLive(true)} />}
        </span>
      )}
    </div>
  );
}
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
  /** a panel that floats as a card over the foot of the place */
  aside?: ReactNode;
  compact?: boolean;
}) {
  return (
    <section className={cx("kb-sky", `kb-sky--${tone}`, compact && "kb-sky--compact", Boolean(aside) && "kb-sky--aside")}>
      <div className="wrap kb-sky__copy">
        <span className={`kb-sky__eyebrow kb-sky__eyebrow--${tone}`}>{eyebrow}</span>
        <h1 className="kb-sky__title">{withAccent(title)}</h1>
        {lede && <p className="kb-sky__lede">{lede}</p>}
        {children && <div className="kb-sky__actions">{children}</div>}
      </div>
      <SkyBand art={art} artAlt={artAlt} tone={tone} compact={compact} />
      {aside && <div className="wrap kb-sky__aside"><div className="kb-sky__card">{aside}</div></div>}
    </section>
  );
}
