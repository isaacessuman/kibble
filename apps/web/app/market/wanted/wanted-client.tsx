"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PetSprite, Strip } from "@/components/kibble";
import type { Pet } from "@/lib/pets";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { describe, stallArt } from "../street-client";

type P = { id: string; name: string; species: string; level: number; wins: number; ageDays: number; rare: string; book: string; pet: Pet };
const SPECIES = ["any", "pup", "cat", "bot", "frog", "owl", "blob"] as const;
const OFFER_DEPOSIT = 10n ** 22n;
const near = (y: string | bigint) => Number(BigInt(y) / 10n ** 18n) / 1e6;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function WantedClient({ pets, live, market, fee }: { pets: P[]; live: boolean; market: string; fee: string }) {
  const router = useRouter();
  const wallet = useWallet();
  const [species, setSpecies] = useState<(typeof SPECIES)[number]>("any");
  const [level, setLevel] = useState(1);
  const [wins, setWins] = useState(0);
  const [rare, setRare] = useState(false);
  const [amount, setAmount] = useState("1");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);

  const criteria = { species: species === "any" ? null : species, min_level: level > 1 ? level : null, min_wins: wins > 0 ? wins : null, min_age_days: null, rare_trait: rare ? true : null };
  const named = criteria.species !== null || criteria.min_level !== null || criteria.min_wins !== null || criteria.rare_trait !== null;
  const fit = useMemo(() => pets.filter((p) => (species === "any" || p.species === species) && p.level >= level && p.wins >= wins && (!rare || p.rare !== "none")), [pets, species, level, wins, rare]);
  const amountN = Number(amount) || 0;
  const feeN = near(fee);
  const chip = (on: boolean) => `ms-chip ${on ? "ms-chip--on" : ""}`;

  const post = async () => {
    setBusy(true);
    setMsg({ tone: "chain", text: "Confirm in your wallet. Your NEAR is held by the market until an owner accepts or you take it back." });
    try {
      if (!wallet.account) await wallet.connect();
      const y = BigInt(nearToYocto(amountN)) + OFFER_DEPOSIT + BigInt(fee);
      await wallet.call(market, "make_stat_offer", { criteria, min_book: null, days }, y.toString(), "60000000000000");
      setMsg({ tone: "money", text: "Your wanted ad is up. Owners whose pets fit will see it on their pet's stall." });
      setTimeout(() => router.push("/market"), 1800);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "The ad didn't go up") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="ms">
      <div className="ms-wrap" style={{ paddingTop: 16 }}><a href="/market" className="small" style={{ fontWeight: 800, minHeight: 44, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Back to the street</a></div>
      {msg && <div className="ms-wrap"><Strip tone={msg.tone} busy={busy && msg.tone === "chain"}>{msg.text}</Strip></div>}
      <section className="ms-wrap ms-pet">
        <div className="ms-pet__stall" style={{ gap: 22 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="label muted">Wanted ad</span>
            <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 600, fontSize: "clamp(40px,5vw,56px)", lineHeight: 1, letterSpacing: "-0.02em" }}>Describe the pet you want.</h1>
            <p className="body muted" style={{ margin: 0, maxWidth: "56ch" }}>The first owner whose pet fits and who accepts sells it to you in one step. The market checks the pet on chain when they accept, so it always matches what you asked for.</p>
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            <legend className="label muted" style={{ marginBottom: 10 }}>Species</legend>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{SPECIES.map((s) => <button key={s} type="button" className={chip(species === s)} aria-pressed={species === s} onClick={() => setSpecies(s)}>{s === "any" ? "Any" : cap(s)}</button>)}</div>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            <legend className="label muted" style={{ marginBottom: 10 }}>At least level</legend>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{[1, 3, 5, 8, 10].map((l) => <button key={l} type="button" className={chip(level === l)} aria-pressed={level === l} onClick={() => setLevel(l)}>{l === 1 ? "Any" : `${l}+`}</button>)}</div>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            <legend className="label muted" style={{ marginBottom: 10 }}>At least this many staked duel wins</legend>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{[0, 3, 10, 20].map((w) => <button key={w} type="button" className={chip(wins === w)} aria-pressed={wins === w} onClick={() => setWins(w)}>{w === 0 ? "Any" : `${w}+`}</button>)}</div>
          </fieldset>
          <div><button type="button" className={chip(rare)} aria-pressed={rare} onClick={() => setRare(!rare)}>Must have a rare trait</button></div>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
            <label style={{ flex: "1 1 220px", display: "flex", flexDirection: "column", gap: 6 }}><span className="label muted">You&apos;ll pay, in NEAR</span><input className="ms-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{[3, 7, 14].map((d) => <button key={d} type="button" className={chip(days === d)} onClick={() => setDays(d)}>{d} days</button>)}</div>
          </div>
          <span className="small muted">For the first pet that fits. Posting costs {feeN} NEAR, which you don&apos;t get back; the 0.01 NEAR deposit comes back with the ad. A wanted ad sets no kibble floor: the pet comes with whatever it holds when its owner accepts. The ad runs {days} days; take it back any time on <a href="/market/offers">Your pets in the market</a> (when it ends it isn&apos;t sent back by itself).</span>
          {!named && <span className="small" style={{ color: "var(--coral)", fontWeight: 800 }}>Pick at least one thing the pet must have.</span>}
          {amountN < 0.1 && <span className="small" style={{ color: "var(--coral)", fontWeight: 800 }}>Wanted ads start at 0.1 NEAR.</span>}
          <button type="button" className="kb-btn kb-btn--primary" style={{ alignSelf: "flex-start", fontSize: 18 }} onClick={post} disabled={!live || busy || !named || amountN < 0.1}>{!live ? "The market didn't answer: reload in a minute" : busy ? "Posting…" : `Hold ${(amountN + 0.01 + feeN).toFixed(2)} NEAR and post the ad`}</button>
        </div>
        <aside className="ms-pet__side">
          <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="label muted">Your ad</span>
            <p style={{ margin: 0, fontSize: 20, fontWeight: 800, lineHeight: 1.35 }}>{amountN.toFixed(2)} NEAR for {describe(criteria)}.</p>
            <span className="small" style={{ fontWeight: 800, color: fit.length ? "var(--mint)" : "var(--ink-soft)" }}>{fit.length === 0 ? "No pet fits yet" : `${fit.length} ${fit.length === 1 ? "pet fits" : "pets fit"} today`}</span>
          </div>
          <div className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <span className="label muted">Pets that fit today</span>
            {fit.length === 0 && <span className="body muted">None yet. Your ad waits for a pet to grow into it, as pets level up and win duels.</span>}
            {fit.slice(0, 6).map((p) => (
              <a key={p.id} href={`/market/${p.id}`} style={{ display: "flex", gap: 12, alignItems: "center", background: "var(--cream-000)", borderRadius: 16, padding: "6px 12px", textDecoration: "none", color: "var(--ink)" }}>
                <PetSprite src={stallArt(p.pet)} species={p.pet.species} mood={p.pet.mood} name={p.name} size={60} />
                <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}><b style={{ fontSize: 17 }}>{p.name}</b><span className="small muted">{cap(p.species)} · level {p.level} · {p.wins} staked duel {p.wins === 1 ? "win" : "wins"}{p.rare !== "none" ? ` · ${p.rare}` : ""}</span></span>
                <span className="ms-num small">{near(p.book).toFixed(3)} inside</span>
              </a>
            ))}
          </div>
        </aside>
      </section>
    </main>
  );
}
