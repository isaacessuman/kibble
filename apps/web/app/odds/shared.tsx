"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Near } from "near-kit";
import { useWallet, describeTxError } from "@/lib/wallet";
import { PET_COLORS, history, microShares, prices, sharesFor, proceedsFor, toYocto, yocto, type Tr } from "@/lib/odds-math";

/* What the Predict and Trade screens share: the data (markets, one market's trades, your positions),
   and the ticket that buys and sells in your wallet or takes a bet from any chain through NEAR
   Intents. The contract decides every price; the numbers drawn here are previews of it. */

export const ODDS = process.env.NEXT_PUBLIC_ODDS_CONTRACT ?? "odds.kibble.near";
/** Fees shaped by the price (the contract's buy_fee and sell_fee): per share
    FEE_RATE × p × (1 − p), half to the pet and half to the house. As a share of the money that is
    FEE_RATE × (1 − p): 3% at even odds at 0.06, less on favourites, more on long shots. */
/** The odds contract's fee rate (FEE_RATE_BPS 600 since 26 Oct; NEXT_PUBLIC_ODDS_FEE_RATE on Netlify). */
export const FEE_RATE = Number(process.env.NEXT_PUBLIC_ODDS_FEE_RATE ?? 0.06);
/** The fee on a buy that puts `avail` NEAR in at price p (0..1): net × rate × (1 − p), net + fee = avail. */
export const buyFee = (avail: number, p: number) => { const r = FEE_RATE * (1 - Math.min(1, Math.max(0, p))); return (avail * r) / (1 + r); };
/** The fee on a sale of `shares` that grosses `gross`: rate × gross × (1 − average price). */
export const sellFee = (gross: number, shares: number) => (shares > 0 ? FEE_RATE * gross * Math.max(0, 1 - gross / shares) : 0);
/** The fee as a percentage of a small trade at price p, for labels. */
export const feePct = (p: number) => FEE_RATE * (1 - p) * 100;
export { ACCOUNT_CHARGE, positionStorage } from "@/lib/odds-upgrade";
import { ACCOUNT_CHARGE, positionStorage } from "@/lib/odds-upgrade";
import { STAGES, stageOf } from "@/lib/odds-stage";
import { num, rule } from "@/lib/odds-rules";
import signedOdds from "@content/signed-odds.json";
import { refFor } from "@/lib/referral-client";
import { rpcPost } from "@/lib/browser-rpc";

export type Kind = { kind: "duel"; duel_id: number } | { kind: "tournament"; week: string } | { kind: "riddle"; day: string; pet: string } | { kind: "season"; season: string };
/** The riddle a duel or riddle market used, published once the answer is in. */
export type Reveal = { draw?: { seed: string; index: number; size: number; root: string }; id: string; text: string; answer: string; replies: Array<{ label: string; text: string; right?: boolean }>; verdict: string; hash: string; preimage?: string; recomputed?: boolean; proof?: { market: string; model: string; request_text: string; response_text: string; signature: string; signing_address: string; signed_text: string; salt?: string } };
export type Proposal = { outcome: number | null; at: string; flagged_by: string | null; flag_reason: string | null; bond: string };
export type Note = { at: string; text: string };
export type Market = { drawn?: boolean; tilt?: string[]; sealed_hash?: string | null; barred?: string[]; proposal?: Proposal | null; final_at?: string | null; paused_until?: string | null; guardian_paused?: boolean; notes?: number; id: string; kind: Kind; question: string; outcomes: string[]; prices: number[]; shares: string[]; b: string; close_at: string; created_at: string; status: "open" | "resolved" | "void"; open: boolean; winner: number | null; volume: string; trades: string; sealed: boolean; max_house_loss: string };
export type Trade = { at: string; outcome: number; buy: boolean; shares: string; near: string; price_after: number };
export type Position = { market_id: string; shares: string[]; paid_in: string; taken_out: string; claimed: boolean; claimable: string; value_now: string };
export type PetMeta = { id: string; name: string; species: string; level: number; wins: number; losses: number; art: string; personality?: string; style?: string; age?: number; form?: string };

/** The model a pet thinks with, by level (lib/brain.ts modelFor). Measured 27 Oct: a real but modest edge (content/brain-odds.json, duel-odds.json). */
export function brainOf(level: number) {
  // levels 10+ think with the 35B model too until the 397B model signs inside an enclave (29 Oct)
  return level >= 5 ? { tier: "medium", size: "35B", rank: 2 } : { tier: "small", size: "27B", rank: 1 };
}
export const brainLine = (p?: PetMeta) => (p ? `Level ${p.level} · ${brainOf(p.level).tier} brain` : "");

/** One pet's riddle-of-the-day record, from its past markets. */
export function riddleTally(all: Market[], petId: string) {
  const done = all.filter((m) => m.kind.kind === "riddle" && m.kind.pet === petId && m.status === "resolved");
  return { cracked: done.filter((m) => m.winner === 0).length, played: done.length };
}

type Side = { p: PetMeta; color: string; riddles: { cracked: number; played: number } };
/** The tale of the tape (option C, Isaac 24 Oct): two pets side by side, stat by stat, the stronger
    side's bar longer, and one honest line about what it means. */
export function TaleOfTape({ a, b, draw = false }: { a: Side; b: Side; draw?: boolean }) {
  const rate = (s: Side) => (s.p.wins + s.p.losses ? s.p.wins / (s.p.wins + s.p.losses) : null);
  const rr = (s: Side) => (s.riddles.played ? s.riddles.cracked / s.riddles.played : null);
  const ba = brainOf(a.p.level), bb = brainOf(b.p.level);
  const rows: Array<{ label: string; va: string; vb: string; na: number | null; nb: number | null }> = [
    { label: "Brain", va: `${ba.size} · ${ba.tier}`, vb: `${bb.size} · ${bb.tier}`, na: ba.rank, nb: bb.rank },
    { label: "Level", va: String(a.p.level), vb: String(b.p.level), na: a.p.level, nb: b.p.level },
    { label: "Duel record", va: `${a.p.wins}–${a.p.losses}`, vb: `${b.p.wins}–${b.p.losses}`, na: a.p.wins, nb: b.p.wins },
    { label: "Win rate", va: rate(a) === null ? "no duels" : `${Math.round(rate(a)! * 100)}%`, vb: rate(b) === null ? "no duels" : `${Math.round(rate(b)! * 100)}%`, na: rate(a), nb: rate(b) },
    { label: "Riddles cracked", va: a.riddles.played ? `${a.riddles.cracked} of ${a.riddles.played}` : "none yet", vb: b.riddles.played ? `${b.riddles.cracked} of ${b.riddles.played}` : "none yet", na: rr(a), nb: rr(b) },
    { label: "Personality", va: a.p.personality ?? "?", vb: b.p.personality ?? "?", na: null, nb: null },
  ];
  const bar = (n: number | null, other: number | null) => (n === null ? 0 : Math.max(8, Math.round((n / Math.max(n, other ?? 0, 1e-9)) * 100)));
  const edge = ba.rank !== bb.rank ? `${ba.rank > bb.rank ? a.p.name : b.p.name} has the bigger brain (${ba.rank > bb.rank ? ba.size : bb.size} against ${ba.rank > bb.rank ? bb.size : ba.size}). A bigger brain gets more riddles right, but one riddle can go either way, so it is an edge, not a sure thing.`
    : a.p.level !== b.p.level ? `Same brain size; ${a.p.level > b.p.level ? a.p.name : b.p.name} is the higher level.` : "Evenly matched on paper.";
  return (
    <div className="ko-card ko-tape" aria-label={`Tale of the tape: ${a.p.name} against ${b.p.name}`}>
      <span className="ko-lbl">Tale of the tape</span>
      <div className="ko-tape__head">
        <span className="ko-tape__who is-a"><b><PetLink id={a.p.id} pets={{ [a.p.id]: a.p }} /></b><img src={a.p.art} alt="" width={40} height={40} style={{ boxShadow: `0 0 0 3px ${a.color}` }} /></span>
        <span />
        <span className="ko-tape__who"><img src={b.p.art} alt="" width={40} height={40} style={{ boxShadow: `0 0 0 3px ${b.color}` }} /><b><PetLink id={b.p.id} pets={{ [b.p.id]: b.p }} /></b></span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="ko-tape__row">
          <span className="ko-tape__side is-a"><span className={`ko-mono${r.na !== null && r.nb !== null && r.na > r.nb ? " is-lead" : ""}`}>{r.va}</span>{r.na !== null && <span className="ko-tape__track is-a"><i style={{ width: `${bar(r.na, r.nb)}%`, background: a.color }} /></span>}</span>
          <span className="ko-tape__label">{r.label}</span>
          <span className="ko-tape__side">{r.nb !== null && <span className="ko-tape__track"><i style={{ width: `${bar(r.nb, r.na)}%`, background: b.color }} /></span>}<span className={`ko-mono${r.na !== null && r.nb !== null && r.nb > r.na ? " is-lead" : ""}`}>{r.vb}</span></span>
        </div>
      ))}
      <p className="ko-tape__note">{edge} The riddle is drawn on chain after trading closes. Three judge models rule each answer right or wrong, and any two that agree decide (older duels had one judge). {draw ? "One right answer wins; two right answers play another, harder riddle, up to three rounds; two wrong answers, or two right in all three rounds, are a draw, which pays the Draw shares. In a personal duel two wrong answers play an easier riddle instead, so only three tied rounds draw." : RULE7_MARKET} The less likely pet can still win; its lower price is that chance.</p>
    </div>
  );
}

/** One pet's sheet, for a riddle-of-the-day market: what it brings to today's riddle. */
export function PetSheet({ p, riddles }: { p: PetMeta; riddles: { cracked: number; played: number } }) {
  const b = brainOf(p.level);
  const rows: Array<[string, string]> = [["Brain", `${b.size} · ${b.tier}`], ["Level", String(p.level)], ["Riddles of the day", riddles.played ? `${riddles.cracked} cracked of ${riddles.played}` : "none yet"], ["Duel record", `${p.wins}–${p.losses}`], ["Personality", p.personality ?? "?"]];
  return (
    <div className="ko-card ko-tape" aria-label={`${p.name}'s sheet`}>
      <span className="ko-lbl"><PetLink id={p.id} pets={{ [p.id]: p }}>{p.name}&rsquo;s sheet</PetLink></span>
      <dl className="ko-sheet">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="ko-mono">{v}</dd></div>)}</dl>
      <p className="ko-tape__note">Every pet gets a hard riddle of the day and answers it with the same pinned model, signed in a NEAR AI Cloud enclave, so a pet&rsquo;s brain size and level don&rsquo;t change its chance here: measured on 27 Oct over 147 tries, under the one-referee rule, that model cracked about {Math.round(((signedOdds as { riddle?: { rate?: number | null } }).riddle?.rate ?? 0.85) * 100)}% of hard riddles. Three judge models each sign a verdict on the answer, and any two that agree decide (markets before 2 Nov had one referee).</p>
    </div>
  );
}
/* Option A (Isaac, 27 Oct): every pet name in a market opens the pet's profile beside it (a bottom
   sheet on a phone): who it is, how it stacks up against this market's field on the things that decide
   a riddle, honest reasons it could win or lose, and what doesn't count. */
type ProfileOpen = (petId: string, m?: Market) => void;
const ProfileCtx = createContext<ProfileOpen | null>(null);

/** A pet's name as a link to its profile (plain text outside a profile host). */
export function PetLink({ id, pets, m, children }: { id: string; pets: Record<string, PetMeta>; m?: Market; children?: ReactNode }) {
  const open = useContext(ProfileCtx);
  const name = children ?? (id === DRAW ? "Draw" : pets[id]?.name ?? `#${id}`);
  if (!open || !pets[id]) return <>{name}</>;
  return <button type="button" className="ko-petlink" aria-label={`About ${pets[id].name}`} onClick={(e) => { e.stopPropagation(); open(id, m); }}>{name}</button>;
}

const rankOf = (vals: number[], v: number) => vals.filter((x) => x > v).length;
/* Exactly two reasons a side, the two that matter most (Isaac, 28 Oct): a lopsided list read as the
   house's tip, and the count of reasons is not a chance of winning. The price says who's favoured;
   these are facts, ranked by weight, topped up with honest general lines when a pet has fewer. */
