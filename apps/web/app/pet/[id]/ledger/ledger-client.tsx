"use client";

import { useMemo, useState } from "react";
import type { Entry, Owner, PetLedger } from "@/lib/ledger";

const TX = "https://nearblocks.io/txns/";
const ACCOUNT = "https://nearblocks.io/address/";
const near = (yocto: string | bigint | undefined) => Number(BigInt(yocto ?? 0) / 10n ** 18n) / 1e6;
const fmt = (n: number) => (n === 0 ? "0" : n < 0.001 ? n.toFixed(4) : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

type Filter = "all" | "in" | "out" | "duels" | "owners";
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["in", "In"], ["out", "Out"], ["duels", "Duels"], ["owners", "Owners"]];
const DUEL = new Set(["won", "paid", "stake", "stake-back"]);

type Row = { t: number; text: string; amount: string | null; tone: "in" | "out" | "flat"; hash: string; kind: string };
/** One picture per kind of line, so the statement reads at a glance. */
const ICON: Record<string, string> = { fed: "🥣", thought: "💭", prize: "🏆", won: "⚔️", paid: "⚔️", stake: "⚔️", "stake-back": "⚔️", look: "🎀", saved: "🫙", unsaved: "🫙", owner: "🏠", retired: "🌙", job: "💼", stud: "🐣" };

function rowOf(e: Entry): Row {
  const n = near(e.amount);
  const who = e.who && e.kind === "fed" ? ` by ${e.who}` : "";
  const text = e.kind === "fed" ? `${e.note}${who}` : e.kind === "stake" ? `${e.note} (${fmt(n)} NEAR)` : e.kind === "stake-back" ? `${e.note} (${fmt(n)} NEAR)` : e.note;
  const flat = e.dir === 0 || e.kind === "stake" || e.kind === "stake-back";
  return { t: e.t, text, amount: flat || !e.amount ? null : `${e.dir > 0 ? "+" : "−"}${fmt(n)}`, tone: flat ? "flat" : e.dir > 0 ? "in" : "out", hash: e.hash, kind: e.kind };
}

const ownerRow = (o: Owner): Row => ({ t: o.since, text: `${o.how === "adopted" ? "Adopted by" : "Now owned by"} ${o.owner}${o.how !== "adopted" ? ` (${o.how})` : ""}`, amount: null, tone: "flat", hash: o.hash, kind: "owner" });

