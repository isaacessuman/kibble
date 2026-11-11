"use client";

import { useNameFree } from "@/lib/use-name-free";
import { useEffect, useState } from "react";
import { generateKey } from "near-kit";
import { saveSession, type GuestSession } from "@/lib/session";
import { validPetName } from "@/lib/name-rule";

/* Telegram Stars, design A (the sheet), made explicit: every Stars price and button says "Telegram
   Stars", and a Telegram-blue note says what Stars are. The sheet makes the invoice, Telegram's own
   payment sheet takes the Stars, then we wait for the shelter to deliver (the bot's webhook does it).
   An adoption's keys are made here and kept in this browser before paying, so a closed app can pick
   the new pet up next time it opens. */

export type StarsItem = { id: string; kind: "adopt" | "food" | "look"; near: number; title: string; stars: number };
type Invoice = (link: string, done: (status: "paid" | "cancelled" | "failed" | "pending") => void) => void;
type Order = { status: "open" | "paid" | "delivered" | "refunded" | "failed"; result: { pet?: string; accountId?: string; tx?: string } | null; error: string | null };

const PENDING = "kibble.stars.adopt";
type Pending = { order: string; name: string; petsKey: string; arenaKey: string; at: number };
// one entry per order: a second adoption must never overwrite the first one's keys
type Pendings = Record<string, Pending>;

const PACKS = [
  { id: "food-snack", title: "Snack", emoji: "🥣" },
  { id: "food-meal", title: "Meal", emoji: "🍲" },
  { id: "food-feast", title: "Feast", emoji: "🍱" },
];

const initData = () => window.Telegram?.WebApp?.initData ?? "";
const openInvoice = (): Invoice | null => (window.Telegram?.WebApp as unknown as { openInvoice?: Invoice } | undefined)?.openInvoice ?? null;

/** One look at the order; null when the shelter can't be reached (so nothing gets decided on it). */
async function check(order: string): Promise<Order | null> {
  try {
    const r = await fetch(`/api/stars/order?id=${encodeURIComponent(order)}`, { cache: "no-store" });
    return r.ok ? ((await r.json().catch(() => null)) as Order | null) : null;
  } catch { return null; }
}

async function waitFor(order: string, ms = 90_000): Promise<Order> {
  const end = Date.now() + ms;
  for (;;) {
    const o = await check(order);
    if (o && (o.status === "delivered" || o.status === "refunded" || o.status === "failed")) return o;
    if (Date.now() > end) return o ?? { status: "paid", result: null, error: null };
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function pendings(): Pendings {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING) ?? "null") as Pending | Pendings | null;
    if (!raw || typeof raw !== "object") return {};
    // older builds kept a single adoption here: lift it into the map
    const one = raw as Pending;
    if (typeof one.order === "string" && typeof one.petsKey === "string") return one.order ? { [one.order]: one } : {};
    return raw as Pendings;
  } catch { return {}; }
}

function store(all: Pendings) {
  try {
    if (Object.keys(all).length) localStorage.setItem(PENDING, JSON.stringify(all));
    else localStorage.removeItem(PENDING);
  } catch { /* private mode: the keys live only as long as this screen */ }
}

const keep = (p: Pending) => store({ ...pendings(), [p.order]: p });
const drop = (order: string) => { const all = pendings(); delete all[order]; store(all); };

function session(p: Pending, o: Order): GuestSession | null {
  if (!o.result?.pet || !o.result.accountId) return null;
  return { accountId: o.result.accountId, petId: o.result.pet, petName: p.name, petsKey: p.petsKey, arenaKey: p.arenaKey, createdAt: Date.now() };
}

/** Stars adoptions paid while the app was closed: finish every one now (the last one delivered becomes the active pet;
    saveSession keeps the earlier ones in the archive). */
export async function resumeAdoption(): Promise<GuestSession | null> {
  let last: GuestSession | null = null;
  for (const p of Object.values(pendings())) {
    const o = await check(p.order);
    if (!o) continue; // shelter unreachable: try again next time
    if (o.status === "open" && Date.now() - p.at > 2 * 3_600_000) { drop(p.order); continue; }
    if (o.status === "refunded" || o.status === "failed") { drop(p.order); continue; }
    const s = o.status === "delivered" ? session(p, o) : null;
    if (s) { saveSession(s); drop(p.order); last = s; }
  }
  return last;
}

