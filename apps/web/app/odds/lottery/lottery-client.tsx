"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describeTxError, useWallet } from "@/lib/wallet";
import { FEE_BPS, lotteryPick, weekLabel } from "@/lib/lottery-math";
import { ClayWheel, Confetti, type Spin } from "./draw-stage";
import { chainView } from "@/lib/duel-proof-check";
import type { LotteryPublic, LotteryPetCard } from "@/lib/lottery-view";
import type { LotteryWeek } from "@/lib/lottery";

type State = LotteryPublic & { mine?: Array<[string, string]>; won?: Array<{ week: string; tickets: string; amount: string; paid: boolean }> };
type Live = Extract<LotteryPublic, { live: true }>;

const Y = 10n ** 24n;
/** yoctoNEAR as NEAR, with up to `dp` decimals. */
const near = (y: bigint | string, dp = 2) => {
  const v = BigInt(y);
  const whole = v / Y, frac = (v % Y).toString().padStart(24, "0").slice(0, dp).replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
};
const ms = (ns: string) => Number(BigInt(ns) / 1_000_000n);
const EX = "https://nearblocks.io";
/** Kibble's fee and the pot's share of each ticket, in %, from the contract's FEE_BPS (lib/lottery-math). */
const FEE = Number(FEE_BPS) / 100, POT = 100 - FEE;