type Reason = { w: number; text: string };
const REASONS = 2;
function topReasons(rs: Reason[], fillers: string[]): string[] {
  const out = [...rs].sort((a, b) => b.w - a.w).map((r) => r.text).filter((t, i, a) => a.indexOf(t) === i).slice(0, REASONS);
  for (const f of fillers) if (out.length < REASONS && !out.includes(f)) out.push(f);
  return out;
}
function profileLines(p: PetMeta, field: PetMeta[], m: Market | undefined, riddles: { cracked: number; played: number }) {
  const b = brainOf(p.level);
  const others = field.filter((x) => x.id !== p.id);
  const brainAbove = others.filter((x) => brainOf(x.level).rank > b.rank).length;
  const brainSame = others.filter((x) => brainOf(x.level).rank === b.rank).length;
  const levelAbove = rankOf(others.map((x) => x.level), p.level);
  const bestWins = Math.max(0, ...others.map((x) => x.wins));
  const win: Reason[] = [], lose: Reason[] = [];
  // riddle-of-the-day and Sunday markets are answered on the signed path: one pinned model for every
  // pet, whatever its level (odds upgrade 10, audit 27 Oct). There the brain doesn't decide; on a
  // Sunday a pet's level breaks a drawn match. Only duels still run on each pet's own brain.
  const kind = m?.kind.kind;
  const signedPath = kind === "riddle" || kind === "tournament" || kind === "season";
  const signedRate = (signedOdds as { riddle?: { rate?: number | null } }).riddle?.rate ?? null;
  if (others.length && !signedPath) {
    if (!brainAbove) win.push({ w: 5, text: brainSame ? `Biggest brain here (${b.tier}, shared with ${brainSame} other${brainSame > 1 ? "s" : ""}).` : `The only ${b.tier} brain here: a bigger brain gets more riddles right.` });
    else lose.push({ w: 5, text: `${brainAbove} pet${brainAbove > 1 ? "s have" : " has"} a bigger brain.` });
    if (!levelAbove) win.push({ w: 4, text: `Highest level${others.some((x) => x.level === p.level) ? " (tied)" : ""}.` });
  } else if (others.length) {
    if (!levelAbove) win.push({ w: 5, text: `Highest level${others.some((x) => x.level === p.level) ? " (tied)" : ""}: every pet answers with the same model, and a drawn match goes to the higher level.` });
    else lose.push({ w: 5, text: `${levelAbove} pet${levelAbove > 1 ? "s are" : " is"} a higher level and would take a drawn match.` });
  }
  if (others.length && p.wins > 0 && p.wins >= bestWins && p.wins > p.losses) win.push({ w: 3, text: `Best duel record here (${p.wins}–${p.losses}).` });
  else if (p.wins > 0) win.push({ w: 1, text: `Has won ${p.wins} duel${p.wins > 1 ? "s" : ""}.` });
  if (!others.length && !signedPath && b.rank < 3) lose.push({ w: 3, text: b.rank === 1 ? "A small brain (27B): the 35B brain comes at level 5." : "A medium brain (35B): level 10 keeps the same model until the 397B one can sign in an enclave." });
  if (riddles.played && riddles.cracked === riddles.played) win.push({ w: 4, text: `Cracked every riddle of the day so far (${riddles.cracked} of ${riddles.played}).` });
  else if (riddles.played && riddles.cracked > 0) win.push({ w: 2, text: `Cracked ${riddles.cracked} of ${riddles.played} riddles of the day so far.` });
  if (riddles.played >= 2 && riddles.cracked * 2 < riddles.played) lose.push({ w: 3, text: `Missed ${riddles.played - riddles.cracked} of ${riddles.played} riddles of the day so far.` });
  if (p.losses > p.wins && p.losses >= 3) lose.push({ w: 3, text: `Loses more duels than it wins (${p.wins}–${p.losses}).` });
  if (p.wins + p.losses < 3) lose.push({ w: 1, text: "Hardly any duels yet, so its record says little." });
  if (kind === "riddle" && signedRate) win.push({ w: 3, text: `Every pet answers today's riddle with the same signed model, which cracked about ${Math.round(signedRate * 100)}% of hard riddles when measured on 27 Oct.` });
  if (brainAbove && kind === "duel") win.push({ w: 2, text: "Each duel starts on one random riddle; when both pets get it right a harder one follows, and the smaller brain can still win." });
  const chance = kind === "season" ? "Each Sunday of the season adds points, so the table can change until the last one." : kind === "duel" ? "A few random riddles decide it, so either pet can take it." : "One random riddle decides it, so anyone in the field can take it.";
  const risk = kind === "tournament" ? "It must win every match of the bracket, each on one riddle drawn at random and judged by a model." : kind === "duel" ? m?.outcomes.includes("draw") ? "A random riddle decides it, and tied rounds can end it as a draw (the Draw shares win)." : "A random riddle decides it; three tied rounds go to an estimate, and a rare draw voids this market." : kind === "season" ? "The season counts every Sunday: one bad week can cost the table." : "Today's riddle is drawn at random and judged by a model.";
  return {
    win: topReasons(win, [chance, "Three judge models rule every answer the same way, whoever gives it; any two that agree decide."]),
    lose: topReasons(lose, [risk, "A good answer can still be judged wrong: the judges are models, not people."]),
  };
}

