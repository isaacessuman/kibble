"use client";

import { useMemo, useState } from "react";
import { PetSprite } from "@/components/kibble";
import type { DirectoryPet, Offer, Criteria } from "@/lib/market";
import { cutoutFor } from "@/lib/looks";
import { DEFAULT_FEES } from "@/lib/market-math";
import { type Pet } from "@/lib/pets";

/** The pet without its cream ground, so it sits in the stall (lib/looks.ts cut-outs). */
export const stallArt = (p: Pet) => cutoutFor(p.species, null);

export type StallPet = Omit<DirectoryPet, "view"> & { pet: Pet; /** held by an open Kibble Odds market until (ms) */ heldUntil?: number | null };

const near = (y: string | bigint | null | undefined) => (y == null ? 0 : Number(BigInt(y) / 10n ** 18n) / 1e6);
const fmt = (n: number, d = 3) => n.toLocaleString("en-US", { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Filter = "all" | "sale" | "under" | "rare" | "duel";

export function describe(c: Criteria): string {
  const parts = [c.species ? `any ${c.species}` : "any pet"];
  if (c.min_level && c.min_level > 1) parts.push(`level ${c.min_level}+`);
  if (c.min_wins) parts.push(`${c.min_wins}+ duel wins`);
  if (c.min_age_days) parts.push(`${c.min_age_days}+ days old`);
  if (c.rare_trait === true) parts.push("a rare trait");
  if (c.rare_trait === false) parts.push("no rare trait");
  return parts.length > 1 ? `${parts[0]}, ${parts.slice(1).join(", ")}` : parts[0];
}

function Shield() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="m9 12 2 2 4-4" /></svg>;
}

export function StallArt({ p, tag, size }: { p: Pet; tag: string; size?: string }) {
  return (
    <div className="ms-stall__art">
      <div className="ms-stall__pet"><PetSprite src={stallArt(p)} species={p.species} mood={p.mood} name={p.name} size={size ?? "100%"} /></div>
      {/* a paper price tag on a string (Isaac's pick, 4 Nov): the price when listed, else "offers welcome" */}
      <span className="ms-stall__tag">{/^[\d.,]+$/.test(tag) ? <><b>{tag}</b><small>NEAR</small></> : tag}</span>
    </div>
  );
}

export function StreetClient({ pets, live, wanted }: { pets: StallPet[]; live: boolean; wanted: Offer[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  const rows = useMemo(() => pets.map((s) => {
    const book = near(s.book);
    const price = s.listing ? near(s.listing.price) : null;
    const mult = price !== null && book > 0 ? price / book : null;
    return { ...s, bookN: book, price, mult };
  }), [pets]);

  const counts = {
    sale: rows.filter((r) => r.price !== null).length,
    under: rows.filter((r) => r.mult !== null && r.mult < 1).length,
    rare: rows.filter((r) => r.rare !== "none").length,
  };
  const total = rows.reduce((n, r) => n + r.bookN, 0);
  const shown = rows
    .filter((r) => filter === "all" || (filter === "sale" ? r.price !== null : filter === "under" ? r.mult !== null && r.mult < 1 : filter === "rare" ? r.rare !== "none" : r.wins > 0))
    .filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()) || r.id === q.trim().replace(/^#/, ""))
    .sort((a, b) => (filter === "duel" ? b.wins - a.wins : (a.price === null ? 1 : 0) - (b.price === null ? 1 : 0) || (a.mult ?? 99) - (b.mult ?? 99) || b.bookN - a.bookN));
  const bargains = rows.filter((r) => r.mult !== null && r.mult < 1).sort((a, b) => (a.mult ?? 0) - (b.mult ?? 0));
  const chip = (f: Filter, label: string) => <button key={f} type="button" className={`ms-chip ${filter === f ? "ms-chip--on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label}</button>;

  return (
    <main className="ms">
      <section className="ms-hero">
        <img className="ms-hero__img ms-hero__img--day" src="/market/street.webp" alt="" />
        <img className="ms-hero__img ms-hero__img--night" src="/market/night.webp" alt="" />
        <div className="ms-hero__copy">
          <span className="label muted">The Kibble market</span>
          <h1>Every pet comes with its kibble inside.</h1>
          <p>Each pet holds real NEAR in its bowl and savings jar. You see exactly how much before you buy, and it moves to you with the pet. You pay the price and nothing on top: Kibble&apos;s fee comes out of the seller&apos;s share.</p>
          <label className="ms-search">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ color: "var(--ink-soft)" }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <span className="sr-only">Find a pet</span>
            <input type="search" placeholder="Find a pet by name or number" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="ms-hero__actions">
            <a href="/market/offers#sell" className="kb-btn kb-btn--secondary">Sell your pet</a>
            <a href="/market/offers" className="kb-btn kb-btn--secondary">Offers on your pets</a>
            <a href="/market/wanted" className="kb-btn kb-btn--primary">Post a wanted ad</a>
          </div>
        </div>
      </section>

      <div className="ms-wrap">
        <div className="ms-bar">
          <div className="ms-bar__stat"><span className="label muted">Pets</span><span className="ms-num" style={{ fontSize: 22 }}>{rows.length}</span></div>
          <div className="ms-bar__stat"><span className="label muted">Kibble inside</span><span className="ms-num" style={{ fontSize: 22 }}>{fmt(total, 2)} NEAR</span></div>
          <div className="ms-bar__stat"><span className="label muted">For sale</span><span className="ms-num" style={{ fontSize: 22 }}>{counts.sale}</span></div>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
            {chip("all", `All ${rows.length}`)}
            {chip("sale", `For sale ${counts.sale}`)}
            {chip("under", `Under its kibble ${counts.under}`)}
            {chip("rare", `Rare ${counts.rare}`)}
            {chip("duel", "Duelists")}
          </div>
        </div>
      </div>

      {bargains.length > 0 && (
        <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="ms-head"><h2>Priced under the kibble inside</h2><span className="small muted">These pets hold more NEAR than their price. The kibble stays in the pet and pays for its thoughts.</span></div>
          {bargains.slice(0, 2).map((r) => (
            <div key={r.id} className="ms-bargain">
              <div className="ms-bargain__art"><div className="ms-stall__pet"><PetSprite src={stallArt(r.pet)} species={r.pet.species} mood={r.pet.mood} name={r.name} size="100%" /></div></div>
              <div style={{ flex: "1 1 280px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 30, lineHeight: 1.05 }}>{r.name}</span>
                <span className="small muted">{cap(r.species)} · level {r.level} · {r.ageDays} {r.ageDays === 1 ? "day" : "days"} old</span>
                <span className="body">Holds <b className="ms-num">{fmt(r.bookN)} NEAR</b> of kibble. Listed at <b className="ms-num">{fmt(r.price ?? 0, 2)} NEAR</b>.</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-end" }}>
                <span className="ms-tag ms-tag--mint">{(r.mult ?? 0).toFixed(2)}× its kibble</span>
                {r.heldUntil
                  ? <a href={`/market/${r.id}`} className="kb-btn kb-btn--secondary">In a Kibble Odds market · can be bought from {new Date(r.heldUntil).toUTCString().slice(5, 11)}</a>
                  : <a href={`/market/${r.id}`} className="kb-btn kb-btn--primary">Buy {r.name} · {fmt(r.price ?? 0, 2)} NEAR</a>}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div className="ms-head"><h2>All pets</h2><span className="small muted">Any pet takes offers, for sale or not.</span></div>
        {shown.length === 0 && <p className="body muted">{rows.length === 0 ? "The pets couldn't be read from the chain just now. Reload in a minute." : "No pet matches that. Try another filter or clear the search."}</p>}
        <div className="ms-stalls">
          {shown.map((r) => {
            const tag = r.price !== null ? fmt(r.price, 2) : "offers welcome";
            const status = r.price !== null ? `For sale · ${fmt(r.price, 2)} NEAR` : r.bestOffer ? `Best offer · ${fmt(near(r.bestOffer), 2)} NEAR` : "Not for sale";
            const pill = r.price !== null && r.mult !== null ? `${r.mult.toFixed(2)}× kibble` : "Make an offer";
            return (
              <a key={r.id} href={`/market/${r.id}`} className="ms-stall">
                <div style={{ position: "relative" }}>
                  <StallArt p={r.pet} tag={tag} />
                  {r.rare !== "none" && <span className="ms-tag ms-tag--gold ms-stall__badge">{cap(r.rare)}</span>}
                </div>
                <div className="ms-stall__name"><b>{r.name}</b><span className="label muted">{cap(r.species)} · Lv {r.level}</span></div>
                <span className="ms-stall__line">{(() => { const x = r.shown ?? { wins: r.wins, losses: r.losses, draws: 0 }; return x.wins + x.losses + x.draws > 0 ? `${r.shown ? "all duels: " : "staked duels: "}${x.wins} ${x.wins === 1 ? "win" : "wins"}, ${x.losses} ${x.losses === 1 ? "loss" : "losses"}${x.draws ? `, ${x.draws} ${x.draws === 1 ? "draw" : "draws"}` : ""}` : "No duels yet"; })()} · {r.ageDays} {r.ageDays === 1 ? "day" : "days"} · <span className="ms-num">{fmt(r.bookN)}</span> NEAR inside</span>
                <span className="ms-stall__status"><span>{status}</span><span className={`ms-tag ${r.mult !== null && r.mult < 1 ? "ms-tag--mint" : ""}`}>{pill}</span></span>
              </a>
            );
          })}
        </div>
      </section>

      <section className="ms-wrap" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="ms-head"><h2>Wanted ads</h2><a href="/market/wanted" className="small kb-standalone" style={{ fontWeight: 800 }}>Post your own</a></div>
        {!live ? (
          <p className="body muted">The market contract didn&apos;t answer just now, so wanted ads and offers are paused. Reload in a minute.</p>
        ) : wanted.length === 0 ? (
          <p className="body muted">No wanted ads yet. Describe the pet you want: the first owner whose pet fits and who accepts sells it to you in one step.</p>
        ) : (
          <div className="ms-wanted">
            {wanted.map((o) => {
              const c = "Match" in o.target ? o.target.Match : null;
              const fits = c ? rows.filter((r) => (!c.species || c.species === r.species) && (c.min_level == null || r.level >= c.min_level) && (c.min_wins == null || r.wins >= c.min_wins) && (c.min_age_days == null || r.ageDays >= c.min_age_days) && (c.rare_trait == null || (c.rare_trait ? r.rare !== "none" : r.rare === "none"))) : [];
              const left = Math.max(0, Math.ceil((Number(o.expires_at) / 1e6 - Date.now()) / 86_400_000));
              return (
                <div key={o.id} className="ms-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}><span className="ms-num" style={{ fontSize: 26 }}>{fmt(near(o.amount), 2)} NEAR</span><span className="ms-tag ms-tag--sky">{left === 0 ? "Ended" : `${left} ${left === 1 ? "day" : "days"} left`}</span></div>
                  <p className="body" style={{ margin: 0 }}>For <b>{c ? describe(c) : "a pet"}</b>{BigInt(o.min_book) > 0n ? `, holding at least ${fmt(near(o.min_book))} NEAR of kibble` : ""}.</p>
                  <span className="small" style={{ color: fits.length ? "var(--mint)" : "var(--ink-soft)", fontWeight: 800 }}>{fits.length === 0 ? "No pet fits yet" : `${fits.length} ${fits.length === 1 ? "pet fits" : "pets fit"}: ${fits.slice(0, 3).map((f) => f.name).join(", ")}`}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="ms-wrap">
        <div className="ms-promises">
          <div><span className="ms-icon" style={{ background: "var(--mint-soft)", color: "var(--mint)" }}><Shield /></span><div style={{ display: "flex", flexDirection: "column", gap: 4 }}><b>The kibble guarantee</b><span className="small muted">If a pet holds less than 97% of the kibble you saw when the sale settles, the sale stops and you keep your NEAR.</span></div></div>
          <div><span className="ms-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M9 12h6" /></svg></span><div style={{ display: "flex", flexDirection: "column", gap: 4 }}><b>The fee is on the premium</b><span className="small muted">Kibble takes {DEFAULT_FEES.premium_fee_bps / 100}% of the price above the kibble inside, and at least {DEFAULT_FEES.min_fee_bps / 100}% of the price, out of the seller&apos;s share.</span></div></div>
          <div><span className="ms-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 11h16a7 7 0 0 1-16 0z" /><path d="M8 7c0-1.5 1-2.5 2-3M13 7c0-1.5 1-2.5 2-3" /></svg></span><div style={{ display: "flex", flexDirection: "column", gap: 4 }}><b>Every sale feeds the pet</b><span className="small muted">About {DEFAULT_FEES.bowl_bps / 100}% of the price goes into the pet&apos;s own bowl, so a pet gets a little fuller each time it sells on the market.</span></div></div>
        </div>
      </section>
    </main>
  );
}