function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), every); return () => clearInterval(h); }, [every]);
  return now;
}
const left = (to: number, now: number) => {
  const s = Math.max(0, Math.floor((to - now) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s % 60}s`;
};
// built by hand: Node and the browser format toLocaleString differently, which breaks hydration (Earn, 4 Nov)
const DAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" "), MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const hm = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
/** "Sat 19:00 UTC" */
const utc = (t: number) => { const d = new Date(t); return `${DAYS[d.getUTCDay()]} ${hm(d)} UTC`; };
/** "Sat 7 Nov, 19:00 UTC" */
const utcDay = (t: number) => { const d = new Date(t); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${hm(d)} UTC`; };

export function LotteryClient({ initial, contract }: { initial: LotteryPublic | null; contract: string }) {
  const wallet = useWallet();
  const [st, setSt] = useState<State | null>(initial);
  const refresh = useCallback(async () => {
    const q = wallet.account ? `?account=${encodeURIComponent(wallet.account)}` : "";
    const r = await fetch(`/api/lottery${q}`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r) setSt(r as State);
  }, [wallet.account]);
  // every 12 s; every 3 s from a minute before the draw time until the draw is on chain, so the wheel lands promptly
  const now = useNow(15_000);
  const waiting = !!st?.live && !!st.current && !st.current.drawn && BigInt(st.current.tickets) > 0n && now >= Number(BigInt(st.current.draw_at) / 1_000_000n) - 60_000;
  useEffect(() => { void refresh(); const h = setInterval(() => void refresh(), waiting ? 3_000 : 12_000); return () => clearInterval(h); }, [refresh, waiting]);

  if (!st) return <main className="lt"><section className="lt-card"><h1 className="lt-h2">The lottery can&apos;t be read right now</h1><p className="lt-muted">NEAR didn&apos;t answer. This page tries again on its own.</p></section></main>;
  if (!st.live) return <main className="lt"><Hero pot={null} closesAt={null} price={null} /><Rules /><section className="lt-card"><h2 className="lt-h2">Opening soon</h2><p className="lt-muted">The lottery&apos;s contract, {contract}, isn&apos;t live yet. Once it is, the week opens on Monday and every pet is in the draw.</p></section></main>;
  return <Live st={st} contract={contract} wallet={wallet} refresh={refresh} />;
}

function Live({ st, contract, wallet, refresh }: { st: Live & State; contract: string; wallet: ReturnType<typeof useWallet>; refresh: () => Promise<void> }) {
  const now = useNow();
  const cur = st.current;
  const closesAt = cur ? ms(cur.closes_at) : null;
  const open = !!cur && !cur.opening && closesAt !== null && now < closesAt;
  const [pick, setPick] = useState<string | null>(null);
  // the stage: this week once its sales closed with tickets sold (countdown, spin, landing), else the last draw
  const pending = !!cur && !cur.opening && closesAt !== null && now >= closesAt && BigInt(cur.tickets) > 0n;
  const last = cur?.drawn || pending ? cur : st.past[0] ?? null;
  const reveal = last ? <Reveal key={last.week} week={last} pets={st.pets} contract={contract} won={st.won} wallet={wallet} refresh={refresh} /> : null;
  return (
    <main className="lt">
      <Hero pot={cur ? cur.pot : st.cfg.carry} closesAt={closesAt} drawAt={cur ? ms(cur.draw_at) : null} price={cur?.price ?? st.cfg.next_price} drawn={!!cur?.drawn} none={!!cur && BigInt(cur.tickets) === 0n} />
      {!cur && <Strip>This week opens within the hour: the contract reads every pet first, then tickets sell until Saturday 18:00 UTC.</Strip>}
      {cur?.opening && <Strip>The contract is reading this week&apos;s pets. Tickets sell in a moment.</Strip>}
      {cur && !open && !cur.opening && !cur.drawn && BigInt(cur.tickets) === 0n && <Strip>Sales closed with no tickets sold this week, so there is nothing to draw. The next week opens Monday 00:00 UTC.</Strip>}
      {/* while tickets sell, the board comes first; once sales close (and on the draw), the reveal does */}
      {!open && reveal}
      {cur && cur.entrants.length > 0 && (
        <section className="lt-grid">
          <Board week={cur} pets={st.pets} open={open} pick={pick} onPick={(id) => { setPick(id); if (window.matchMedia("(max-width: 900px)").matches) document.getElementById("lt-buy-h")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
          <Buy week={cur} pets={st.pets} pick={pick ?? cur.entrants[0][0]} onPick={setPick} open={open} opening={cur.opening} contract={contract} wallet={wallet} mine={st.mine ?? []} refresh={refresh} />
        </section>
      )}
      {open && reveal}
      {st.past.length > 0 && <Past weeks={st.past} pets={st.pets} />}
      <Rules />
    </main>
  );
}

function Strip({ children }: { children: React.ReactNode }) {
  return <p className="lt-strip" role="status">{children}</p>;
}

function Hero({ pot, closesAt, drawAt = null, price, drawn = false, none = false }: { pot: string | null; closesAt: number | null; drawAt?: number | null; price: string | null; drawn?: boolean; none?: boolean }) {
  const now = useNow();
  return (
    <section className="lt-hero">
      <div className="lt-hero__text">
        <span className="lt-eyebrow">Kibble Odds · Lottery</span>
        <h1>The weekly pet lottery</h1>
        <p>Buy tickets on the pets you like. After sales close on Saturday, NEAR&apos;s block randomness draws one pet, every pet with the same chance, and its tickets share the pot: {POT}% of the week&apos;s sales plus any rollover.</p>
      </div>
      <div className="lt-hero__art">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/lottery/hero.webp" srcSet="/lottery/hero-sm.webp 720w, /lottery/hero.webp 1344w" sizes="(max-width: 1200px) 100vw, 1180px" alt="A clay prize wheel of pet faces in the town square, a puppy and a kitten beside it holding tickets" width={1344} height={752} fetchPriority="high" />
      </div>
      <div className="lt-chips">
        <div className="lt-chip lt-chip--pot"><span>Pot</span><b>{pot === null ? "–" : `${near(pot)} NEAR`}</b></div>
        <div className="lt-chip lt-chip--draw"><span>{closesAt !== null && now < closesAt ? "Sales close" : "Draw"}</span><b>{closesAt === null ? "Saturdays" : now < closesAt ? `in ${left(closesAt, now)}` : drawn ? "Drawn" : none ? "No draw: no tickets" : drawAt !== null && now < drawAt ? `in ${left(drawAt, now)}` : "now"}</b></div>
        <div className="lt-chip lt-chip--price"><span>1 ticket</span><b>{price === null ? "–" : `${near(price)} NEAR`}</b></div>
      </div>
    </section>
  );
}

/** The payout table (design B): every pet in the draw, its tickets, and what a ticket pays if it is drawn now. */
function Board({ week, pets, pick, onPick, open }: { week: LotteryWeek; pets: Record<string, LotteryPetCard>; pick: string | null; onPick: (id: string) => void; open: boolean }) {
  // "if drawn now" only while tickets sell; after the close the payouts are final, and after the draw only one pays
  const when = week.drawn ? "if it was drawn" : open ? "if drawn now" : "if drawn";
  const [sort, setSort] = useState<"payout" | "popular">("payout");
  const pot = BigInt(week.pot), total = BigInt(week.tickets);
  const rows = useMemo(() => {
    const r = week.entrants.map(([id, t]) => ({ id, t: BigInt(t), pay: BigInt(t) > 0n ? pot / BigInt(t) : null }));
    return sort === "popular" ? r.sort((a, b) => (b.t > a.t ? 1 : b.t < a.t ? -1 : 0)) : r.sort((a, b) => (a.pay === null ? -1 : b.pay === null ? 1 : b.pay > a.pay ? 1 : b.pay < a.pay ? -1 : 0));
  }, [week.entrants, pot, sort]);
  const n = week.entrants.length;
  return (
    <section className="lt-card lt-board" aria-labelledby="lt-board-h">
      <div className="lt-board__head">
        <div>
          <h2 id="lt-board-h" className="lt-h2">This week&apos;s pets</h2>
          <p className="lt-muted lt-small">{n} pets in the draw, each with the same 1 in {n} chance: buying tickets on a pet never makes it likelier to be drawn. {total.toString()} ticket{total === 1n ? "" : "s"} sold. A pet with few tickets pays more per ticket if it is drawn;{open ? ` the payouts move as tickets sell, until ${utcDay(ms(week.closes_at))}.` : " sales are closed, so these are final."} {week.drawn || (!open && total === 0n) ? "" : `The draw: ${utcDay(ms(week.draw_at))}, fixed on chain when the week opened.`}</p>
        </div>
        <div className="lt-seg" role="group" aria-label="Sort">
          <button type="button" aria-pressed={sort === "payout"} onClick={() => setSort("payout")}>Biggest payout</button>
          <button type="button" aria-pressed={sort === "popular"} onClick={() => setSort("popular")}>Most popular</button>
        </div>
      </div>
      <div className="lt-row lt-row--head" aria-hidden="true"><span>Pet</span><span>Tickets</span><span>Share of tickets</span><span>Pays per ticket {when}</span></div>
      <ul className="lt-table" aria-label="Tickets and payouts per pet: pick one to buy">
        {rows.map((r) => {
          const p = pets[r.id];
          const share = total > 0n ? Number((r.t * 1000n) / total) / 10 : 0;
          return (
            <li key={r.id}><button type="button" className={`lt-row${pick === r.id ? " is-on" : ""}`} onClick={() => onPick(r.id)} aria-pressed={pick === r.id} aria-label={`${p?.name ?? `Pet #${r.id}`}: ${r.t} tickets, ${r.pay === null ? "no ticket yet" : `${near(r.pay)} NEAR per ticket ${when}`}`}>
              <span className="lt-pet">{p?.img ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.img} alt="" width={40} height={40} loading="lazy" /> : <i aria-hidden="true">🐾</i>}<b>{p?.name ?? `Pet #${r.id}`}</b><small>#{r.id}</small></span>
              <span className="lt-num">{r.t.toString()}</span>
              <span className="lt-bar"><i style={{ width: `${Math.min(100, share)}%` }} /><small>{share.toFixed(1)}%</small></span>
              <span className="lt-pay">{r.pay === null ? <em>{open ? "No ticket yet: if drawn, its first tickets share the whole pot" : "No ticket: if drawn, the pot rolls over"}</em> : <><b>{near(r.pay)} NEAR</b> each</>}</span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}

/** The side panel (design A): choose how many, see the total and the estimate, buy in one wallet approval. */
function Buy({ week, pets, pick, onPick, open, opening = false, contract, wallet, mine, refresh }: { week: LotteryWeek; pets: Record<string, LotteryPetCard>; pick: string; onPick: (id: string) => void; open: boolean; opening?: boolean; contract: string; wallet: ReturnType<typeof useWallet>; mine: Array<[string, string]>; refresh: () => Promise<void> }) {
  const [n, setN] = useState(1);
  // what the box shows: it may be empty while typing; the count itself stays 1 to 1000
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const p = pets[pick];
  const price = BigInt(week.price), pot = BigInt(week.pot);
  const on = BigInt(week.entrants.find(([id]) => id === pick)?.[1] ?? "0");
  const cost = price * BigInt(n);
  // the pot after this buy (90% of the new tickets goes in), split over the pet's tickets with these
  const est = ((pot + (cost * 9n) / 10n) / (on + BigInt(n))) * BigInt(n);
  // refunds: only once the contract has them (its week view then gives `refund_until`), and until that time
  const refundUntil = week.refund_until ? Number(BigInt(week.refund_until) / 1_000_000n) : 0;
  const canRefund = refundUntil > 0 && Date.now() < refundUntil && !week.drawn;
  const refundBy = refundUntil ? new Date(refundUntil).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const refund = async (id: string, count: number) => {
    setBusy(true); setMsg(null);
    try {
      await wallet.call(contract, "refund", { pet_id: id, count }, "0", "30000000000000");
      setMsg({ tone: "ok", text: `Refunded ${count} ticket${count === 1 ? "" : "s"} on ${pets[id]?.name ?? `pet #${id}`}: ${near(price * BigInt(count))} NEAR is on its way back to your wallet.` });
      await refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: describeTxError(e) });
    } finally { setBusy(false); }
  };
  const buy = async () => {
    setBusy(true); setMsg(null);
    try {
      if (!wallet.account) await wallet.connect();
      await wallet.call(contract, "buy", { pet_id: pick, count: n }, cost.toString(), "30000000000000");
      setMsg({ tone: "ok", text: `Bought ${n} ticket${n === 1 ? "" : "s"} on ${p?.name ?? `pet #${pick}`}. They're in the pot.` });
      await refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: describeTxError(e) });
    } finally { setBusy(false); }
  };
  return (
    <aside className="lt-card lt-buy" aria-labelledby="lt-buy-h">
      <h2 id="lt-buy-h" className="lt-h3">Buy tickets</h2>
      <div className="lt-buy__pet">
        {p?.img ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.img} alt="" width={96} height={96} /> : null}
        <div><b>{p?.name ?? `Pet #${pick}`}</b><span className="lt-muted lt-small">#{pick} · {on.toString()} ticket{on === 1n ? "" : "s"} so far</span></div>
      </div>
      <label className="lt-sr" htmlFor="lt-pet">Pet</label>
      <select id="lt-pet" className="lt-select" value={pick} onChange={(e) => onPick(e.target.value)}>
        {week.entrants.map(([id]) => <option key={id} value={id}>{pets[id]?.name ?? `Pet #${id}`} (#{id})</option>)}
      </select>
      <div className="lt-step" role="group" aria-label="How many tickets">
        <button type="button" aria-label="One fewer" onClick={() => { setTyped(null); setN((x) => Math.max(1, x - 1)); }} disabled={n <= 1}>−</button>
        <input aria-label="Tickets" inputMode="numeric" value={typed ?? n} onBlur={() => setTyped(null)} onChange={(e) => { const t = e.target.value.replace(/\D/g, "").slice(0, 4); setTyped(t); if (t) setN(Math.min(1000, Math.max(1, parseInt(t, 10)))); }} />
        <button type="button" aria-label="One more" onClick={() => { setTyped(null); setN((x) => Math.min(1000, x + 1)); }} disabled={n >= 1000}>+</button>
      </div>
      <div className="lt-quick" role="group" aria-label="Quick amounts">{[1, 5, 10].map((q) => <button key={q} type="button" aria-pressed={n === q} onClick={() => { setTyped(null); setN(q); }}>{q}</button>)}</div>
      <div className="lt-total"><span>Total</span><b>Pay {near(cost)} NEAR</b></div>
      <p className="lt-est">{p?.name ?? "This pet"} has the same chance of being drawn as every other pet. If it is, about <b>{near(est)} NEAR</b> back, if nobody else buys on it; more tickets on it share the same pot. If it isn&apos;t, the tickets pay nothing. {week.refund_until ? <>Changed your mind? Refund your tickets for the full price until 12 hours before the draw.</> : <>Tickets can&apos;t be sold back or refunded.</>}</p>
      <button type="button" className="kb-btn kb-btn--primary lt-go" onClick={() => void buy()} disabled={busy || !open}>{opening ? "Tickets sell in a moment" : !open ? "Sales are closed" : busy ? "Confirm in your wallet…" : wallet.account ? `Buy ${n} ticket${n === 1 ? "" : "s"}` : "Connect a wallet to buy"}</button>
      {msg && <p className={msg.tone === "bad" ? "lt-small lt-err" : "lt-small lt-ok"} role="status">{msg.text}</p>}
      <p className="lt-small lt-muted">Paid straight to <a href={`${EX}/address/${contract}`} target="_blank" rel="noreferrer">{contract}</a>, which holds the pot. The pot goes to winners or rolls over (a rollover nobody has bought into can go back to Kibble); the {FEE}% fee goes only to Kibble&apos;s treasury.</p>
      {mine.length > 0 && <div className="lt-mine"><span className="lt-small lt-muted">Your tickets this week{canRefund ? ` (refundable until ${refundBy})` : ""}</span>{mine.map(([id, t]) => <span key={id} className="lt-pill">{pets[id]?.name ?? `#${id}`} × {t}{canRefund && <> · <button type="button" className="lt-link" onClick={() => void refund(id, Number(t))} disabled={busy}>refund</button></>}</span>)}</div>}
    </aside>
  );
}

/** The draw on its stage (design C, live): the countdown to the draw, the spin while NEAR makes the block,
    the landing on the drawn pet, then the winner and the receipt, every row recomputed in the browser. */
function Reveal({ week, pets, contract, won, wallet, refresh }: { week: LotteryWeek; pets: Record<string, LotteryPetCard>; contract: string; won?: State["won"]; wallet: ReturnType<typeof useWallet>; refresh: () => Promise<void> }) {
  const now = useNow(250);
  const d = week.drawn;
  const ids = week.entrants.map(([id]) => id);
  const wn = weekLabel(Number(BigInt(week.week)));
  // the draw time the contract fixed when the week opened: it refuses any draw before it
  const drawAt = ms(week.draw_at);
  // seen undrawn here: when the result arrives the wheel lands on it live; otherwise it opens landed
  const sawPending = useRef(!d);
  const [mode, setMode] = useState<Spin>(d ? "landed" : "idle");
  const [shown, setShown] = useState(!!d);
  const [party, setParty] = useState(0);
  useEffect(() => {
    if (!d) { setMode(now < drawAt ? "idle" : "spinning"); return; }
    if (sawPending.current) { sawPending.current = false; setMode("landing"); }
  }, [d, now >= drawAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const replay = () => { setShown(false); setMode("spinning"); setTimeout(() => setMode("landing"), 1600); };
  const onLanded = () => { setMode("landed"); setShown(true); setParty((x) => x + 1); };
  const name = d ? pets[d.pet]?.name ?? `Pet #${d.pet}` : "";
  return (
    <section className="lt-card lt-reveal" aria-labelledby="lt-reveal-h">
      <div className="lt-stage">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lt-stage__bg" src="/lottery/stage.webp" srcSet="/lottery/stage-sm.webp 720w, /lottery/stage.webp 1344w" sizes="(max-width: 900px) 100vw, 560px" alt="" width={1344} height={752} />
        <ClayWheel ids={ids} pets={pets} index={d ? d.index : null} spin={mode} onLanded={onLanded} />
        <Confetti run={party} />
      </div>
      <div className="lt-reveal__text" aria-live="polite">
        {!d ? (
          <>
            <span className="lt-eyebrow">{wn} · sales closed {utc(ms(week.closes_at))}</span>
            {now < drawAt ? (
              <>
                <h2 id="lt-reveal-h" className="lt-big">The draw happens in</h2>
                <p className="lt-count" role="timer">{clock(drawAt - now)}</p>
                <p className="lt-muted">From {utc(drawAt)}, the time the contract fixed when the week opened, anyone can ask NEAR for the draw, and Kibble&apos;s server does within minutes: the contract then picks in a separate step, a block later, and that block&apos;s randomness picks one of these {ids.length} pets, each with the same 1 in {ids.length} chance, whatever its level or tickets. The contract refuses any draw before then.</p>
              </>
            ) : (
              <>
                <h2 id="lt-reveal-h" className="lt-big">Drawing on NEAR…</h2>
                <p className="lt-muted">Waiting for the block whose randomness picks the pet. The wheel lands on it the moment the chain has it.</p>
              </>
            )}
          </>
        ) : !shown ? (
          <>
            <span className="lt-eyebrow">{wn} · drawn in block {Number(d.block).toLocaleString("en-US")}</span>
            <h2 id="lt-reveal-h" className="lt-big">And the pet is…</h2>
          </>
        ) : (
          <Winner week={week} name={name} contract={contract} won={won} wallet={wallet} refresh={refresh} onReplay={replay} />
        )}
      </div>
    </section>
  );
}
const clock = (msLeft: number) => {
  const s = Math.max(0, Math.ceil(msLeft / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (v: number) => String(v).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
};

function Winner({ week, name, contract, won, wallet, refresh, onReplay }: { week: LotteryWeek; name: string; contract: string; won?: State["won"]; wallet: ReturnType<typeof useWallet>; refresh: () => Promise<void>; onReplay: () => void }) {
  const d = week.drawn!;
  const ids = week.entrants.map(([id]) => id);
  const wn = weekLabel(Number(BigInt(week.week)));
  const [check, setCheck] = useState<null | "busy" | { ok: boolean; rows: Array<[string, boolean]> }>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimErr, setClaimErr] = useState<string | null>(null);
  const mine = won?.find((x) => x.week === week.week);
  const run = async () => {
    setCheck("busy");
    try {
      const chain = await chainView<LotteryWeek>(contract, "week", { week: week.week });
      if (!chain?.drawn) throw new Error("no draw on chain");
      const idx = await lotteryPick(chain.drawn.seed, chain.entrants.length);
      const sales = BigInt(chain.sales), fee = (sales * 1000n) / 10000n, prize = sales - fee + BigInt(chain.drawn.carry_in);
      const win = BigInt(chain.entrants.find(([id]) => id === chain.drawn!.pet)?.[1] ?? "0");
      const rows: Array<[string, boolean]> = [
        [`The block's seed picks place ${idx + 1} of ${chain.entrants.length}: ${chain.entrants[idx][0] === chain.drawn.pet ? name : `pet #${chain.entrants[idx][0]}`}`, idx === chain.drawn.index && chain.entrants[idx][0] === chain.drawn.pet],
        [`Drawn after the draw time (${utc(ms(chain.draw_at))})`, BigInt(chain.drawn.at) >= BigInt(chain.draw_at)],
        [`The fee is ${FEE}% of ${near(sales)} NEAR sold`, BigInt(chain.drawn.fee) === fee],
        [`The prize is the rest plus ${near(chain.drawn.carry_in)} NEAR rolled in`, BigInt(chain.drawn.prize) === prize],
        [win > 0n ? `Shared by ${win} winning ticket${win === 1n ? "" : "s"}` : "Nobody held the drawn pet: it all rolled over", win > 0n ? BigInt(chain.drawn.share) === prize / win : BigInt(chain.drawn.carry_out) === prize],
      ];
      setCheck({ ok: rows.every((r) => r[1]), rows });
    } catch {
      setCheck({ ok: false, rows: [["NEAR couldn't be read right now: try again", false]] });
    }
  };
  const claim = async () => {
    setClaiming(true); setClaimErr(null);
    try { await wallet.call(contract, "claim", { week: week.week }, "0", "30000000000000"); await refresh(); } catch (e) { setClaimErr(`${describeTxError(e)} The server still sends it within the hour.`); } finally { setClaiming(false); }
  };
  const winners = BigInt(d.winning_tickets);
  return (
    <>
      <span className="lt-eyebrow">{wn} · drawn {utc(ms(d.at))}</span>
      <h2 id="lt-reveal-h" className="lt-big">{winners > 0n ? `${name} wins ${wn}!` : `${name} is drawn for ${wn}`}</h2>
      <p className="lt-split">{winners > 0n ? <>{winners.toString()} ticket{winners === 1n ? "" : "s"} share <b>{near(d.prize)} NEAR</b>: <b>{near(d.share)} NEAR</b> each</> : <>Nobody held {name}: <b>{near(d.carry_out)} NEAR</b> rolled into the next pot</>}</p>
      {mine && <p className="lt-ok">You won {near(mine.amount)} NEAR on {mine.tickets} ticket{mine.tickets === "1" ? "" : "s"}. {mine.paid ? "It's in your wallet." : <>It&apos;s sent within the hour, or <button type="button" className="lt-link" onClick={() => void claim()} disabled={claiming}>claim it now</button>.</>}</p>}
      {claimErr && <p className="lt-small lt-err" role="status">{claimErr}</p>}
      <p className="lt-small lt-muted">Picked by the randomness of NEAR block <a href={`${EX}/blocks/${d.block}`} target="_blank" rel="noreferrer">{Number(d.block).toLocaleString("en-US")}</a>, made after sales closed: nobody could know it while tickets sold, and a pet&apos;s level or tickets don&apos;t change its chance. The wheel only shows the result.</p>
      <div className="lt-row-actions"><button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={onReplay}>Watch the draw again</button></div>
      <details className="lt-receipt">
        <summary>How we know</summary>
        <dl>
          <div><dt>Sales closed</dt><dd>{utc(ms(week.closes_at))}</dd></div>
          <div><dt>Drawn in block</dt><dd><a href={`${EX}/blocks/${d.block}`} target="_blank" rel="noreferrer">{Number(d.block).toLocaleString("en-US")}</a></dd></div>
          <div><dt>Block seed</dt><dd><code>{d.seed.slice(0, 10)}…{d.seed.slice(-8)}</code></dd></div>
          <div><dt>Pets in the draw</dt><dd>{ids.length}, fixed on chain when the week opened</dd></div>
          <div><dt>The pick</dt><dd><code>sha256(seed ‖ &quot;lottery&quot;)</code>, first 8 bytes, mod {ids.length} = {d.index} → {name}</dd></div>
          <div><dt>The split</dt><dd>{near(week.sales)} NEAR sold · {FEE}% fee {near(d.fee)} NEAR · {near(d.carry_in)} NEAR rolled in · {winners > 0n ? `${near(d.share)} NEAR per winning ticket` : "no winner: rolled over"}</dd></div>
        </dl>
        <button type="button" className="kb-btn kb-btn--secondary kb-btn--sm" onClick={() => void run()} disabled={check === "busy"}>{check === "busy" ? "Checking on NEAR…" : "Check it yourself on NEAR"}</button>
        {check && check !== "busy" && <ul className="lt-checks">{check.rows.map(([t, ok]) => <li key={t} className={ok ? "is-ok" : "is-bad"}>{ok ? "✓" : "✗"} {t}</li>)}</ul>}
        <p className="lt-small lt-muted">The check reads the week straight from {contract} with a public NEAR RPC and recomputes the pick in your browser. The code is <a href="https://github.com/isaacessuman/kibble/tree/main/contracts/lottery" target="_blank" rel="noreferrer">on GitHub</a>.</p>
      </details>
    </>
  );
}

function Past({ weeks, pets }: { weeks: LotteryWeek[]; pets: Record<string, LotteryPetCard> }) {
  return (
    <section className="lt-card" aria-labelledby="lt-past-h">
      <h2 id="lt-past-h" className="lt-h3">Past draws</h2>
      <ul className="lt-past">
        {weeks.map((w) => { const d = w.drawn!; const nm = pets[d.pet]?.name ?? `Pet #${d.pet}`; return (
          <li key={w.week}><span className="lt-pill">{weekLabel(Number(w.week))}</span><b>{nm}</b><span className="lt-muted">{BigInt(d.winning_tickets) > 0n ? `${d.winning_tickets} winning ticket${d.winning_tickets === "1" ? "" : "s"}, ${near(d.share)} NEAR each` : `no ticket on ${nm}: ${near(d.carry_out)} NEAR rolled over`}</span></li>
        ); })}
      </ul>
    </section>
  );
}

function Rules() {
  return (
    <section className="lt-card lt-rules" aria-labelledby="lt-rules-h">
      <h2 id="lt-rules-h" className="lt-h3">How it works</h2>
      <ol>
        <li><b>Monday 00:00 UTC</b> the week opens (Kibble&apos;s server opens it within minutes; anyone can): the contract reads every pet from the pets contract and fixes that list and the ticket price on chain.</li>
        <li><b>All week</b> buy tickets on any pet, up to 1,000 at a time and as often as you like. {POT}% of every ticket goes into the pot; {FEE}% is Kibble&apos;s fee.</li>
        <li><b>Changed your mind?</b> Hand your tickets back for the full price, with no fee, until 12 hours before the draw (Saturday 07:00 UTC with the usual hour&apos;s delay). The rollover from earlier weeks is nobody&apos;s ticket and stays in the pot.</li>
        <li><b>Saturday 18:00 UTC</b> sales close. From the draw time fixed when the week opened (an hour after the close, unless the admin set another delay before the week opened), anyone can ask for the draw, and Kibble&apos;s server does within minutes. The contract picks in a separate step a block later, so the transaction that asked can&apos;t see the pick or undo it: that block&apos;s random seed picks one pet.</li>
        <li><b>The pick is pure chance.</b> Every pet has the same chance, whatever its level and however many tickets it has: lots of tickets on a pet don&apos;t make it likelier to win, they only split its prize more ways.</li>
        <li><b>The drawn pet&apos;s tickets</b> share {POT}% of the week&apos;s sales, plus any rollover, equally per ticket. {FEE}% of every week&apos;s sales is Kibble&apos;s fee, fixed in the contract and taken at every draw. Nobody on the drawn pet: the whole prize rolls into next week&apos;s pot, with no second fee on it (rounding dust rolls over too). While no ticket has been bought for a pot that holds a rollover, Kibble can take the rollover back to its treasury; once a ticket is sold for it, it stays in the pot.</li>
        <li><b>Winners are paid</b> by Kibble&apos;s server within the hour of the draw, straight to their wallets; any winner can also claim from this page sooner.</li>
      </ol>
      <p className="lt-small lt-muted">What stops rigging: the pets and the price are fixed before any sale, and the draw uses a block made after sales close, so nobody, Kibble included, knows the result while tickets sell; the contract pays a pot that tickets were sold for only to its winners, and gives refunds only to a ticket&apos;s own buyer. The admin can change only the price and the draw delay of weeks not yet open and where the fee goes, and can take back a rollover nobody has bought into; like the other contracts, this one can still be upgraded by its full-access key. In theory a NEAR validator could skip a block to change the seed. Play only what you can lose. 18+, and only where this is legal for you.</p>
    </section>
  );
}