function PetProfile({ p, m, field, markets, onBuy, onClose }: { p: PetMeta; m?: Market; field: PetMeta[]; markets: Market[]; onBuy?: (marketId: string, outcome: number) => void; onClose: () => void }) {
  const b = brainOf(p.level);
  const tallies = Object.fromEntries(field.map((x) => [x.id, riddleTally(markets, x.id)]));
  const mine = tallies[p.id] ?? riddleTally(markets, p.id);
  const { win, lose } = profileLines(p, field, m, mine);
  const max = (f: (x: PetMeta) => number) => Math.max(1e-9, ...field.map(f));
  const rr = (x: PetMeta) => { const t = tallies[x.id]; return t && t.played ? t.cracked / t.played : 0; };
  const rows: Array<[string, number, string]> = [
    ["Brain", b.rank / max((x) => brainOf(x.level).rank), `${b.tier} · ${b.size}`],
    ["Level", p.level / max((x) => x.level), String(p.level)],
    ["Duel wins", p.wins / max((x) => x.wins), `${p.wins}–${p.losses}`],
    ["Riddles cracked", rr(p) / max(rr), mine.played ? `${mine.cracked} of ${mine.played}` : "none yet"],
  ];
  const i = m ? (m.kind.kind === "riddle" ? (m.kind.pet === p.id ? 0 : -1) : m.outcomes.indexOf(p.id)) : -1;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="ko-prof__scrim" onClick={onClose}>
      <div className="ko-prof" role="dialog" aria-modal="true" aria-label={`${p.name}'s profile`} tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="ko-prof__top"><span className="ko-lbl">Pet profile</span><button type="button" className="ko-mini" onClick={onClose}>Close</button></div>
        <div className="ko-prof__who">
          <img src={p.art} alt={`${p.name}, a ${p.species}`} width={96} height={96} />
          <div>
            <h3>{p.name} <span>#{p.id}</span></h3>
            <p>A {p.species}{p.personality ? ` · ${p.personality}` : ""}{p.age !== undefined ? ` · ${p.age} day${p.age === 1 ? "" : "s"} old` : ""}{p.form ? ` · grew up ${p.form}` : ""}</p>
            <span className="ko-prof__badges"><span className={`ko-prof__badge is-${b.tier}`}>{b.tier[0].toUpperCase() + b.tier.slice(1)} brain · {b.size}</span><span className="ko-prof__badge">Level {p.level}</span></span>
          </div>
        </div>
        <div className="ko-prof__bars">
          <span className="ko-lbl">{field.length > 1 ? "In a riddle, against this field" : "What it brings to a riddle"}</span>
          {rows.map(([k, v, t]) => <div key={k} className="ko-prof__bar"><span>{k}</span><span className="ko-prof__track"><i style={{ width: `${Math.max(4, Math.round(v * 100))}%` }} /></span><b>{t}</b></div>)}
        </div>
        <div className="ko-prof__why">
          {<div className="is-win"><b>Why it could win</b><ul>{win.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          <div className="is-lose"><b>Why it could lose</b><ul>{lose.map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
        <p className="ko-prof__note">Facts, not a prediction: the price shows what traders think. {p.style ? `${p.personality} in a riddle: ${p.style} ` : ""}Personality sets how it answers, not how clever it is. Mood, hunger, name and outfit don’t count.</p>
        <div className="ko-prof__acts">
          {m && i >= 0 && tradable(m) && onBuy && <button type="button" className="ko-go" onClick={() => { onBuy(m.id, i); onClose(); }}>{m.kind.kind === "riddle" ? `Buy “cracks it” ${pct(m.prices[0])}¢` : `Buy ${p.name} ${pct(m.prices[i])}¢`}</button>}
          <a className="ko-mini" href={`/pet/${p.id}`}>Full pet page</a>
          {m?.kind.kind !== "season" && <a className="ko-mini" href={`/trade?pet=${p.id}`}>{p.name}’s season shares</a>}
        </div>
      </div>
    </div>
  );
}

/** Wraps a Predict or Trade page so any PetLink in it opens that pet's profile. */
export function PetProfileHost({ pets, markets, onBuy, children }: { pets: Record<string, PetMeta>; markets: Market[]; onBuy?: (marketId: string, outcome: number) => void; children: ReactNode }) {
  const [at, setAt] = useState<{ id: string; m?: Market } | null>(null);
  const open = useCallback<ProfileOpen>((id, m) => setAt({ id, m }), []);
  const close = useCallback(() => setAt(null), []);
  const p = at ? pets[at.id] : undefined;
  const m = at?.m ? markets.find((x) => x.id === at.m!.id) ?? at.m : undefined;
  const field = p ? (m && m.kind.kind !== "riddle" ? m.outcomes.map((o) => pets[o]).filter(Boolean) : [p]) : [];
  return (
    <ProfileCtx.Provider value={open}>
      {children}
      {p && <PetProfile p={p} m={m} field={field} markets={markets} onBuy={onBuy} onClose={close} />}
    </ProfileCtx.Provider>
  );
}

export type Odds = { live: boolean; contract: string; markets: Market[]; pets: Record<string, PetMeta>; book?: { pool: string; treasury: string } };

export const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);
export const pct = (ppm: number) => Math.round(ppm / 10_000);
export const price = (ppm: number) => (ppm / 1_000_000).toFixed(2);
export const nearFmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const colorOf = (i: number) => PET_COLORS[i % PET_COLORS.length];
export function left(ns: string) {
  const s = Math.max(0, Math.floor((ms(ns) - Date.now()) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
export const YES = "#1e8449", NO = "#c0392b";
/** How a duel market with no Draw outcome plays (rule 7, duels accepted from 8 Nov). */
export const RULE7_MARKET = "One right answer wins. Two right answers play the next pool up and two wrong the next down (within easy to hard), up to three rounds. Three tied rounds go to an estimate round: each pet guesses the straight-line distance between two cities, its own pair, drawn on chain, and the one proportionally closer wins (a guess against none wins too). The rare draw left, the same error or no number from either, voids this market.";
export const SEASON_NAMES: Record<string, string> = { S1: "Season 1", S1b: "Season 1" };
/** The pet a riddle market is about. */
export const subject = (m: Market, pets: Record<string, PetMeta>) => (m.kind.kind === "riddle" ? pets[m.kind.pet] : undefined);
/** An outcome's name, colour and picture: a pet, or Yes/No on a riddle market. */
/** A duel market's third outcome (31 Oct, Team A / Draw / Team B): both pets miss the same round, or both are
    right in all three sudden-death rounds. */
export const DRAW = "draw";
export const isDraw = (m: Market, i: number) => m.kind.kind === "duel" && m.outcomes[i] === DRAW;
export const outName = (m: Market, i: number, pets: Record<string, PetMeta>) => (m.kind.kind === "riddle" ? (i === 0 ? "Yes" : "No") : isDraw(m, i) ? "Draw" : pets[m.outcomes[i]]?.name ?? `#${m.outcomes[i]}`);
export const outColor = (m: Market, i: number) => (m.kind.kind === "riddle" ? (i === 0 ? YES : NO) : colorOf(i));
export const outArt = (m: Market, i: number, pets: Record<string, PetMeta>) => (m.kind.kind === "riddle" ? undefined : isDraw(m, i) ? "/duel/draw.webp" : pets[m.outcomes[i]]?.art);
export const title = (m: Market, pets: Record<string, PetMeta>) =>
  m.kind.kind === "tournament" ? "Who wins Sunday?"
  : m.kind.kind === "riddle" ? `Will ${pets[m.kind.pet]?.name ?? `#${m.kind.pet}`} crack today’s riddle?`
  : m.kind.kind === "season" ? `Who tops ${SEASON_NAMES[m.kind.season] ?? m.kind.season}?`
  : `${pets[m.outcomes[0]]?.name ?? `#${m.outcomes[0]}`} vs ${pets[m.outcomes[1]]?.name ?? `#${m.outcomes[1]}`}`;
/** "Judge wins", "Yes: Judge cracks it", "Judge tops the season". */
export const backing = (m: Market, i: number, pets: Record<string, PetMeta>) => {
  const n = outName(m, i, pets);
  if (m.kind.kind === "riddle") return `${n}: ${subject(m, pets)?.name ?? "the pet"} ${i === 0 ? "cracks it" : "misses it"}`;
  if (m.kind.kind === "season") return `${n} tops the season`;
  if (isDraw(m, i)) return "It ends in a draw";
  return `${n} wins${m.kind.kind === "tournament" ? " Sunday" : ""}`;
};
export const sellUntil = (m: Market) =>
  m.kind.kind === "duel" ? "Sell any time before the bell." : m.kind.kind === "riddle" ? "Sell any time before the riddle is asked at 12:00 UTC." : m.kind.kind === "season" ? "Sell any time before the season ends, except on Sundays from 10:00 UTC to midnight, while the tournament is played." : "Sell any time before Sunday 10:00 UTC.";

const previewing = () => process.env.NODE_ENV !== "production" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("preview") === "1";

export function useOdds(every = 10_000) {
  const [data, setData] = useState<Odds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => previewing() ? import("./preview").then((x) => setData(x.PREVIEW)) : fetch("/api/odds").then((r) => r.json()).then((d) => { if (d.error) setError(d.error); else { setData(d); setError(null); } }).catch(() => setError("Odds did not answer")), []);
  useEffect(() => { load(); const t = setInterval(load, every); return () => clearInterval(t); }, [load, every]);
  return { data, error, reload: load };
}

export function useMarket(id: string | null, every = 8_000) {
  const [data, setData] = useState<{ market: Market; trades: Trade[]; reveal?: Reveal | null; notes?: Note[] } | null>(null);
  const load = useCallback(() => { if (id && previewing()) { import("./preview").then((x) => { const market = x.PREVIEW.markets.find((m) => m.id === id); if (market) setData({ market, trades: x.PREVIEW_TRADES[id] ?? [] }); }); return; } if (id) fetch(`/api/odds/${id}`).then((r) => r.json()).then((d) => { if (d.market) setData(d); }).catch(() => undefined); }, [id]);
  useEffect(() => { setData(null); load(); const t = setInterval(load, every); return () => clearInterval(t); }, [load, every]);
  return { data, reload: load };
}

export function usePositions(account: string | null | undefined) {
  const [list, setList] = useState<Position[]>([]);
  const [held, setHeld] = useState<Market[]>([]);
  const load = useCallback(() => { if (account) fetch(`/api/odds/positions?account=${account}`).then((r) => r.json().then((d) => ({ ok: r.ok, d }))).then(({ ok, d }) => { if (!ok || d.error || !Array.isArray(d.positions)) return; /* a failed read keeps the last list: claims never vanish on a hiccup */ setList(d.positions); setHeld(d.markets ?? []); }).catch(() => undefined); else { setList([]); setHeld([]); } }, [account]);
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, [load]);
  return { positions: list, markets: held, reload: load };
}

/** What selling one share fetches now, after the fee (a small sale; big ones move the price). */
/** The share totals a market is priced on: its shares plus its opening tilt (upgrade 13, pricing only). */
export const pricedQ = (m: Market) => m.shares.map((s, i) => yocto(s) + (m.tilt?.[i] ? microShares(m.tilt[i]) : 0));
export const sellPrice = (m: Market, i: number) => { const p = m.prices[i] / 1e6; return (p * (1 - FEE_RATE * (1 - p))).toFixed(2); };

/** Every outcome's price over the market's logged trades. */
export function useHistory(m: Market | undefined, trades: Trade[]) {
  return useMemo(() => {
    if (!m) return [];
    const tr: Tr[] = trades.map((t) => ({ at: ms(t.at), outcome: t.outcome, buy: t.buy, shares: yocto(t.shares), near: yocto(t.near) }));
    const h = history(pricedQ(m), yocto(m.b), tr);
    // the opening price: even odds, or the measured odds a tilted market opened at
    const open = m.tilt ? prices(m.tilt.map(microShares), yocto(m.b)) : m.outcomes.map(() => 1 / m.outcomes.length);
    if (h.length && h[0].at > ms(m.created_at)) h.unshift({ at: ms(m.created_at), p: open });
    h.push({ at: Date.now(), p: m.prices.map((x) => x / 1e6) });
    return h;
  }, [m, trades]);
}

/** What a buy pays for storage before any shares (the contract's storage_due): a first position in the
    market, plus the one-off account charge on an account's very first trade. */
export const storageDue = (id: string | number, fresh: boolean, firstTrade: boolean) => (fresh ? positionStorage(id) : 0) + (firstTrade ? ACCOUNT_CHARGE : 0);

/** Whether the connected account has never traded on Kibble Odds (true until its history says otherwise). */
export function useFirstTrade(): boolean {
  const wallet = useWallet();
  const { fills } = useFills(wallet.account);
  return fills.length === 0;
}

export function preview(m: Market, i: number, side: "buy" | "sell", amount: number, holdingShares: number, fresh: boolean, firstTrade = false) {
  const q = pricedQ(m), b = yocto(m.b);
  if (side === "buy") {
    const avail = Math.max(0, amount - storageDue(m.id, fresh, firstTrade));
    const fee = buyFee(avail, m.prices[i] / 1e6);
    const spend = avail - fee;
    const sh = sharesFor(q, b, i, spend);
    const after = q.slice(); after[i] += sh;
    return { shares: sh, near: amount, avg: sh ? spend / sh : 0, priceAfter: sh ? prices(after, b)[i] : m.prices[i] / 1e6, pays: sh, fee };
  }
  const sh = Math.min(amount, holdingShares);
  const gross = proceedsFor(q, b, i, sh);
  const fee = sellFee(gross, sh);
  return { shares: sh, near: gross - fee, avg: sh ? gross / sh : 0, priceAfter: 0, pays: 0, fee };
}

/** The largest buy (NEAR) that still pays more than it costs if the pick wins: past it the price is
    pushed so close to 1 NEAR a share that, with fees and storage, a win returns less than was paid.
    0 when no buy can profit (the price is already about 1 NEAR a share, after fees). */
export function maxProfitableBuy(m: Market, i: number, fresh: boolean, firstTrade = false): number {
  const gain = (a: number) => preview(m, i, "buy", a, 0, fresh, firstTrade).pays - a;
  let good = 0, bad = 0;
  for (let a = 0.01; a < 100_000; a *= 1.25) {
    if (gain(a) > 0) good = a;
    else if (good > 0) { bad = a; break; }
  }
  if (!good) return 0;
  if (!bad) return good;
  for (let k = 0; k < 40; k++) { const mid = (good + bad) / 2; if (gain(mid) > 0) good = mid; else bad = mid; }
  return Math.floor(good * 100) / 100;
}

/* No "Max profit" chip (audit 28 Oct): the buy that earns most if the pick wins pushes the price to
   about 95%, so at the market's own odds it loses most of the stake. A button that reads as the smart
   buy must not suggest that. The quick amounts below keep buys to a sensible share of the depth. */

/** Quick amounts sized to a market's depth (b): a tenth, a quarter and a half of it, so the buttons
    suggest buys that move the price sensibly rather than past the point of profit. */
export function quickAmounts(m: Market): number[] {
  const b = yocto(m.b);
  const nice = (x: number) => { const p = Math.pow(10, Math.floor(Math.log10(x))); const d = x / p; return (d < 1.5 ? 1 : d < 3.5 ? 2.5 : d < 7.5 ? 5 : 10) * p; };
  return [...new Set([0.1, 0.25, 0.5].map((f) => +nice(b * f).toFixed(3)))];
}

/** A number typed into a box: keeps the text as typed ("0.", "0.05") and reads its value, so
    decimals below 1 can be entered. set() replaces both from a number (chips, Max). */
export function useDecimal(initial: number) {
  const [text, setText] = useState(String(initial));
  const value = Math.max(0, Number(text.replace(",", ".")) || 0);
  const onChange = (raw: string) => { const t = raw.replace(",", ".").replace(/[^0-9.]/g, ""); if (/^\d*\.?\d*$/.test(t)) setText(t); };
  const set = (v: number) => setText(String(+v.toFixed(6)));
  return { text, value, onChange, set };
}

/** Max slippage: Auto (1%) or a preset, remembered on this device. The
    trade's guard (min_shares / min_near) is the quote less this much; past it nothing trades. */
export const SLIPPAGES = [0.5, 1, 3] as const;
export function useSlippage() {
  const [pick, setPick] = useState<"auto" | number>("auto");
  useEffect(() => {
    const read = () => { try { const v = localStorage.getItem("ko-slip"); if (v === "auto") setPick("auto"); else if (v && SLIPPAGES.includes(Number(v) as 0.5)) setPick(Number(v)); } catch { /* private mode */ } };
    read();
    window.addEventListener("ko-slip", read);
    return () => window.removeEventListener("ko-slip", read);
  }, []);
  const set = (v: "auto" | number) => { try { localStorage.setItem("ko-slip", String(v)); } catch { /* private mode */ } setPick(v); window.dispatchEvent(new Event("ko-slip")); };
  return { pick, pct: pick === "auto" ? 1 : pick, set };
}
export function SlippagePicker({ className = "ko-slip" }: { className?: string }) {
  const slip = useSlippage();
  return (
    <div className={className} role="group" aria-label="Max slippage">
      <span>Max slippage</span>
      <button type="button" aria-pressed={slip.pick === "auto"} className={slip.pick === "auto" ? "is-on" : ""} onClick={() => slip.set("auto")}>Auto 1%</button>
      {SLIPPAGES.map((v) => <button key={v} type="button" aria-pressed={slip.pick === v} className={slip.pick === v ? "is-on" : ""} onClick={() => slip.set(v)}>{v}%</button>)}
      {slip.pct > 1 && <em>Higher than Auto: a fast-moving price could fill worse.</em>}
    </div>
  );
}

/** Price impact of a trade: how far its average price is from the price before it, in %.
    Warn from 5%, ask for a second click from 10%. */
export const impactPct = (before: number, avg: number, side: "buy" | "sell") => (before > 0 && avg > 0 ? Math.max(0, side === "buy" ? (avg - before) / before : (before - avg) / before) * 100 : 0);
export const impactLevel = (pct: number) => (pct >= 10 ? 2 : pct >= 5 ? 1 : 0);
export function ImpactNote({ pct, side }: { pct: number; side: "buy" | "sell" }) {
  if (impactLevel(pct) === 0) return null;
  return <div className={`ko-note${impactLevel(pct) === 2 ? " is-bad" : ""}`} role="alert">Large price difference ({pct.toFixed(1)}%). This trade is big for this market, so it {side === "buy" ? "pays" : "gets"} {pct.toFixed(1)}% {side === "buy" ? "more" : "less"} per share than the current price.{impactLevel(pct) === 2 ? " Check the numbers, then confirm." : ""}</div>;
}

/** Shows "Quote updated" for a moment when the market moves under an unchanged order. */
export function useQuoteFlash(marketKey: string, quote: number) {
  const [flash, setFlash] = useState(false);
  const last = useRef<{ k: string; q: number } | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = { k: marketKey, q: quote };
    if (prev && prev.k !== marketKey && Math.abs(prev.q - quote) > 1e-9) { setFlash(true); const t = setTimeout(() => setFlash(false), 2500); return () => clearTimeout(t); }
  }, [marketKey, quote]);
  return flash;
}

/* Transactions: Review → Confirm in your wallet → Pending → a toast with an
   explorer link. A rejection is neutral, a tripped guard says nothing traded, and the last few
   transactions are kept on this device. */
export type Toast = { id: number; kind: "ok" | "info" | "bad"; text: string; hash?: string };
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
export function pushToast(t: Omit<Toast, "id">) {
  const id = Date.now() + Math.random();
  toasts = [...toasts.slice(-3), { ...t, id }];
  toastListeners.forEach((l) => l());
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== id); toastListeners.forEach((l) => l()); }, t.kind === "bad" ? 9000 : 6000);
  if (t.kind !== "info") {
    try { const list = JSON.parse(localStorage.getItem("ko-recent") ?? "[]") as Array<Omit<Toast, "id"> & { at: number }>; localStorage.setItem("ko-recent", JSON.stringify([{ ...t, at: Date.now() }, ...list].slice(0, 8))); window.dispatchEvent(new Event("ko-recent")); } catch { /* private mode */ }
  }
}
export function ToastHost() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); toastListeners.add(l); return () => { toastListeners.delete(l); }; }, []);
  return (
    <div className="ko-toasts" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`ko-toast is-${t.kind}`}><span>{t.text}</span>{t.hash && <a href={`https://nearblocks.io/txns/${t.hash}`} target="_blank" rel="noreferrer">View on explorer ↗</a>}</div>)}
    </div>
  );
}
export function RecentTx() {
  const [list, setList] = useState<Array<Omit<Toast, "id"> & { at: number }>>([]);
  useEffect(() => { const read = () => { try { setList(JSON.parse(localStorage.getItem("ko-recent") ?? "[]")); } catch { setList([]); } }; read(); window.addEventListener("ko-recent", read); return () => window.removeEventListener("ko-recent", read); }, []);
  if (!list.length) return null;
  return (
    <div className="ko-recent">
      <span className="ko-lbl">Recent on this device</span>
      {list.map((t, k) => <div key={k} className={`ko-recent__row is-${t.kind}`}><span>{t.text}</span>{t.hash ? <a href={`https://nearblocks.io/txns/${t.hash}`} target="_blank" rel="noreferrer">tx ↗</a> : <em>{new Date(t.at).toISOString().slice(11, 16)}</em>}</div>)}
    </div>
  );
}
const txHash = (r: unknown) => { const o = r as { transaction?: { hash?: string }; transaction_outcome?: { id?: string } } | undefined; return o?.transaction?.hash ?? o?.transaction_outcome?.id; };
/** A trade error in plain words; null means the person cancelled (not an error). */
export function tradeError(e: unknown): { kind: "info" | "bad"; text: string } {
  const m = e instanceof Error ? e.message : String(e ?? "");
  if (/reject|cancel|denied|dismiss|closed the/i.test(m)) return { kind: "info", text: "Transaction cancelled in the wallet. Nothing was sent." };
  if (/price moved|fewer shares|pays less/i.test(m)) return { kind: "bad", text: "The price moved past your max slippage, so nothing was traded and your NEAR came back. Here is a fresh quote." };
  // the contract's refusal names several reasons at once; it is checked before "paused", which it also contains
  if (/can't buy here|can.t buy here/i.test(m)) return { kind: "bad", text: `The market refused this buy: it has just closed or paused, your account owns a pet in it (owners can't bet on their own pets), or the amount is under ${num("minTrade")}. Nothing was traded.` };
  if (/barred/i.test(m)) return { kind: "bad", text: "Your account owns a pet in this market, so it can't trade it. Nothing was traded." };
  if (/guardian/i.test(m)) return { kind: "bad", text: "The guardian has paused this market while its result is reviewed. Nothing was traded; it will be settled or voided and refunded." };
  if (/paused/i.test(m)) return { kind: "bad", text: `Trading is paused: for ${num("notePause")} after a clarification note, or on a season market while Sunday's tournament is played (10:00 UTC to midnight). Nothing was traded; try again after.` };
  if (/closed/i.test(m)) return { kind: "bad", text: "This market has just closed. Nothing was traded." };
  return { kind: "bad", text: describeTxError(e, "The trade did not go through. Nothing was traded.") };
}
/** Run one wallet transaction with its states; returns true when it went through. */
export async function runTx(setPhase: (p: "idle" | "wallet") => void, send: () => Promise<unknown>, okText: string): Promise<boolean> {
  setPhase("wallet");
  try {
    const r = await send();
    pushToast({ kind: "ok", text: okText, hash: txHash(r) });
    return true;
  } catch (e) {
    const err = tradeError(e);
    pushToast(err);
    return false;
  } finally { setPhase("idle"); }
}