function StarsNote() {
  return (
    <div className="tgs-note">
      <span className="tgs-note__logo" aria-hidden>✈</span>
      <span><b>Telegram Stars</b> are Telegram&apos;s own in-app currency. You pay in Stars; we pay the NEAR on chain. A new pet gets its own NEAR account, made for you, with the keys on your phone. If you are short on Stars, Telegram sells them in the same step.</span>
    </div>
  );
}

export function StarsSheet(props: {
  mode: "feed" | "adopt";
  pet?: { id: string; name: string };
  items: StarsItem[];
  gifts: boolean;
  onClose: () => void;
  onAdopted?: (s: GuestSession) => void;
  onFed?: () => void;
}) {
  const { mode, pet, items, gifts, onClose } = props;
  const price = (id: string) => items.find((i) => i.id === id);
  const [pack, setPack] = useState("food-meal");
  const [pay, setPay] = useState<"stars" | "other">(mode === "feed" && !gifts ? "other" : "stars");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [busy, onClose]);

  const chosen = mode === "adopt" ? price("adopt") : price(pack);
  const nameFree = useNameFree(mode === "adopt" ? name : "");
  const nameOk = validPetName(name.trim()) && nameFree !== false;

  const payStars = async () => {
    const invoice = openInvoice();
    if (!invoice) { setError("Open Kibble from @PlayKibbleBot in Telegram to pay with Telegram Stars."); return; }
    setError(null);
    setBusy("Opening Telegram's payment sheet…");
    try {
      let body: Record<string, unknown> = { initData: initData(), product: chosen?.id, pet: pet?.id };
      let pending: Pending | null = null;
      if (mode === "adopt") {
        const petsPair = generateKey();
        const arenaPair = generateKey();
        const nick = `${name.trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 14) || "pet"}-${Math.random().toString(36).slice(2, 7)}`;
        body = { ...body, nick, name: name.trim(), petsKey: String(petsPair.publicKey), arenaKey: String(arenaPair.publicKey) };
        pending = { order: "", name: name.trim(), petsKey: petsPair.secretKey, arenaKey: arenaPair.secretKey, at: Date.now() };
      }
      const r = await fetch("/api/stars/invoice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { order?: string; link?: string; error?: string };
      if (!r.ok || !j.order || !j.link) throw new Error(j.error ?? "Couldn't start the payment");
      if (pending) keep({ ...pending, order: j.order });
      const status = await new Promise<string>((res) => invoice(j.link!, res));
      // "pending" means Telegram is still taking the Stars, and a "cancelled" can race a payment that went
      // through: the keys stay until we know the order really is unpaid, or the pet would be born without them
      if (status === "failed") {
        if (pending) drop(j.order);
        setError("Telegram couldn't take the payment. Nothing was charged.");
        return;
      }
      if (status === "cancelled") {
        const o = await check(j.order);
        if (o?.status === "open") {
          if (pending) drop(j.order);
          return;
        }
        if (!o) return; // can't tell yet: resumeAdoption settles it next time the app opens
      }
      setBusy(mode === "adopt" ? "Paid. Your pet is being born on NEAR…" : `Paid. Filling ${pet?.name}'s bowl…`);
      const o = await waitFor(j.order);
      if (o.status === "open") {
        setDone(mode === "adopt" ? "Telegram is still confirming the payment. If it goes through, your pet appears here when you reopen Kibble." : "Telegram is still confirming the payment. If it goes through, the bot will message you when the food lands.");
      } else if (o.status === "delivered") {
        setTx(o.result?.tx ?? null);
        if (mode === "adopt" && pending) {
          const s = session({ ...pending, order: j.order }, o);
          if (s) { saveSession(s); drop(j.order); props.onAdopted?.(s); }
          setDone(`${pending.name} is home. Pet #${o.result?.pet} is yours.`);
        } else {
          props.onFed?.();
          setDone(`${pet?.name} has been fed. Thank you.`);
        }
      } else if (o.status === "refunded" || o.status === "failed") {
        if (pending) drop(j.order);
        setError(`That didn't work${o.error ? ` (${o.error})` : ""}. Your Telegram Stars were refunded.`);
      } else {
        setDone(mode === "adopt" ? "Paid. Your pet is still on its way: the bot will message you when it arrives, and it appears here when you reopen Kibble." : "Paid. The food is on its way; the bot will message you when it lands.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="tgs" role="dialog" aria-modal="true" aria-label={mode === "adopt" ? "Adopt a pet" : `Feed ${pet?.name}`}>
      <button className="tgs-dim" aria-label="Close" onClick={() => !busy && onClose()} />
      <div className="tgs-sheet">
        <span className="tgs-grab" aria-hidden />
        {done ? (
          <>
            <h2>{mode === "adopt" ? "🎉 It's a pet!" : "🍲 Fed!"}</h2>
            <p className="tgs-soft">{done}</p>
            {tx && <a className="tgs-proof" href={`https://nearblocks.io/txns/${tx}`} target="_blank" rel="noreferrer">Delivered on NEAR · view transaction ↗</a>}
            <button className="tgs-pay" onClick={onClose}>{mode === "adopt" ? "Meet your pet" : "Done"}</button>
          </>
        ) : mode === "adopt" ? (
          <>
            <h2>Adopt a pet</h2>
            <p className="tgs-soft">Yours on NEAR, with its first bowl. It writes to you here every morning.</p>
            <label className="tgs-field">
              <span>Name</span>
              <input value={name} maxLength={24} placeholder="Give it a name" onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            {nameFree === false && <p className="tgs-soft">Another pet already has that name: pick a different one.</p>}
            <div className="tgs-switch" role="radiogroup" aria-label="Pay with">
              <button role="radio" aria-checked={pay === "stars"} className={pay === "stars" ? "on" : ""} onClick={() => setPay("stars")}>⭐ Telegram Stars</button>
              <button role="radio" aria-checked={pay === "other"} className={pay === "other" ? "on" : ""} onClick={() => setPay("other")}>Wallet or code</button>
            </div>
            {pay === "stars" ? (
              <>
                <StarsNote />
                <button className="tgs-pay" disabled={!nameOk || !chosen || Boolean(busy)} onClick={payStars}>
                  {busy ?? (chosen ? `Adopt for ${chosen.stars} Telegram Stars ⭐` : "Loading the price…")}
                </button>
              </>
            ) : (
              <a className="tgs-pay tgs-pay--free" href="/adopt">Adopt with a NEAR wallet or an adoption code</a>
            )}
          </>
        ) : (
          <>
            <h2>Feed {pet?.name}</h2>
            <div className="tgs-packs" role="radiogroup" aria-label="How much food">
              {PACKS.map((p) => {
                const it = price(p.id);
                return (
                  <button key={p.id} role="radio" aria-checked={pack === p.id} className={pack === p.id ? "on" : ""} onClick={() => setPack(p.id)}>
                    <span aria-hidden>{p.emoji}</span><b>{p.title}</b>
                    <small>{it ? `${it.near} Ⓝ` : ""}</small>
                    {gifts && it && <em>{it.stars} ⭐</em>}
                  </button>
                );
              })}
            </div>
            <div className="tgs-switch" role="radiogroup" aria-label="Pay with">
              <button role="radio" aria-checked={pay === "stars"} className={pay === "stars" ? "on" : ""} disabled={!gifts} onClick={() => setPay("stars")}>⭐ Telegram Stars{gifts ? "" : " · soon"}</button>
              <button role="radio" aria-checked={pay === "other"} className={pay === "other" ? "on" : ""} onClick={() => setPay("other")}>Ⓝ NEAR wallet</button>
            </div>
            {pay === "stars" ? (
              <>
                <StarsNote />
                <button className="tgs-pay" disabled={!chosen || Boolean(busy)} onClick={payStars}>
                  {busy ?? (chosen ? `Pay ${chosen.stars} Telegram Stars ⭐` : "Loading the price…")}
                </button>
                <p className="tgs-fine">Food bought with Stars is locked in the bowl for 30 days: your pet eats it, nobody can withdraw it.</p>
              </>
            ) : (
              <a className="tgs-pay tgs-pay--near" href={`/pet/${pet?.id}?feed=1`}>Feed with NEAR</a>
            )}
          </>
        )}
        {error && <p className="tgs-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
