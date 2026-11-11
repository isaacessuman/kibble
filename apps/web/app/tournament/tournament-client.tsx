"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { loadSession } from "@/lib/session";
import { useWallet } from "@/lib/wallet";
import type { TPet } from "@/lib/tournament-page";

/** "in 13 h", counted in the browser (rendered after mount, so the server's clock never disagrees). */
export function Countdown({ to }: { to: number }) {
  const router = useRouter();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // at the start the page turns into the live view by itself (then every 20 s while it says "starting")
  const started = now !== null && now >= to;
  useEffect(() => {
    if (!started) return;
    router.refresh();
    const t = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(t);
  }, [started, router]);
  if (now === null) return null;
  const s = Math.max(0, to - now) / 1000;
  const d = Math.floor(s / 86_400), h = Math.floor((s % 86_400) / 3600), m = Math.floor((s % 3600) / 60);
  return <>{s <= 0 ? "starting" : d ? `in ${d} d ${h} h` : h ? `in ${h} h ${m} min` : `in ${m} min`}</>;
}

/** On Sunday the page reads itself again every so often, so the board fills in without a reload. */
export function LiveRefresh({ every }: { every: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, every);
    return () => clearInterval(t);
  }, [router, every]);
  return null;
}

type Owned = { id: string; name: string };

/** Your pet this Sunday (design 4's card): whether it's in, its seat and its price, and the switch to
    sit out the next field (a season's field is fixed until the season ends, so that switch counts later). */
export function YourPet({ seats, prices, marketId, pets, season }: { seats: string[]; prices: Record<string, number> | null; marketId: string | null; pets: Record<string, TPet>; season: string | null }) {
  const wallet = useWallet();
  const [mine, setMine] = useState<Owned[]>([]);
  const [pick, setPick] = useState<string | null>(null);
  const [comp, setComp] = useState<{ out: boolean; inSeason: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const guest = loadSession()?.petId ?? null;
    const load = wallet.account
      ? fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d: { pets?: Owned[] }) => d.pets ?? []).catch(() => [] as Owned[])
      : Promise.resolve([] as Owned[]);
    load.then((list) => {
      const all = [...(guest ? [{ id: guest, name: pets[guest]?.name ?? `Pet #${guest}` }] : []), ...list.filter((p) => p.id !== guest)];
      // pets in the field first
      all.sort((a, b) => Number(seats.includes(b.id)) - Number(seats.includes(a.id)));
      setMine(all);
      setPick((p) => (p && all.some((x) => x.id === p) ? p : all[0]?.id ?? null));
    });
  }, [wallet.account, seats, pets]);

  useEffect(() => {
    if (!pick) return;
    setComp(null);
    setMsg(null);
    fetch(`/api/pet/${pick}/compete`, { cache: "no-store" }).then((r) => r.json()).then((d: { out: boolean; inSeason?: boolean }) => setComp({ out: d.out, inSeason: !!d.inSeason })).catch(() => undefined);
  }, [pick]);

  if (!pick) return null;
  const me = mine.find((p) => p.id === pick)!;
  const p = pets[pick];
  const seat = seats.indexOf(pick) + 1;
  const name = p?.name ?? me.name;

  const toggle = async () => {
    if (!comp || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const cached = cachedToken(pick);
      const tok = cached?.kind === "owner" ? cached.token : (await guestOwnerToken(pick).catch(() => null)) ?? (wallet.account ? await walletOwnerToken(wallet.account, wallet.signMessage) : null);
      if (!tok) throw new Error(`Only ${name}'s owner can change this. Connect the wallet that owns it.`);
      const r = await fetch(`/api/pet/${pick}/compete`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify({ out: !comp.out }) });
      const d = (await r.json()) as { out?: boolean; inSeason?: boolean; error?: string };
      if (d.out === undefined) throw new Error(d.error ?? "That didn't work. Try again.");
      setComp({ out: d.out, inSeason: !!d.inSeason });
      setMsg(d.out ? `${name} sits out from the next season's field. A field already picked keeps its pets.` : `${name} is back in from the next season's field.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tn2-you" aria-label="Your pet this Sunday">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="tn2-you__pet" src={p?.art ?? "/brand/mark@2x.webp"} alt="" />
      <div className="tn2-you__body">
        <span className="tn2-you__tag">Your pet this Sunday</span>
        <h2 className="tn2-you__name">{name}</h2>
        {seat ? (
          <p className="tn2-you__line">is in · seat <b>{seat} of {seats.length}</b>{prices?.[pick] !== undefined && <> · Kibble Odds <b>{Math.max(1, Math.round(prices[pick] / 10_000))}%</b></>}</p>
        ) : (
          <p className="tn2-you__line">isn&apos;t in this week&apos;s field. {season ? `${season}'s field was fixed when the season opened; the next one is picked from the highest-level pets not opted out.` : "The field is the eight highest-level pets that are awake, duel wins breaking ties."}</p>
        )}
        <div className="tn2-you__row">
          {seat > 0 && <a href="#board" className="kb-btn kb-btn--primary">See the bracket · Sunday 10:00 UTC</a>}
          {seat > 0 && marketId && <span className="tn2-fine">You can&apos;t bet on a field your pet is in.</span>}
          {comp && (comp.inSeason ? (
            <span className="tn2-fine">{name} is in {season ?? "this season"}&apos;s field, so it plays every Sunday until the season ends.</span>
          ) : (
            <button type="button" className="tn2-you__out" onClick={toggle} disabled={busy}>{busy ? "Saving…" : comp.out ? "Play from the next season" : "Sit out the next season"}</button>
          ))}
        </div>
        {mine.length > 1 && (
          <div className="tn2-you__pick">
            {mine.map((x) => <button key={x.id} type="button" className={`chip ${x.id === pick ? "chip--on" : ""}`} onClick={() => setPick(x.id)}>{pets[x.id]?.name ?? x.name}</button>)}
          </div>
        )}
        {msg && <p className="tn2-fine" role="status">{msg}</p>}
      </div>
    </section>
  );
}