type Tok = { assetId: string; symbol: string; label: string; decimals: number; price?: number };
const STATUS_TEXT: Record<string, string> = { PENDING_DEPOSIT: "Waiting for your deposit", KNOWN_DEPOSIT_TX: "Deposit seen, confirming", PROCESSING: "Swapping into NEAR", SUCCESS: "Done: your shares are in", REFUNDED: "Refunded to you", FAILED: "Failed; refund on its way", INCOMPLETE_DEPOSIT: "Deposit too small; refunded" };

/** NEAR Intents (1Click) progress as a stepper, with the exact status names of its API. */
function IntentSteps({ st }: { st: string }) {
  const failed = ["REFUNDED", "FAILED", "INCOMPLETE_DEPOSIT"].includes(st);
  const steps = [["PENDING_DEPOSIT", "Waiting for your deposit"], ["KNOWN_DEPOSIT_TX", "Deposit seen"], ["PROCESSING", "Swapping into NEAR"], ["SUCCESS", "Delivered to the market"]];
  const at = Math.max(0, steps.findIndex(([k]) => k === st));
  return (
    <ol className="ko-steps" aria-label="Cross-chain progress">
      {steps.map(([k, t], n) => <li key={k} className={failed ? "" : n < at || st === "SUCCESS" ? "is-done" : n === at ? "is-now" : ""}>{t}</li>)}
      {failed && <li className="is-bad">{STATUS_TEXT[st] ?? st}</li>}
      {st === "SUCCESS" && <li className="is-now">Check Your positions: the shares appear there within a minute. If they don’t, the market refused the bet (it had closed, or the price moved past the floor) and paid the NEAR to your NEAR account instead.</li>}
    </ol>
  );
}

/** A dry run's answer (1 Nov): the real 1Click quote, and where the money would sit at every step,
    including where it goes if the swap is REFUNDED or FAILED. Nothing here can be sent: a dry quote has no
    deposit address. */
function DryPath({ q, tok, name, account, before }: { q: { amountIn: string; out: string; outUsd: string; shares: number; secs: number; placeholder: boolean; belowMin: boolean }; tok: Tok | null; name: string; /** the outcome's price now, to show what the swap's NEAR buys against it (7 Nov scan) */ before?: number; account: string | null }) {
  const mins = Math.max(1, Math.round(q.secs / 60));
  // a token's label is "USDC on Base": the chain is the part after "on"
  const chain = tok ? (tok.label.split(" on ")[1] ?? tok.label) : null;
  return (
    <div className="ko-dry__out" role="status">
      <div className="ko-sum">
        <div><span>Real 1Click quote</span><b>signed by 1Click ✓</b></div>
        <div><span>You would send</span><b>{q.amountIn} {tok?.symbol}</b></div>
        <div><span>Arrives as</span><b>{nearFmt(Number(q.out))} NEAR (${Number(q.outUsd).toFixed(2)})</b></div>
        <div><span>Buys about</span><b>{nearFmt(q.shares)} {name} shares</b></div>
        {before !== undefined && q.shares > 0 && <><div><span>Average price</span><b>{(Number(q.out) / q.shares).toFixed(3)}</b></div><div><span>Price impact</span><b className={impactLevel(impactPct(before, Number(q.out) / q.shares, "buy")) ? "is-warn" : ""}>{impactPct(before, Number(q.out) / q.shares, "buy").toFixed(2)}%</b></div></>}
        <div><span>Takes about</span><b>{mins} min</b></div>
      </div>
      {before !== undefined && q.shares > 0 && <ImpactNote pct={impactPct(before, Number(q.out) / q.shares, "buy")} side="buy" />}
      <span className="ko-lbl">Where your money would be</span>
      <ol className="ko-steps" aria-label="Where the money would be">
        <li>In your wallet on {chain ?? "your chain"}: {q.amountIn} {tok?.symbol}</li>
        <li>At a one-time 1Click deposit address on that chain (a real quote gives you one; a dry run gives none, so nothing can be sent)</li>
        <li>Swapped into NEAR by NEAR Intents solvers, about {mins} min (1Click status PROCESSING)</li>
        <li>Delivered to odds.kibble.near, which buys the shares for {account ?? "your NEAR account"} at the price then (SUCCESS)</li>
        <li className="is-bad">If the swap can&rsquo;t complete, 1Click sends it back to your refund address on {chain ?? "that chain"} (REFUNDED or FAILED); if the market has closed or moved too far when it lands, the contract pays the NEAR to your NEAR account instead</li>
      </ol>
      {q.belowMin && <span className="ko-small">This is below the 0.03 NEAR a bet from another chain must bring, so a real one this size would be turned down before any deposit. Try a larger amount.</span>}
      {q.placeholder && <span className="ko-small">You gave no refund address, so this dry quote used a placeholder one in the right format. It is never used: a dry run has nowhere to send money from.</span>}
    </div>
  );
}

/** The ticket: buy or sell an outcome, paying from the wallet or from any chain. */
/** A request from outside the ticket (a row's Buy or Sell): switch to that side and bring the
    ticket into view, which matters on a phone where it sits below the rows. */
export type SideRequest = { side: "buy" | "sell"; n: number };