export function LedgerClient({ pet, ledger, initial }: { pet: { id: string; name: string }; ledger: PetLedger | null; initial?: string }) {
  const [filter, setFilter] = useState<Filter>(FILTERS.some(([f]) => f === initial) ? (initial as Filter) : "all");
  const [shown, setShown] = useState(40);

  const rows = useMemo(() => {
    if (!ledger) return [];
    const all = [...ledger.entries.map(rowOf), ...ledger.owners.map(ownerRow)].sort((a, b) => b.t - a.t);
    return all.filter((r) => filter === "all" || (filter === "in" ? r.tone === "in" : filter === "out" ? r.tone === "out" : filter === "duels" ? DUEL.has(r.kind) : r.kind === "owner"));
  }, [ledger, filter]);

  if (!ledger || (!ledger.entries.length && !ledger.owners.length)) {
    return <section className="card lg-empty"><p className="small muted">The ledger for {pet.name} isn&apos;t built yet. It is read from the chain every hour; check back soon.</p></section>;
  }

  const fed = near(ledger.totals.fed), won = near(ledger.totals.won), spent = near(ledger.totals.spent), saved = near(ledger.totals.saved);
  const income = fed + won;
  const wonShare = income > 0 ? Math.round((won / income) * 100) : 0;
  const scale = Math.max(income, spent, 1e-9);
  const owner = ledger.owners.at(-1);

  return (
    <>
      <section className="card lg-sum">
        <h2 className="display-md">{pet.name} has taken in {fmt(income)} NEAR and spent {fmt(spent)}.</h2>
        <p className="small muted">
          {income > 0 ? `${wonShare}% of its income came from duels, prizes and breeding fees; the rest from feeds.` : "Nothing has come in yet."}
          {owner ? ` Owned by ${owner.owner} since ${day(owner.since)}${ledger.owners.length > 1 ? `, after ${ledger.owners.length - 1} earlier ${ledger.owners.length === 2 ? "owner" : "owners"}` : ""}.` : ""}
        </p>
        <div className="lg-bars" aria-hidden="true">
          <div className="lg-bar"><span className="lg-bar__won" style={{ width: `${(won / scale) * 100}%` }} /><span className="lg-bar__fed" style={{ width: `${(fed / scale) * 100}%` }} /></div>
          <div className="lg-key small"><span><i className="lg-dot lg-dot--won" />Won {fmt(won)}</span><span><i className="lg-dot lg-dot--fed" />Fed {fmt(fed)}</span></div>
          <div className="lg-bar"><span className="lg-bar__spent" style={{ width: `${(spent / scale) * 100}%` }} /></div>
          <div className="lg-key small"><span><i className="lg-dot lg-dot--spent" />Spent {fmt(spent)}: thoughts, looks, stakes lost, fees</span></div>
        </div>
      </section>

      <section className="lg-coins" aria-label="Totals">
        {([["Came in", income, "in", `fed ${fmt(fed)} · won ${fmt(won)}`], ["Went out", spent, "out", "thoughts, looks, stakes, fees"], ["Saved", saved, "save", "into its savings jar"]] as const).map(([k, v, tone, sub]) => (
          <div key={k} className={`lg-coin lg-coin--${tone}`}><span className="label muted">{k}</span><b>{fmt(v)}</b><span className="small muted">NEAR · {sub}</span></div>
        ))}
      </section>

      {ledger.owners.length > 0 && (
        <section className="card lg-owners" aria-label="Everyone who has owned it">
          <span className="label muted">Who has looked after {pet.name}</span>
          <ol className="lg-owners__list">
            {ledger.owners.map((o, i) => (
              <li key={`${o.owner}-${o.since}`} className={i === ledger.owners.length - 1 ? "is-now" : ""}>
                <span className="lg-owners__av" aria-hidden="true">{o.owner.charAt(0).toUpperCase()}</span>
                <span className="stack" style={{ gap: 0, minWidth: 0 }}><a href={`${ACCOUNT}${o.owner}`} target="_blank" rel="noreferrer">{o.owner}</a><span className="small muted">{o.how === "adopted" ? "adopted it" : o.how} · {day(o.since)}{i === ledger.owners.length - 1 ? " · now" : ""}</span></span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card lg-list">
        <div className="lg-filters" role="group" aria-label="Show">
          {FILTERS.map(([f, label]) => (
            <button key={f} type="button" className={`tab ${filter === f ? "tab--on" : ""}`} aria-pressed={filter === f} onClick={() => { setFilter(f); setShown(40); }}>{label}</button>
          ))}
        </div>
        {rows.length === 0 && <p className="small muted">Nothing here yet.</p>}
        <ol className="lg-rows">
          {rows.slice(0, shown).map((r, i) => (
            <li key={`${r.hash}-${r.kind}-${i}`} className="lg-row">
              <span className="lg-row__ico" aria-hidden="true">{ICON[r.kind] ?? "•"}</span>
              <span className="lg-row__text">{r.text}<span className="lg-row__day small muted">{day(r.t)}</span></span>
              {r.amount && <b className={`lg-row__amt lg-row__amt--${r.tone}`}>{r.amount}</b>}
              <a className="lg-row__tx small" href={`${TX}${r.hash}`} target="_blank" rel="noreferrer" aria-label="Open the transaction on NearBlocks">tx</a>
            </li>
          ))}
        </ol>
        {rows.length > shown && <button type="button" className="tab" onClick={() => setShown((n) => n + 60)}>Show more ({rows.length - shown} left)</button>}
        <p className="small muted lg-foot">
          Read from every transaction that touched pets.kibble.near: the contract&apos;s own events and the arena&apos;s calls into it, refreshed hourly{ledger.at ? ` (last ${new Date(ledger.at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short", timeZone: "UTC" })} UTC)` : ""}. Savings earnings are paid to all jars together, so they show in the savings jar rather than here. {owner && <>Current owner: <a href={`${ACCOUNT}${owner.owner}`} target="_blank" rel="noreferrer">{owner.owner}</a>.</>}
        </p>
      </section>
    </>
  );
}