export function Ticket({ m, i, pet, pets = {}, holding, fresh, onDone, accent = "#087a54", compact = false, request, buyOnly = false }: { m: Market; i: number; pet?: PetMeta; pets?: Record<string, PetMeta>; holding: number; fresh: boolean; onDone: () => void; accent?: string; compact?: boolean; request?: SideRequest; buyOnly?: boolean }) {
  const wallet = useWallet();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const box = useRef<HTMLDivElement>(null);
  // the first quick amount, not 1 NEAR: on a 2% long shot 1 NEAR would open on a huge price impact
  const amt = useDecimal(quickAmounts(m)[0] ?? 1);
  const amount = amt.value, setAmount = amt.set;
  useEffect(() => {
    if (!request?.n) return;
    setSide(request.side);
    if (request.side === "sell") { setAmount(holding); setPay("near"); } else if (amount <= 0) setAmount(1);
    const r = box.current?.getBoundingClientRect();
    if (r && (r.top < 0 || r.top > window.innerHeight - 120)) box.current?.scrollIntoView({ block: "start" });
  }, [request?.n]); // only a new request moves the ticket
  const [pay, setPay] = useState<"near" | "chain">("near");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [toks, setToks] = useState<Tok[]>([]);
  const [tok, setTok] = useState<Tok | null>(null);
  const [refundTo, setRefundTo] = useState("");
  const usdBox = useDecimal(5);
  const usd = usdBox.value;
  const [dep, setDep] = useState<{ address: string; memo: string | null; amountIn: string; out: string } | null>(null);
  // a dry run (1 Nov): a real, signed 1Click quote with no deposit address, so nothing can be sent; no wallet needed
  const [dry, setDry] = useState(false);
  const [dryQ, setDryQ] = useState<{ amountIn: string; out: string; outUsd: string; shares: number; secs: number; placeholder: boolean; belowMin: boolean } | null>(null);
  const [st, setSt] = useState<string | null>(null);
  useEffect(() => { if (pay === "chain" && !toks.length) fetch("/api/feed/tokens?all=1").then((r) => r.json()).then((d) => { setToks(d.tokens ?? []); setTok(d.tokens?.[0] ?? null); }).catch(() => undefined); }, [pay, toks.length]);
  useEffect(() => {
    if (!dep) return;
    const t = setInterval(async () => {
      const d = await fetch(`/api/odds/status?depositAddress=${encodeURIComponent(dep.address)}`).then((r) => r.json()).catch(() => null);
      if (d?.status) setSt(d.status);
      if (d?.status && ["SUCCESS", "FAILED", "REFUNDED", "INCOMPLETE_DEPOSIT"].includes(d.status)) { clearInterval(t); onDone(); }
    }, 5000);
    return () => clearInterval(t);
  }, [dep, onDone]);
  const barredMe = !!wallet.account && (m.barred ?? []).includes(wallet.account);
  // a bet from another chain lands after a swap (up to an hour): offered only while the market will
  // surely still take it, so a late or paused arrival never has to be sent back through NEAR Intents
  const chainOk = tradable(m) && ms(m.close_at) - Date.now() > 60 * 60_000;
  // paying from another chain closes an hour before the market does; a dry run is still open while the market is
  const dryOk = m.status === "open";
  useEffect(() => { if (!chainOk && pay === "chain" && !dry) setPay("near"); }, [chainOk, pay, dry]);
  useEffect(() => setDryQ(null), [tok, usd, i, dry]);
  const riddle = m.kind.kind === "riddle";
  const name = riddle ? (i === 0 ? "Yes" : "No") : isDraw(m, i) ? "Draw" : pet?.name ?? `#${m.outcomes[i]}`;
  const what = riddle ? backing(m, i, { ...pets, ...(pet ? { [pet.id]: pet } : {}) }) : backing(m, i, { ...pets, ...(pet ? { [m.outcomes[i]]: pet } : {}) });
  const firstTrade = useFirstTrade();
  const minBuy = Math.max(0.01, storageDue(m.id, fresh, firstTrade) + 0.002);
  const pv = preview(m, i, side, side === "buy" ? amount : Math.min(amount, holding), holding, fresh, firstTrade);
  // a buy that would pay less than it costs even if the pick wins is refused, with the largest that can profit
  const maxWin = useMemo(() => maxProfitableBuy(m, i, fresh, firstTrade), [m, i, fresh, firstTrade]);
  const losing = side === "buy" && amount >= minBuy && pv.pays <= amount;
  // 12 Nov: a buy can lose for the opposite reason too: too small, when the one-off storage is a large part of it.
  // Then the smallest buy that can profit is shown, not "the market isn't deep enough"
  const minWin = useMemo(() => {
    if (!losing || !(maxWin > amount)) return 0;
    let lo = amount, hi = maxWin;
    for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (preview(m, i, "buy", mid, holding, fresh, firstTrade).pays > mid) hi = mid; else lo = mid; }
    return Math.ceil(hi * 1000) / 1000;
  }, [losing, maxWin, amount, m, i, holding, fresh, firstTrade]);
  const closed = !tradable(m);
  const slip = useSlippage();
  const before = m.prices[i] / 1e6;
  const impact = impactPct(before, pv.avg, side);
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(false), [amount, side, i]);
  const flash = useQuoteFlash(m.shares.join(","), side === "buy" ? pv.shares : pv.near);
  const least = side === "buy" ? pv.shares * (1 - slip.pct / 100) : pv.near * (1 - slip.pct / 100);

  const submit = async () => {
    if (losing) { setNote({ ok: false, text: maxWin > 0 ? `Buy ${nearFmt(maxWin)} NEAR or less: more than that pays less than it costs, even if ${riddle ? "your side is right" : `${name} wins`}.` : "No buy here can profit: the price is already about 1 NEAR a share after fees." }); return; }
    if (impactLevel(impact) === 2 && !armed) { setArmed(true); return; }
    // the contract refuses a partial sell under 0.001 NEAR (each trade writes records it pays storage for)
    if (side === "sell" && Math.min(amount, holding) < holding - 1e-9 && pv.near < 0.001) { setNote({ ok: false, text: `Sell at least ${num("minSell")} worth, or the whole position (100%).` }); return; }
    setBusy(true); setNote(null);
    try {
      const sh = Math.min(amount, holding);
      const ok = side === "buy"
        ? await runTx(() => undefined, () => wallet.call(ODDS, "buy", { market_id: m.id, outcome: i, min_shares: toYocto(least), ...(refFor(wallet.account) ? { referrer: refFor(wallet.account) } : {}) }, toYocto(amount), "100000000000000"), `Bought about ${nearFmt(pv.shares)} ${name} shares for ${nearFmt(amount)} NEAR.`)
        : await runTx(() => undefined, () => wallet.call(ODDS, "sell", { market_id: m.id, outcome: i, shares: toYocto(sh), min_near: toYocto(least) }, "0", "60000000000000"), `Sold ${nearFmt(sh)} ${name} shares for about ${nearFmt(pv.near)} NEAR.`);
      if (ok) setNote({ ok: true, text: side === "buy" ? `Done. Each share pays 1 NEAR if ${what.charAt(0).toLowerCase() + what.slice(1)}.` : "Done. The NEAR is in your wallet." });
      onDone();
    } catch (e) {
      setNote({ ok: false, text: describeTxError(e, "The trade did not go through") });
    } finally { setBusy(false); }
  };
  const chainQuote = async () => {
    if (!tok || (!wallet.account && !dry)) return;
    setBusy(true); setNote(null);
    try {
      const units = BigInt(Math.round((usd / (tok.price || 1)) * 10 ** Math.min(tok.decimals, 12))) * 10n ** BigInt(Math.max(0, tok.decimals - 12));
      const r = await fetch("/api/odds/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ marketId: m.id, outcome: i, beneficiary: wallet.account ?? "", originAsset: tok.assetId, amount: units.toString(), refundTo, dry, referrer: refFor(wallet.account) }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      if (dry) setDryQ({ amountIn: d.amountInFormatted, out: d.amountOutFormatted, outUsd: d.amountOutUsd, shares: Number(d.sharesEst ?? 0), secs: Number(d.timeEstimate ?? 0), placeholder: Boolean(d.refundPlaceholder), belowMin: Boolean(d.belowMin) });
      else setDep({ address: d.depositAddress, memo: d.depositMemo, amountIn: d.amountInFormatted, out: d.amountOutFormatted });
    } catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : "No quote" }); } finally { setBusy(false); }
  };

  return (
    <div ref={box} className={`ko-card ko-ticket${compact ? " is-compact" : ""}`} style={{ borderTopColor: accent, scrollMarginTop: 80 }}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && pay === "near" && wallet.account) { const btn = (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>("button.ko-go"); if (btn && !btn.disabled) { e.preventDefault(); btn.click(); } } }}>
      <div className="ko-ticket__head">{pet && <img src={pet.art} alt="" width={44} height={44} style={{ boxShadow: `0 0 0 3px ${outColor(m, i)}` }} />}<div><b>{what}</b><span>Price {price(m.prices[i])} NEAR a share · {pct(m.prices[i])}% chance</span></div></div>
      {!buyOnly && <div className="ko-seg" role="group" aria-label="Buy or sell"><button type="button" aria-pressed={side === "buy"} className={side === "buy" ? "is-on is-buy" : ""} onClick={() => setSide("buy")}>Buy</button><button type="button" aria-pressed={side === "sell"} className={side === "sell" ? "is-on is-sell" : ""} onClick={() => { setSide("sell"); setAmount(holding); setPay("near"); }}>Sell</button></div>}
      {/* an ended market shows no quote: it can't be traded (7 Nov scan) */}
      {pay === "near" && !closed && <>
        <label className="ko-amount"><span>{side === "buy" ? "Amount" : "Shares"}</span><input inputMode="decimal" value={amt.text} onChange={(e) => amt.onChange(e.target.value)} aria-label={side === "buy" ? "NEAR to spend" : "Shares to sell"} /><em>{side === "buy" ? "NEAR" : "shares"}</em></label>
        <div className="ko-chips">{(side === "buy" ? quickAmounts(m) : [0.25, 0.5, 1]).map((v) => <button key={v} type="button" onClick={() => setAmount(side === "buy" ? +(amount + v).toFixed(3) : v === 1 ? holding : +(holding * v).toFixed(6))}>{side === "buy" ? `+${v}` : `${v * 100}%`}</button>)}</div>
        <div className="ko-sum">{side === "buy" ? <>
          <div><span>You receive (est.)</span><b>{nearFmt(pv.shares)} shares</b></div><div title="If the price moves further than your max slippage before the trade lands, it doesn’t go through and your NEAR stays with you."><span>Receive at least</span><b>{nearFmt(least)} shares</b></div><div><span>Average price</span><b>{pv.avg.toFixed(3)}</b></div><div><span>Price after your buy</span><b>{pv.priceAfter.toFixed(3)}</b></div><div><span>Price impact</span><b className={impactLevel(impact) ? "is-warn" : ""}>{impact.toFixed(2)}%</b></div><div><span>Fee ({feePct(m.prices[i] / 1e6).toFixed(1)}%, half to the pet){fresh || firstTrade ? " + one-off storage" : ""}</span><b>{nearFmt(pv.fee + storageDue(m.id, fresh, firstTrade), 3)}</b></div><div className="is-pay"><span>Pays if {riddle ? (i === 0 ? "it cracks it" : "it misses") : `${name} ${m.kind.kind === "season" ? "tops the season" : "wins"}`}</span><b>{nearFmt(pv.pays)} NEAR</b></div>
        </> : <>
          <div><span>You hold</span><b>{nearFmt(holding)} shares</b></div><div><span>Average price</span><b>{pv.avg.toFixed(3)}</b></div><div><span>Price impact</span><b className={impactLevel(impact) ? "is-warn" : ""}>{impact.toFixed(2)}%</b></div><div><span>Fee (half to the pet)</span><b>{nearFmt(pv.fee, 3)}</b></div><div title="If the price moves further than your max slippage before the trade lands, it doesn’t go through and you keep your shares."><span>Receive at least</span><b>{nearFmt(least)} NEAR</b></div><div className="is-pay"><span>You get (est.)</span><b>{nearFmt(pv.near)} NEAR</b></div>
        </>}</div>
        {flash && <span className="ko-flash" role="status">Quote updated: the market moved.</span>}
        <ImpactNote pct={impact} side={side} />
        <SlippagePicker />
      </>}
      {side === "buy" && <div className="ko-paywith"><span className="ko-lbl">Pay with</span><div className="ko-chips"><button type="button" className={pay === "near" ? "is-on" : ""} onClick={() => setPay("near")}>NEAR</button><button type="button" className={pay === "chain" ? "is-on" : ""} disabled={!chainOk && !dryOk} title={chainOk ? undefined : "Paying from another chain closes an hour before the market does, or while it is paused: you can still try a dry run"} onClick={() => { setPay("chain"); if (!chainOk) setDry(true); }}>Another chain{toks.length ? ` · ${toks.length} tokens` : ""}</button></div></div>}
      {pay === "chain" && side === "buy" && (
        dep ? <div className="ko-sum"><div><span>Send</span><b>{dep.amountIn} {tok?.symbol}</b></div><div style={{ flexDirection: "column", alignItems: "start", gap: 4 }}><span>To this address ({tok?.label})</span><b style={{ wordBreak: "break-all", fontSize: 13 }}>{dep.address}</b>{dep.memo && <span>Memo: {dep.memo}</span>}</div><div><span>Arrives as</span><b>{dep.out} NEAR of shares</b></div><IntentSteps st={st ?? "PENDING_DEPOSIT"} /></div>
        : <div className="ko-chain">
          <label className="ko-dry"><input type="checkbox" checked={dry} disabled={!chainOk} onChange={(e) => setDry(e.target.checked)} /><span><b>Dry run</b>: a real quote from NEAR Intents (1Click), nothing sent{chainOk ? "" : ". Paying from another chain is closed for this market right now, so only a dry run is open"}</span></label>
          <select value={tok?.assetId ?? ""} onChange={(e) => setTok(toks.find((t) => t.assetId === e.target.value) ?? null)} aria-label="Token and chain">{toks.map((t) => <option key={t.assetId} value={t.assetId}>{t.label}</option>)}</select>
          <label className="ko-amount"><span>Worth</span><input inputMode="decimal" value={usdBox.text} onChange={(e) => usdBox.onChange(e.target.value)} aria-label="US dollars" /><em>USD</em></label>
          <input className="ko-input" aria-label={`Refund address on ${tok?.label ?? "that chain"}`} placeholder={`Refund address on ${tok?.label ?? "that chain"}${dry ? " (optional on a dry run)" : ""}`} value={refundTo} onChange={(e) => setRefundTo(e.target.value.trim())} />
          {tok && !tok.price && <span className="ko-small">No live price for {tok.label} right now, so a dollar amount can’t be turned into a deposit. Pick another token.</span>}
          <span className="ko-small">The shares are bought for {wallet.account ?? "your NEAR account"} when the deposit lands, at the price then. The quote already includes Kibble&rsquo;s 0.25% cross-chain fee, taken in the swap. If the market has closed or paused by then, or the price has moved more than 5% against you, nothing is bought: the contract pays the NEAR to that NEAR account. It does not go back to the other chain.</span>
          {dry && dryQ && <DryPath q={dryQ} tok={tok} name={name} account={wallet.account} before={m.prices[i] / 1e6} />}
        </div>
      )}
      {barredMe && <div className="ko-note">{wallet.account} owns a pet in this market, so it can’t trade it: owners never bet on their own pets. Use another account, or pick a different market.</div>}
      {m.paused_until && m.open && <div className="ko-note">Trading is paused until {new Date(ms(m.paused_until)).toISOString().slice(11, 16)} UTC {pauseWhy(m)}.</div>}
      {side === "sell" && holding <= 0 && <div className="ko-note">You don’t hold any {name} shares here yet. Buy some first; you can sell them back any time before it closes.</div>}
      {side === "buy" && amount >= minBuy && storageDue(m.id, fresh, firstTrade) > 0 && <div className="ko-note">Includes {nearFmt(storageDue(m.id, fresh, firstTrade), 3)} NEAR one-off storage for {firstTrade ? "your account and " : ""}this position. It pays for the chain records and isn’t refunded, even if the market is voided.</div>}
      {losing && <div className="ko-note is-warn" role="alert">This buy pays {nearFmt(pv.pays)} NEAR if {riddle ? (i === 0 ? "it cracks it" : "it misses") : `${name} wins`}: less than the {nearFmt(amount)} NEAR it costs. {minWin > 0 ? <>On a buy this small the one-off storage takes too big a share. From about {nearFmt(minWin, 3)} NEAR (up to {nearFmt(maxWin)} NEAR) it can profit.</> : <>The market isn&rsquo;t deep enough for a buy this big: each extra NEAR now buys shares at nearly 1 NEAR each. {maxWin > 0 ? `Buy ${nearFmt(maxWin)} NEAR or less.` : "No buy here can profit right now."}</>}</div>}
      {side === "buy" && amount > 0 && amount < minBuy && <div className="ko-note">The smallest buy here is {nearFmt(minBuy, 3)} NEAR{minBuy > 0.01 ? " (it includes the one-off storage)" : ""}.</div>}
      {note && <div className={`ko-note${note.ok ? " is-ok" : ""}`}>{note.text}</div>}
      {closed && !(pay === "chain" && side === "buy" && dry && dryOk) ? <div className="ko-note">{m.guardian_paused ? "The admin (kibble.near) has paused this market while its result is reviewed. No more trading: the admin settles it, or voids it and refunds everyone." : m.paused_until && ms(m.paused_until) > Date.now() && Date.now() < ms(m.close_at) ? `Trading resumes when the pause ends (${pauseWhy(m)}).` : `This market has closed${m.status === "open" ? "; the result is on its way." : "."}`}</div>
        : !wallet.account && !(pay === "chain" && side === "buy" && dry) ? <button type="button" className="ko-go" style={{ background: accent }} onClick={() => { void Promise.resolve(wallet.connect()).catch(() => undefined); }}>Connect a NEAR wallet</button>
        : pay === "chain" && side === "buy" ? (!dep && <button type="button" className="ko-go" style={{ background: accent }} disabled={busy || (!dry && barredMe) || !tok || !tok.price || (!dry && !refundTo) || usd <= 0} onClick={chainQuote}>{busy ? "Getting a quote" : dry ? "Get a real quote (dry run)" : `Get a deposit address`}</button>)
        : <button type="button" className={`ko-go${side === "sell" ? " is-sell" : ""}`} style={side === "buy" ? { background: accent } : undefined} disabled={busy || barredMe || !tradable(m) || amount <= 0 || (side === "buy" && amount < minBuy) || losing || (side === "sell" && holding <= 0)} onClick={submit}>{busy ? "Confirm in your wallet…" : armed ? `Trade anyway (${impact.toFixed(1)}% price difference)` : side === "buy" ? `Buy ${name} · ${nearFmt(amount)} NEAR` : `Sell ${nearFmt(Math.min(amount, holding))} ${name} shares`}</button>}
      <span className="ko-small">{sellUntil(m)} Real NEAR, with no betting limit. A share pays 1 NEAR if its answer is right and nothing if it is wrong: you can lose all you put in. 18+, and only where this is legal for you. <a href="/odds/rules">How it works</a></span>
    </div>
  );
}

/** Your positions across markets: a row per outcome you hold (Sell opens the ticket on selling),
    and one Claim per position once its market has resolved or been voided. */
export function Positions({ positions, markets, held = [], pets, onPick, onDone, accent = "#087a54", only }: { positions: Position[]; markets: Market[]; held?: Market[]; pets: Record<string, PetMeta>; onPick: (marketId: string, outcome: number, side?: "buy" | "sell") => void; onDone: () => void; accent?: string; only?: (m: Market) => boolean }) {
  const wallet = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const find = (id: string) => markets.find((x) => x.id === id) ?? held.find((x) => x.id === id);
  const mine = positions.map((p) => ({ p, m: find(p.market_id) })).filter((r): r is { p: Position; m: Market } => !!r.m && (!only || only(r.m)));
  const claim = async (id: string) => {
    setBusy(id); setErr(null);
    try { if (await runTx(() => undefined, () => wallet.call(ODDS, "claim", { market_id: id }, "0", "30000000000000"), "Claimed. The NEAR is in your wallet.")) onDone(); } catch (e) { setErr(describeTxError(e, "The claim did not go through")); } finally { setBusy(null); }
  };
  const total = mine.reduce((a, { p }) => a + yocto(p.value_now), 0);
  const claimTotal = mine.reduce((a, { p }) => a + (p.claimed ? 0 : yocto(p.claimable)), 0);
  const rows = mine.flatMap(({ p, m }) => {
    const out = p.shares.map((sh, i) => ({ i, sh: yocto(sh) })).filter((r) => r.sh > 0.0001);
    const claimable = p.claimed ? 0 : yocto(p.claimable);
    if (!out.length && !claimable) return [];
    return [{ p, m, out, claimable }];
  });
  return (
    <div className="ko-card ko-pos">
      <div className="ko-pos__head"><span className="ko-lbl">Your positions</span><b>{claimTotal > 0 ? `${nearFmt(claimTotal)} NEAR to claim` : `${nearFmt(total)} NEAR if sold now`}</b></div>
      {rows.some(({ m }) => m.status === "open") && <span className="ko-small">&ldquo;If sold now&rdquo; is what selling would pay this minute, after fees; it starts below what you paid, because your own buy moved the price. Each share pays 1 NEAR if your pick wins and nothing if it loses.</span>}
      {!wallet.account && <span className="ko-small">Connect a wallet to see your shares.</span>}
      {wallet.account && !rows.length && <span className="ko-small">No shares yet.</span>}
      {rows.map(({ p, m, out, claimable }) => (
        <div key={m.id} className="ko-pos__group">
          <span className="ko-pos__market">{title(m, pets)}</span>
          <PnL p={p} m={m} out={out} />
          {out.map(({ i, sh }) => {
            const art = outArt(m, i, pets) ?? subject(m, pets)?.art;
            return (
              <div key={i} className="ko-pos__row">
                {art ? <img src={art} alt="" width={34} height={34} style={{ boxShadow: `0 0 0 2px ${outColor(m, i)}` }} /> : <span className="ko-yn is-sm" style={{ background: outColor(m, i) }}>{i === 0 ? "✓" : "✕"}</span>}
                <span className="ko-pos__what"><b>{outName(m, i, pets)} · {nearFmt(sh)} shares</b><span>{m.status === "open" ? `pays ${nearFmt(sh)} NEAR if ${m.kind.kind === "riddle" ? (i === 0 ? "it cracks it" : "it misses") : isDraw(m, i) ? "it's a draw" : "it wins"}${tradable(m) ? ` · now ${price(m.prices[i])} a share` : " · result on its way"}` : m.status === "resolved" ? (m.winner === i ? "won: 1 NEAR a share" : "lost") : "void"}</span></span>
                {tradable(m) && <button type="button" className="ko-mini" aria-label={`Sell ${outName(m, i, pets)} in market #${m.id}`} onClick={() => onPick(m.id, i, "sell")}>Sell</button>}
              </div>
            );
          })}
          {claimable > 0 && <button type="button" className="ko-mini is-claim" style={{ background: accent, color: "#fff" }} disabled={busy === m.id || !wallet.account} onClick={() => claim(m.id)}>{busy === m.id ? "Sign in your wallet" : `${m.status === "void" ? "Claim refund" : "Claim winnings"} · ${nearFmt(claimable)} NEAR`}</button>}
        </div>
      ))}
      {err && <div className="ko-note">{err}</div>}
      <RecentTx />
    </div>
  );
}

function PnL({ p, m, out }: { p: Position; m: Market; out: Array<{ i: number; sh: number }> }) {
  const net = yocto(p.paid_in) - yocto(p.taken_out);
  // after a claim the contract reports nothing claimable: a won market paid 1 NEAR a winning share; a
  // void one's refund isn't kept on chain, so it shows as claimed without a figure
  const paid = p.claimed && m.status === "resolved" && m.winner !== null ? yocto(p.shares[m.winner] ?? "0") : 0;
  if (p.claimed && m.status === "void") return <span className="ko-pnl"><span>Paid {nearFmt(net)}</span><b>Refund claimed</b></span>;
  const now = m.status === "open" ? yocto(p.value_now) : p.claimed ? paid : yocto(p.claimable);
  const pnl = now - net;
  const one = out.length === 1 ? out[0] : null;
  return (
    <span className="ko-pnl">
      {one && <span title="What you put in, less what you took out, per share you hold (fees and storage included)">Net cost a share {(Math.max(0, net) / Math.max(one.sh, 1e-9)).toFixed(2)}</span>}
      <span>Paid {nearFmt(net)}</span>
      <span title={m.status === "open" ? "What selling everything right now would pay, after fees: below what you paid just after buying, since your own buy moved the price" : undefined}>{m.status === "open" ? "If sold now" : p.claimed ? "Claimed" : "Due"} {nearFmt(now)}</span>
      <b className={pnl >= 0 ? "is-up" : "is-down"}>{pnl >= 0 ? "+" : "−"}{nearFmt(Math.abs(pnl))} NEAR{net > 0 ? ` (${pnl >= 0 ? "+" : "−"}${Math.abs((pnl / net) * 100).toFixed(1)}%)` : ""}</b>
    </span>
  );
}

const EXPLORER = "https://nearblocks.io/address/";
const BRAIN = process.env.NEXT_PUBLIC_ODDS_BRAIN ?? "oddsbrain.kibble.near"; // the odds brain since 27 Oct (get_config.brain)
const ARENA_ACCT = process.env.NEXT_PUBLIC_ARENA_CONTRACT ?? "arena.kibble.near";
const ADMIN = process.env.NEXT_PUBLIC_ODDS_ADMIN ?? "kibble.near";
/** When a market voids if nobody has settled it (the contract's void_stale). */
export const latestResolution = (m: Market) => ms(m.close_at) + (m.kind.kind === "duel" || m.kind.kind === "riddle" ? 86_400_000 : 7 * 86_400_000);
const when = (t: number) => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";

/** Whether a market takes trades right now, as the contract decides: open, not paused by the guardian or a
    clarification, and not at its close (10 s early, for the time a wallet takes). One rule for every button. */
/** Why an open market is paused: a season pauses while a Sunday is played (odds contract, 28 Oct). */
export const pauseWhy = (m: Market) => (m.kind.kind === "season" && new Date().getUTCDay() === 0 ? "while Sunday’s tournament is played" : "while a clarification is read");
export const tradable = (m: Market) => m.open && !m.guardian_paused && !(m.paused_until && ms(m.paused_until) > Date.now()) && Date.now() < ms(m.close_at) - 10_000;

/** Where a market is in its life: Open → Closed (settling) → Resolved or Void. */
export function stage(m: Market): { key: "open" | "settling" | "resolved" | "void"; label: string } {
  if (m.status === "resolved") return { key: "resolved", label: "Resolved" };
  if (m.status === "void") return { key: "void", label: "Void · refunds" };
  if (m.proposal) return { key: "settling", label: m.proposal.flagged_by ? "Disputed · admin reviewing" : `Resolution proposed · final in ${left(m.final_at ?? m.close_at)}` };
  if (m.guardian_paused) return { key: "settling", label: "Paused by the guardian · under review" };
  if (m.open && m.paused_until && ms(m.paused_until) > Date.now()) return { key: "settling", label: m.kind.kind === "season" ? "Paused · Sunday play" : "Paused · clarification" };
  return m.open && Date.now() < ms(m.close_at) ? { key: "open", label: "Open" } : { key: "settling", label: "Closed · settling" };
}

/** A timeline: opened, trading closes, result by, claim. */
export function Timeline({ m }: { m: Market }) {
  const st = stage(m).key;
  const steps = [
    { t: "Opened", d: when(ms(m.created_at)), on: true },
    { t: m.kind.kind === "duel" ? "The bell: trading stops" : "Trading closes", d: when(ms(m.close_at)), on: st !== "open" },
    m.proposal && st === "settling"
      ? { t: m.proposal.flagged_by ? "Disputed: admin settles" : "Resolution proposed", d: m.proposal.flagged_by ? "under review" : `final ${when(ms(m.final_at ?? m.close_at))}`, on: true }
      : { t: st === "void" ? "Voided" : st === "resolved" ? "Resolved" : "Result due by", d: st === "resolved" || st === "void" ? "done" : when(latestResolution(m)), on: st === "resolved" || st === "void" },
    { t: "Claim", d: "any time after", on: st === "resolved" || st === "void" },
  ];
  return <ol className="ko-timeline" aria-label="Market timeline">{steps.map((x) => <li key={x.t} className={x.on ? "is-on" : ""}><b>{x.t}</b><span>{x.d}</span></li>)}</ol>;
}

const acct = (a: string) => <a href={EXPLORER + a} target="_blank" rel="noreferrer">{a}</a>;

/** The Rules card, design B (Isaac 3 Nov): where this market is on the life every market shares, the
    three rules that matter at this stage, what happens next and when, and the whole list under "All rules".
    The stage comes from lib/odds-stage (the same beads as /odds/rules); the numbers from lib/odds-rules. */
const LINE_ICONS = ["🐾", "🧾", "⛔"];
export function Rules({ m, pets }: { m: Market; pets: Record<string, PetMeta> }) {
  const now = Date.now();
  const st = stageOf({ kind: m.kind.kind, status: m.status, open: m.open, close_at: ms(m.close_at), final_at: m.final_at ? ms(m.final_at) : null, paused_until: m.paused_until ? ms(m.paused_until) : null, guardian_paused: m.guardian_paused, sealed: m.sealed, drawn: m.drawn, proposal: m.proposal ? { at: ms(m.proposal.at), flagged_by: m.proposal.flagged_by } : null }, now);
  const dueBy = when(latestResolution(m));
  // what the contract checks itself: a riddle's signed verdicts always; a Sunday only with its signed bracket and
  // a season only with its table (lib/odds.ts poolExposure reads which); a duel from market #10 (the arena's checked record)
  const checked: boolean | null = m.kind.kind === "riddle" ? true : m.kind.kind === "duel" ? Number(m.id) >= 10 : null;
  const unchecked = m.kind.kind === "duel" ? "A duel result on the first nine markets is read from the arena without being marked checked" : "Without them it is the odds brain's proposal";
  const lines: Record<string, string[]> = {
    open: [`Buy ${num("minTrade")} or more; sell back any amount worth ${num("minSell")} or the whole position, until the close.`, `Fee ${rule("feeRate").value} × p × (1 − p) a share: ${+(Number(rule("feeRate").value) * 50).toFixed(1)}% at even odds, less on favourites, more on long shots; half to the pet, half to the house.`, `Trading pauses ${num("notePause")} after a clarification note${m.kind.kind === "season" ? " and every Sunday from 10:00 UTC to midnight" : ""}; a paused market refuses sells too.`],
    paused: ["No trades, buying or selling, while the pause lasts.", `Pauses: ${num("notePause")} after a note, Sunday play on season markets, or the admin's hold.`, "Prices can't move during a pause: nobody trades on news first."],
    closed: [m.kind.kind === "duel" ? `Kibble's brain must seal the riddle's hash on the odds contract within ${num("sealWindow")} of the bell (the contract first checks the arena hasn't already run the duel), or this market voids.` : "The riddle pools were committed at the open; the draw comes from NEAR's randomness, and anyone may trigger it after the close.", `No result by ${dueBy} and the market voids: everyone is refunded, fees included, less the one-off storage.`, "Shares can't be sold now; they pay 1 NEAR each if right."],
    drawn: [m.kind.kind === "duel" ? "Each pet answers alone in its enclave; three judge models rule each answer right or wrong, in an order the draw set, and any two that agree decide; tied rounds play another riddle, up to three; on duels with an estimate round, three ties go to it." : "Every pet answers with the pinned model in an enclave; three judge models sign verdicts and any two that agree decide.", `A result must be proposed by ${dueBy}, or the market voids.`, "Check the seal on this page once the riddle is revealed."],
    dispute: [`Anyone (but the brain and the admin) may dispute with a bond of a tenth of the house stake, ${num("bondMin")} to ${num("bondMax")}, and a reason.`, checked ? "This result was checked by the contract itself (signed verdicts): the admin can confirm it, or void it on a bonded dispute, never pick another winner." : `${checked === null ? `A result that comes with ${m.kind.kind === "tournament" ? "the signed bracket" : "the table of its Sundays"} is checked by the contract itself: the admin can confirm it or void it, never pick another winner. ` : ""}${unchecked}: on a dispute the admin may settle to any outcome, announced a day ahead.`, `No dispute by the time shown and the result is final.`],
    disputed: [`The admin rules; a ruling on a traded market is announced on chain and carried out ${num("rulingLock")} later, exactly as announced.`, `No ruling ${num("flagDeadline")} after the proposal (later if a ruling was announced: its day in public and a day to carry it out): ${checked ? "the checked result stands and the bond goes to the backers." : `${checked === null ? "a checked result stands and the bond goes to the backers; otherwise " : ""}the market voids, everyone is refunded, and the bond comes back after up to ${num("bondRelease")}.`}`, "The bond comes back if the result changes; to the pool's backers if it stands."],
    final: ["Each share of the right answer is worth 1 NEAR. Claim from Your positions; claims never expire.", "The pet's half of the fees is booked to it, then fed into its bowl by the hourly check once 0.01 NEAR has built up; the backers' and Kibble's shares are paid out.", "Referrers may claim their quarter of Kibble's share now."],
    void: ["Everyone gets back what they put in, fees included, less the one-off storage charges.", "If some traders sold at a profit before the void, refunds are shared pro rata from what is left.", "Claim the refund from Your positions; it never expires."],
  };

  const s = subject(m, pets);
  const k = m.kind;
  const resolves = k.kind === "duel" ? <>This market resolves to the pet the arena contract records as the winner of duel #{k.duel_id}{m.outcomes.includes("draw") ? ", or to Draw when the arena records a draw" : ""}. After betting closes the arena draws the riddle with NEAR&rsquo;s block randomness from public pools locked on chain, so nobody can know it while trading is open. Each pet answers alone, with no owner whispers, in the enclave for its brain size. Three judge models, each a different model in its own enclave, read the answers in an order the draw sets and rule each one only right or wrong; any two that agree decide (duels accepted before the panel had one judge). One right answer wins; if both are right, the duel goes to sudden death: another riddle, drawn on chain the same way from the next harder pool, judged the same way, up to three rounds. {m.outcomes.includes("draw") ? <>If both are wrong in a round, or both right in all three, the duel is a draw, and this market resolves to <b>Draw</b>. In a personal duel two wrong answers play an easier riddle instead, so only three tied rounds draw.</> : <>Each pet answers as its own personality, in a mood each round&rsquo;s draw gives it. Two wrong answers play an easier riddle. Three tied rounds go to an estimate round: each pet guesses the straight-line distance between two cities, its own pair, drawn on chain, and the one proportionally closer wins (a guess against none wins too). The rare draw left, the same error or no number from either, voids this market.</>} Duels accepted earlier keep their rule: from 30 Oct two right answers went to a coin flip from the draw, before that a referee picked the better answer.</>
    : k.kind === "riddle" ? <>This market resolves <b>Yes</b> if {s?.name ?? "the pet"} answers the sealed riddle correctly (the answer or an accepted alternative), as marked by three signed judge models (any two that agree decide; riddle markets opened before 2 Nov had one signed referee), and <b>No</b> otherwise. The riddle is fixed so nobody can know it while trading is open: the market commits to the whole pool of hard riddles when it opens, and after the close the contract draws one with NEAR&rsquo;s on-chain randomness (markets before 28 Oct committed one salted riddle at the open instead); after the close the pet answers on its own, with the same pinned, signed model every pet uses (so its level doesn&rsquo;t change the odds), and the judges&rsquo; signed verdicts settle it.</>
    : k.kind === "tournament" ? <>This market resolves to the pet that wins the Sunday tournament ({k.week}): a {m.outcomes.length}-pet bracket of riddles (with an odd number in a round, one pet gets a bye), with no owner whispers, judged by three signed judge models that each rule an answer only right or wrong, any two that agree deciding (Sundays opened before 2 Nov had one referee model pick the better answer). After trading closes the contract draws each match&rsquo;s riddle and the seats with NEAR&rsquo;s block randomness, so nobody knows the pairs while trading is open (Sundays opened before the draw paired the pets when the market opened). Every pet answers with the same pinned model, so many matches end with both right or both wrong: exactly one right answer wins, and otherwise the match goes to the pet with the higher level when the market opened, and on equal levels to the first of the pair. So the higher-level pet takes every match that isn&rsquo;t settled by exactly one right answer.</>
    : <>This market resolves to the pet in its field with the most Sunday-tournament points over {SEASON_NAMES[k.season] ?? k.season}: 1 for playing, 1 for each match won, 1 more for the title. Ties go to more titles, more matches won, the higher level when the season opened, then the older pet. The contract keeps the table itself, from each Sunday&rsquo;s signed matches committed on chain.</>;
  const source = k.kind === "duel" ? <>{acct(ARENA_ACCT)} · duel #{k.duel_id} (the arena records the winner only after checking every signature; the odds contract reads that record itself)</> : <>Kibble’s brain {acct(BRAIN)}, posted to {acct(ODDS)}{k.kind === "riddle" ? " with the riddle’s sealed hash" : ""}</>;
  const voids = k.kind === "duel" ? `${m.outcomes.includes("draw") ? "" : "a draw, "}a cancelled duel, a duel called off by an owner three days after its last draw (its record carries no sealed riddle, so it voids), a riddle that doesn’t match the seal, or no result within a day of the bell`
    : k.kind === "riddle" ? "no result within a day of the close"
    : k.kind === "tournament" ? "a champion outside this field, or no result within a week"
    : "one of its Sundays' markets ending void, no pet scoring any points, or no result within a week of the season’s end";
  const barred = k.kind === "duel" ? "the two pets’ owners and the house" : k.kind === "riddle" ? `${s?.name ?? "the pet"}’s owner and the house` : "the owners of the pets in it and the house";
  const onIdx = st.at;
  return (
    <div className="ko-card ko-rules ko-rules--b">
      <div className="ko-rules__top"><span className="ko-rules__title"><span className="kr-clay kr-clay--xs" aria-hidden="true">🦴</span>Rules</span><span className={`ko-rules__now is-${st.key}`}>{st.label}</span></div>
      <ol className="ko-beads" aria-label="Where this market is">
        {STAGES.map((b, i) => { const isVoid = i === 5 && st.key === "void"; return <li key={b.key} className={`is-${isVoid ? "coral" : b.tone} ${i < onIdx ? "is-done" : i === onIdx ? `is-on ${st.key === "void" ? "is-void" : ""}` : ""}`}><i aria-hidden="true">{isVoid ? "⚠️" : b.icon}</i><span>{isVoid ? "Void" : b.name}</span></li>; })}
      </ol>
      <ul className="ko-rules__lines">{(lines[st.key] ?? lines.open).map((t, i) => <li key={t}><i aria-hidden="true">{LINE_ICONS[i] ?? "•"}</i><span>{t}</span></li>)}</ul>
      {st.next && <div className="ko-rules__next"><i aria-hidden="true">⏳</i><div><span className="ko-lbl">What happens next</span><b>{st.next.what}{st.next.at ? ` · ${when(st.next.at)}` : ""}</b>{st.next.at && st.next.at > now && <span className="ko-small">in {left(String(BigInt(st.next.at) * 1_000_000n))}</span>}</div></div>}
      <details className="ko-rules__all">
        <summary>All rules for this market</summary>
        <p>{resolves}</p>
        <dl className="ko-dl">
          <dt>Resolution source</dt><dd>{source}</dd>
          <dt>Void</dt><dd>On {voids}. Everyone gets back what they put in, fees included, less the one-off storage charges ({num("positionStorage")} for a first position in a market, 0.002 on markets before 25 Oct, and {num("accountStorage")} on an account's very first trade); if some traders already sold at a profit, refunds are shared pro rata from what is left.{m.kind.kind === "duel" ? " The public may void a duel market only seven days after the close; before that the odds contract voids it itself when the arena is still unsettled a day after the bell." : " After the deadline anyone may void it."}</dd>
          <dt>Settling</dt><dd>{m.kind.kind === "duel" ? "The arena settles the duel only on signed proofs: each pet's answer signed by its brain size's enclave, each judge's ruling signed by its own (two of three that agree). The odds contract reads that record and marks the result checked (duel markets from #10 on): on a bonded dispute the admin can confirm or void it, never name another winner." : "Kibble's brain posts the result with the judges' signed verdicts and the contract checks every signature itself: a checked result can be confirmed, or voided on a bonded dispute, never changed to another winner."} The result is proposed and can be disputed for {num("challenge")} ({num("challengeLong")} when results proposed or made final over the last day, or the stake riding on pending proposals, exceed a tenth of the pool; the exact time is shown above) with a bond of a tenth of the house stake, {num("bondMin")} to {num("bondMax")}. The admin has {num("flagDeadline")} from the proposal to rule, or two days from an announced ruling (announced {num("rulingLock")} ahead on a traded market), whichever is later.</dd>
          <dt>Can't trade it</dt><dd>{barred}; the contract refuses them.{m.barred?.length ? ` (${m.barred.join(", ")})` : ""}</dd>
          <dt>Opening odds</dt><dd>New markets open at measured odds: for riddles and Sundays, how often the pinned model cracks a riddle and how its matches split (draws included), judged the same way; for duels, each brain's measured rate and the two pets' duel ratings. Older markets opened at even odds. Every outcome starts at {rule("minOpen").value} at least, {rule("minOpenTwo").value} in a two-way or duel market.</dd>
          <dt>Fees</dt><dd>{rule("feeRate").value} × p × (1 − p) per share, half to the pet and half to the house (split evenly between the pool's backers and Kibble): {+(Number(rule("feeRate").value) * 50).toFixed(1)}% of a trade at even odds, less on favourites, more on long shots. A buy pays it at the price before the trade, on the whole amount, so a big buy that moves the price pays the rate it started at. Buys are {num("minTrade")} at least; partial sells {num("minSell")}.</dd>
          <dt>Pays</dt><dd>1 NEAR for each share of the right answer, claimable any time after: claims never expire.</dd>
          <dt>House risk</dt><dd>At most {nearFmt(yocto(m.max_house_loss))} NEAR on this market (b·ln n at even odds, b·ln(1/p) from the cheapest opening price otherwise), set aside when it opened.</dd>
        </dl>
      </details>
      <span className="ko-small">The rules decide, not the title. <a href="/odds/rules">How Kibble Odds works</a></span>
    </div>
  );
}

/** The revealed riddle, with a check anyone can run: hash it here and compare with the seal. */
export function RevealCard({ r, sealed, onChain, marketId, duelId }: { r: Reveal; sealed: boolean; onChain?: string | null; marketId?: string; /** a duel market: its pool is the arena's */ duelId?: number }) {
  const [check, setCheck] = useState<null | boolean>(null);
  const verify = async () => {
    // newer riddle markets seal the riddle, its answers and a salt when they open; older ones the riddle alone
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(r.preimage ?? `riddle:${r.id}:${r.text}`));
    const hex = Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, "0")).join("");
    setCheck(hex === (onChain ?? r.hash).toLowerCase());
  };
  return (
    <div className="ko-card ko-rules">
      <span className="ko-lbl">The riddle</span>
      <p><b>“{r.text}”</b> The answer: <b>{r.answer}</b>.</p>
      {r.draw && <p className="ko-small">Drawn on chain after trading closed, from NEAR&rsquo;s block randomness (seed {r.draw.seed.slice(0, 10)}…): riddle {r.draw.index + 1} of the {r.draw.size} in the pool fingerprinted when the market opened (root {r.draw.root.slice(0, 10)}…). Nobody, Kibble included, could know it while trading was open.{marketId ? <> <a href={duelId !== undefined ? `/api/arena/riddle-pool?duel=${duelId}` : `/api/odds/riddle-pool/${marketId}`} target="_blank" rel="noreferrer">See the whole pool</a></> : null}</p>}
      {r.replies.map((x) => <p key={x.label} className="ko-reply"><b>{x.label}{x.right === undefined ? "" : x.right ? " ✓" : " ✕"}</b> “{x.text}”</p>)}
      <p className="ko-small">{r.verdict}</p>
      <div className="ko-verify">
        <code>sha256(“{r.preimage ? `${r.preimage.slice(0, 28)}…` : `riddle:${r.id}:…`}”) {onChain ? "sealed on chain" : "="} {(onChain ?? r.hash).slice(0, 20)}…</code>
        <button type="button" className="ko-mini" onClick={verify}>Check the seal</button>
        {check !== null && <span className={check ? "is-up" : "is-down"}>{check ? `Matches${sealed ? " the hash sealed on chain before the answer" : ""}` : "Does not match"}</span>}
      </div>
    </div>
  );
}

/** A proposed result in its challenge window: the outcome, when it becomes final, and a flag. */
export function ProposalCard({ m, pets, onDone }: { m: Market; pets: Record<string, PetMeta>; onDone: () => void }) {
  const wallet = useWallet();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // the exact bond, as the contract will check it; the formula below only stands in if the view fails
  const [chainBond, setChainBond] = useState<string | null>(null);
  const readBond = useCallback(() => (new Near({ network: "mainnet" }).view(ODDS, "dispute_bond", { market_id: m.id }) as Promise<string>).catch(() => null), [m.id]);
  useEffect(() => { readBond().then(setChainBond); }, [readBond]);
  const p = m.proposal;
  if (!p) return null;
  const what = p.outcome === null ? "Void (everyone refunded)" : outName(m, p.outcome, pets);
  const windowOpen = !p.flagged_by && m.final_at && Date.now() < ms(m.final_at);
  // the contract's bond: a tenth of the market's house stake, never under 0.1 NEAR nor over 1 NEAR
  const bond = chainBond ? yocto(chainBond) : Math.min(1, Math.max(0.1, yocto(m.max_house_loss) / 10));
  // what the wallet will attach, rounded up, never down (0.5138 shows as 0.514, not 0.51)
  const bondTxt = String(Math.ceil(bond * 1000) / 1000);
  const flag = async () => {
    setBusy(true); setNote(null);
    try {
      const exact = (await readBond()) ?? chainBond ?? toYocto(Math.ceil(bond * 1000) / 1000);
      await wallet.call(ODDS, "flag", { market_id: m.id, reason: reason.trim().slice(0, 280) }, exact, "30000000000000");
      setNote("Disputed. The admin will settle it; your bond comes back if the result changes.");
      onDone();
    } catch (e) { setNote(describeTxError(e, "The dispute did not go through")); } finally { setBusy(false); }
  };
  return (
    <div className="ko-card ko-rules ko-proposal">
      <span className="ko-lbl">{p.flagged_by ? "Disputed resolution" : "Proposed resolution"}</span>
      <p><b>{what}</b>{p.flagged_by ? <> · disputed by {p.flagged_by}{p.flag_reason ? `: “${p.flag_reason}”` : ""}. The admin settles it.</> : m.final_at ? <> · final {when(ms(m.final_at))} unless someone disputes it (dispute period).</> : null}</p>
      {windowOpen && (wallet.account ? <div className="ko-flag">
        <input className="ko-input" aria-label="Why the proposed resolution is wrong" placeholder="Why is it wrong? (shown publicly)" value={reason} maxLength={280} onChange={(e) => setReason(e.target.value)} />
        <span className="ko-small">You get the bond back only if the result changes. If it stands, the bond goes to the pool&rsquo;s backers.</span>
        <button type="button" className="ko-mini" disabled={busy || reason.trim().length < 4} onClick={flag}>{busy ? "Sign in your wallet" : `Dispute · ${bondTxt} NEAR bond`}</button>
      </div> : <button type="button" className="ko-mini" onClick={() => { void Promise.resolve(wallet.connect()).catch(() => undefined); }}>Connect a wallet to dispute it</button>)}
      {!p.flagged_by && m.final_at && Date.now() >= ms(m.final_at) && (wallet.account
        ? <button type="button" className="ko-mini" disabled={busy} onClick={async () => { setBusy(true); setNote(null); try { await wallet.call(ODDS, "finalize", { market_id: m.id }, "0", "50000000000000"); setNote("Final. Winners can claim now."); onDone(); } catch (e) { setNote(describeTxError(e, "It couldn't be made final yet")); } finally { setBusy(false); } }}>{busy ? "Sign in your wallet" : "Settle it now (optional)"}</button>
        : null)}
      {!p.flagged_by && m.final_at && Date.now() >= ms(m.final_at) && <span className="ko-small">The dispute period is over. It settles by itself within the hour; nobody needs to do anything.</span>}
      {note && <span className="ko-small">{note}</span>}
    </div>
  );
}

/** Clarifications: add-only notes that explain, never change, the question. */
export function NotesCard({ notes }: { notes: Note[] }) {
  if (!notes.length) return null;
  return (
    <div className="ko-card ko-rules">
      <span className="ko-lbl">Clarifications</span>
      {notes.map((n, k) => <p key={k}><span className="ko-small">{when(ms(n.at))}</span><br />{n.text}</p>)}
      <span className="ko-small">Posted on chain. They can explain the question, never change it; trading pauses for {num("notePause")} after each.</span>
    </div>
  );
}

/** A price alert over Telegram: pick above/below and a percentage, then open the
    bot, which records it; the hourly check messages you once when it's crossed. */
export function AlertCard({ m, i, pets }: { m: Market; i: number; pets: Record<string, PetMeta> }) {
  const bot = process.env.NEXT_PUBLIC_TELEGRAM_BOT;
  const now = pct(m.prices[i]);
  const [dir, setDir] = useState<"u" | "d">("u");
  const [level, setLevel] = useState(Math.min(99, now + 10));
  useEffect(() => { setLevel(dir === "u" ? Math.min(99, now + 10) : Math.max(1, now - 10)); }, [dir, i]); // a new direction or outcome resets the level
  if (!bot || !m.open) return null;
  return (
    <div className="ko-card ko-rules ko-alert">
      <span className="ko-lbl">Price alert</span>
      <div className="ko-alert__row">
        <span>Tell me on Telegram when {outName(m, i, pets)} goes</span>
        <span className="ko-seg2" role="group" aria-label="Direction"><button type="button" aria-pressed={dir === "u"} className={dir === "u" ? "is-on" : ""} onClick={() => setDir("u")}>above</button><button type="button" aria-pressed={dir === "d"} className={dir === "d" ? "is-on" : ""} onClick={() => setDir("d")}>below</button></span>
        <label className="ko-alert__pct"><input type="number" min={1} max={99} value={level} onChange={(e) => setLevel(Math.max(1, Math.min(99, Math.round(Number(e.target.value) || 0))))} aria-label="Percent" />%</label>
      </div>
      <a className="ko-mini" href={`https://t.me/${bot}?start=a_${m.id}_${i}_${dir}_${level}`} target="_blank" rel="noreferrer">Set it in Telegram</a>
      <span className="ko-small">Now {now}%. Checked every hour; sent once. /alerts in the bot lists them.</span>
    </div>
  );
}

export type Fill = { at: string; market_id: string; outcome: number; buy: boolean; shares: string; near: string; fee: string };
/** Your trades from the contract (upgrade 5): { supported } says whether the contract has them. */
export function useFills(account: string | null | undefined) {
  const [state, setState] = useState<{ supported: boolean; fills: Fill[] }>({ supported: false, fills: [] });
  const load = useCallback(() => { if (account) fetch(`/api/odds/fills?account=${account}`).then((r) => r.json()).then((d) => { if (!d.error) setState({ supported: !!d.supported, fills: d.fills ?? [] }); }).catch(() => undefined); }, [account]);
  useEffect(() => { load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);
  return { ...state, reload: load };
}

/** Trade history: your fills with price and fee, and a CSV export. */
export function FillsTable({ fills, markets, pets, only, compact = false }: { fills: Fill[]; markets: Market[]; pets: Record<string, PetMeta>; only?: (m: Market | undefined) => boolean; compact?: boolean }) {
  const rows = fills.filter((f) => !only || only(markets.find((m) => m.id === f.market_id)));
  const nameOf = (f: Fill) => { const m = markets.find((x) => x.id === f.market_id); return m ? `${outName(m, f.outcome, pets)}${m.kind.kind === "riddle" ? ` (${subject(m, pets)?.name ?? "riddle"})` : ""}` : `market ${f.market_id} · ${f.outcome}`; };
  const csv = () => {
    const head = "time_utc,market,outcome,side,shares,near,near_per_share_all_in,fee_near";
    const body = rows.map((f) => { const sh = yocto(f.shares), n = yocto(f.near); return [new Date(ms(f.at)).toISOString(), f.market_id, `"${nameOf(f).replace(/"/g, "'")}"`, f.buy ? "buy" : "sell", sh.toFixed(6), n.toFixed(6), sh ? (n / sh).toFixed(4) : "", yocto(f.fee).toFixed(6)].join(","); });
    const url = URL.createObjectURL(new Blob([[head, ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "kibble-odds-trades.csv"; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className={`ko-fills${compact ? " is-compact" : ""}`}>
      <div className="ko-fills__head"><span className="ko-lbl">Trade history (your 10 newest: the contract keeps no more, so export before they roll off)</span>{rows.length > 0 && <button type="button" className="ko-mini" onClick={csv}>Export CSV</button>}</div>
      {rows.length ? <div className="ko-fills__table" role="table" aria-label="Your trades">
        <div className="ko-fill is-head" role="row"><span>Time (UTC)</span><span>What</span><span>Side</span><span>Shares</span><span title="NEAR per share including fee and any storage charge, not the market price">Per share, all in</span><span>NEAR</span><span>Fee</span></div>
        {rows.slice(0, compact ? 8 : 50).map((f, k) => { const sh = yocto(f.shares), n = yocto(f.near); return (
          <div key={k} className="ko-fill" role="row"><span>{new Date(ms(f.at)).toISOString().slice(5, 16).replace("T", " ")}</span><span>{nameOf(f)}</span><span className={f.buy ? "is-up" : "is-down"}>{f.buy ? "Buy" : "Sell"}</span><span>{nearFmt(sh)}</span><span>{sh ? (n / sh).toFixed(3) : "–"}</span><span>{nearFmt(n)}</span><span>{nearFmt(yocto(f.fee), 3)}</span></div>
        ); })}
      </div> : <span className="ko-small">No trades yet.</span>}
    </div>
  );
}

/** The trade log, newest first. */
export function Activity({ m, trades, pets }: { m: Market; trades: Trade[]; pets: Record<string, PetMeta> }) {
  const list = trades.slice(-12).reverse();
  const ago = (t: number) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
  return (
    <div className="ko-card ko-activity">
      <span className="ko-lbl">Activity</span>
      {list.length ? list.map((t, k) => <div key={k} className="ko-act"><span className={t.buy ? "is-up" : "is-down"}>{t.buy ? "Bought" : "Sold"}</span><b style={{ color: outColor(m, t.outcome) }}>{outName(m, t.outcome, pets)}</b><span>{nearFmt(yocto(t.near))} NEAR</span><span>→ {pct(t.price_after)}%</span><em>{ago(ms(t.at))}</em></div>)
        : <span className="ko-small">No trades yet. The price is still the opening one.</span>}
    </div>
  );
}

export function NotLive() {
  return (
    <div className="ko-card" style={{ padding: 28, display: "grid", gap: 10, textAlign: "center", justifyItems: "center" }}>
      <span className="ko-lbl">Kibble Odds</span>
      <h2 style={{ margin: 0 }}>Opening soon</h2>
      <p style={{ margin: 0, maxWidth: "56ch" }}>Share markets on Kibble’s duels, riddles, the Sunday tournament and the season, priced by an on-chain market maker and settled from signed records the contract checks itself. The contract goes live once odds.kibble.near is deployed.</p>
    </div>
  );
}

/** Refer and earn (odds contract, 28 Oct): your link, and what your referrals' trades have earned you.
    A referrer gets a quarter of Kibble's cut of the fees of everyone whose first trade came through the
    link, for six months, paid as each market ends with a result. */
export function ReferCard() {
  const wallet = useWallet();
  const [claimable, setClaimable] = useState<bigint>(0n);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!wallet.account) return;
    const args = btoa(JSON.stringify({ account_id: wallet.account }));
    rpcPost({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: ODDS, method_name: "referral_of", args_base64: args } }) })
      .then((r) => r.json())
      .then((j: { result?: { result?: number[] } }) => { const v = j.result?.result ? JSON.parse(String.fromCharCode(...j.result.result)) as { claimable?: string } : null; setClaimable(BigInt(v?.claimable ?? "0")); })
      .catch(() => setClaimable(0n));
  }, [wallet.account]);
  useEffect(() => { load(); }, [load]);
  if (!wallet.account) return null;
  const link = `https://playkibble.com/?ref=${wallet.account}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); } };
  const claim = async () => {
    setBusy(true); setMsg(null);
    try { await wallet.call(ODDS, "claim_referral", {}, "0", "50000000000000"); setMsg("Sent to your wallet."); setClaimable(0n); }
    catch (e) { setMsg(describeTxError(e, "Could not claim")); }
    finally { setBusy(false); }
  };
  return (
    <div className="ko-card ko-pos" aria-label="Refer and earn">
      <span className="ko-lbl">Refer and earn</span>
      <p className="ko-small" style={{ margin: 0 }}>Share your link. When someone makes their first trade through it, you earn a quarter of Kibble&rsquo;s cut of their trading fees (6.25% of the fees they pay) for the next 183 days, paid as each market ends with a result. A void market pays nothing. It costs them nothing extra.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <code className="ko-mono" style={{ wordBreak: "break-all", fontSize: 13 }}>{link}</code>
        <button type="button" className="ko-mini" onClick={copy}>{copied ? "Copied" : "Copy link"}</button>
      </div>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span className="ko-small">To claim: <b>{nearFmt(yocto(claimable.toString()), 4)} NEAR</b></span>
        {claimable > 0n && <button type="button" className="ko-mini" onClick={claim} disabled={busy}>{busy ? "Claiming" : "Claim"}</button>}
      </div>
      {msg && <span className="ko-small">{msg}</span>}
    </div>
  );
}
