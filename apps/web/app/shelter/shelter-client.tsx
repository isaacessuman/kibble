"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Strip } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { useWallet, describeTxError } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";

/* The shelter, "Rescue Home": a clay room of cots at night. Each pet waiting sleeps on a cot; "Take it
   home" opens one sheet with what it keeps and the exact food, one signature; it wakes up on its own page
   (/pet/ID?home=1). Visitors without a wallet still see how a pet ends up here, the ghosts on the lawn
   tonight, and can go and feed one. */

const SHELTER_DAYS = 14; // contracts/pets ABANDON_DAYS
const GHOST_DAYS = 7; // lib/pets GHOST_DAYS

/** yoctoNEAR as NEAR, up to 4 decimals. */
function nearStr(yocto: bigint | string): string {
  const y = BigInt(yocto);
  const whole = y / 10n ** 24n;
  const frac = (y % 10n ** 24n).toString().padStart(24, "0").slice(0, 4).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
/** The owner's account as a short name: the part before the first dot. */
const shortOwner = (o: string) => (o ? o.split(".")[0] : "a guest");
const dayWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

export function ShelterClient({ pets, down, minFood, feeBps, ghosts }: { pets: Pet[]; down: boolean; minFood: string | null; feeBps: number; ghosts: Pet[] }) {
  const wallet = useWallet();
  const [sheet, setSheet] = useState<Pet | null>(null);
  const [notHere, setNotHere] = useState(false);
  // /shelter?take=ID (a sleeping pet's page): open its sheet once the list is known; a pet not on a cot (fed
  // since, or still in a duel, a job or a market) is said so
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("take");
    if (!id) return;
    const p = pets.find((x) => x.id === id && BigInt(x.locked ?? "0") === 0n);
    if (p) setSheet(p); else setNotHere(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const n = pets.length;
  const food = minFood ? nearStr(minFood) : null;

  return (
    <main className="sh">
      <section className="sh-hero wrap">
        <div className="sh-hero__text">
          <span className="label" style={{ color: "var(--lilac)" }}>The shelter</span>
          <h1 className="display-xl">{down ? "The shelter isn't answering" : n === 0 ? "Everyone is home tonight" : n === 1 ? "One pet is waiting" : `${n} pets are waiting`}</h1>
          <p className="body-lg muted">
            {down
              ? "The chain didn't answer just now, so we can't see who is here. Try again in a moment."
              : <>A pet comes here after two weeks asleep with an empty bowl and nobody touching it. Bring {food ? `${food} NEAR` : "a little NEAR"} of food and take one home: it wakes up yours, and keeps its diary, its level and its looks. What its old owner told it stays private to them.</>}
          </p>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            {n > 0 && <Button href="#cots">See who is waiting</Button>}
            <Button href="/town" variant={n > 0 ? "secondary" : "primary"}>Visit the town</Button>
            <Button href="/adopt" variant="secondary">Adopt a new pet</Button>
          </div>
        </div>
        <div className="sh-room" role="img" aria-label={n === 0 ? "A shelter room at night, four empty cots" : `A shelter room at night, ${n} ${n === 1 ? "pet" : "pets"} asleep on cots`}>
          {/* the first four waiting sleep on the hero's cots */}
          {pets.slice(0, 4).map((p, k) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.id} className={`sh-room__pet sh-room__pet--${k}`} src={roomArt({ ...p, mood: "asleep" })} alt="" />
          ))}
        </div>
      </section>

      {notHere && <div className="wrap"><Strip tone="chain">That pet isn&apos;t on a cot right now: it was fed since, or it&apos;s still in a duel, a job or an open market. Its page says which.</Strip></div>}
      {!down && (
        <ol className="sh-steps wrap" aria-label="How a pet ends up here">
          <li><b>🥣</b><span><strong>The bowl runs empty</strong> and the pet falls asleep. It dreams one line a day.</span></li>
          <li><b>👻</b><span><strong>Day {GHOST_DAYS}</strong>: it fades to a ghost on its own page. One feed by anyone brings it back to its owner.</span></li>
          <li><b>🏠</b><span><strong>Day {SHELTER_DAYS}</strong>: the shelter. Anyone may take it home for its food. A pet with savings or a used Base pocket never comes here.</span></li>
        </ol>
      )}

      {n > 0 && (
        <section className="wrap stack" id="cots" style={{ gap: 14, scrollMarginTop: 80 }}>
          <div className="sh-head"><h2 className="display-md">On the cots tonight</h2><span className="small muted">{n} waiting · the food goes into the pet&apos;s bowl, {feeBps / 100}% to Kibble</span></div>
          <div className="sh-cots">
            {pets.map((p) => {
              const busyLocked = BigInt(p.locked ?? "0") > 0n;
              const mine = !!wallet.account && wallet.account === p.owner;
              return (
                <article key={p.id} className="sh-cot">
                  <a className="sh-cot__room" href={`/pet/${p.id}`} aria-label={`${p.name}'s page`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={roomArt({ ...p, mood: "asleep" })} alt="" loading="lazy" />
                    <span className="sh-cot__tag">Untouched {dayWord(p.quietDays ?? SHELTER_DAYS)}</span>
                  </a>
                  <div className="sh-cot__body">
                    <div className="sh-cot__top"><b>{p.name}</b><span className="small muted">Level {p.level} · {p.species}</span></div>
                    <span className="small muted">{p.personality}{p.trait ? ` · ${p.trait}` : ""} · left by {shortOwner(p.owner)} · {p.duelWins ?? 0} {p.duelWins === 1 ? "duel" : "duels"} won</span>
                    <span className="small sh-cot__keeps">Keeps its diary, level and looks</span>
                    {busyLocked
                      ? <span className="small sh-cot__why">Still in a duel or a job: it can&apos;t leave until that settles</span>
                      : mine
                      ? <Button href={`/pet/${p.id}?feed=1`} variant="secondary" className="sh-cot__go">Yours: feed it to keep it</Button>
                      : <Button onClick={() => setSheet(p)} className="sh-cot__go">{food ? `Take ${p.name} home · ${food} NEAR` : `Take ${p.name} home`}</Button>}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {!down && (
        <section className="wrap sh-ghosts" aria-label="Ghosts: asleep a week or more">
          <div className="sh-head"><h2 className="display-md">Ghosts: asleep a week or more</h2><span className="small muted">{ghosts.length === 0 ? "none today" : `${ghosts.length} ${ghosts.length === 1 ? "pet has" : "pets have"} been asleep a week or more`}</span></div>
          {ghosts.length === 0
            ? <p className="body muted" style={{ margin: 0 }}>No pet is on its way here. A pet asleep for a week fades to a ghost; it shows up here on day {SHELTER_DAYS} unless someone feeds it first.</p>
            : (
              <div className="sh-ghostrow">
                {ghosts.map((p) => (
                  <a key={p.id} href={`/pet/${p.id}?feed=1`} className="sh-ghost">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={roomArt({ ...p, mood: "asleep" })} alt="" />
                    <span><b>{p.name}</b><small>quiet {dayWord(p.quietDays ?? GHOST_DAYS)} · {Math.max(0, SHELTER_DAYS - (p.quietDays ?? 0))} to go</small></span>
                    <span className="sh-ghost__go">Feed it</span>
                  </a>
                ))}
              </div>
            )}
        </section>
      )}

      {sheet && <TakeHome pet={sheet} minFood={minFood} feeBps={feeBps} onClose={() => setSheet(null)} />}
    </main>
  );
}

/** Taking a pet home: what it keeps, the exact food (the contract's minimum, 2% of it to Kibble), one
    signature. The pet then wakes up on its own page. */
function TakeHome({ pet, minFood, feeBps, onClose }: { pet: Pet; minFood: string | null; feeBps: number; onClose: () => void }) {
  const wallet = useWallet();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const food = minFood ? BigInt(minFood) : null;
  const fee = food !== null ? (food * BigInt(feeBps)) / 10_000n : null;
  // a wallet's first meal for a pet also sets aside 0.001 NEAR for the feeder's record (pets contract, FEEDER_STORAGE)
  const RECORD = 10n ** 21n;

  const take = async () => {
    setErr(null);
    if (!wallet.account) { await wallet.connect().catch(() => undefined); return; }
    if (food === null) return;
    setBusy(true);
    try {
      await wallet.call(PETS, "adopt_abandoned", { pet_id: pet.id }, food.toString(), "60000000000000");
      router.push(`/pet/${pet.id}?home=1`);
    } catch (e) {
      setErr(describeTxError(e, "The adoption did not go through"));
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="sh-sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }} aria-labelledby="sh-sheet-title">
      <div className="sh-sheet__in">
        <button type="button" className="sh-sheet__x" onClick={() => ref.current?.close()} aria-label="Close">✕</button>
        <div className="sh-sheet__cot">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={roomArt({ ...pet, mood: "asleep" })} alt="" />
        </div>
        <h2 id="sh-sheet-title" className="display-md">Take {pet.name} home</h2>
        <ul className="sh-facts">
          <li><b>🐾</b><span>{pet.species}, level {pet.level}, {pet.duelWins ?? 0} {pet.duelWins === 1 ? "duel" : "duels"} won</span></li>
          <li><b>💤</b><span>Untouched {dayWord(pet.quietDays ?? SHELTER_DAYS)}, left by {shortOwner(pet.owner)}</span></li>
          <li><b>📖</b><span>Keeps its diary, level and looks</span></li>
          <li><b>☀️</b><span>Wakes up the moment the food lands; its old owner can&apos;t take it back</span></li>
        </ul>
        <dl className="sh-bill">
          <div><dt>Food into {pet.name}&apos;s bowl</dt><dd>{food !== null && fee !== null ? `about ${nearStr(food - fee - RECORD)} NEAR` : "…"}</dd></div>
          <div className="sh-bill__sub"><dt>Kibble&apos;s feed fee ({feeBps / 100}%) and the 0.001 NEAR feeder record</dt><dd>{fee !== null ? `${nearStr(fee + RECORD)} NEAR` : "…"}</dd></div>
          <div className="sh-bill__total"><dt>Total, one signature</dt><dd>{food !== null ? `${nearStr(food)} NEAR` : "…"}</dd></div>
        </dl>
        {err && <Strip tone="warn">{err}</Strip>}
        <Button size="lg" onClick={take} disabled={busy || (!!wallet.account && food === null)}>
          {busy ? "Confirm in your wallet" : !wallet.account ? "Connect a wallet to take it home" : food !== null ? `Bring ${pet.name} home · ${nearStr(food)} NEAR` : "Reading the food…"}
        </Button>
        {!wallet.account && <p className="small muted" style={{ margin: 0, textAlign: "center" }}>Taking a pet home needs a NEAR wallet: the food is paid from it. A guest account can&apos;t, yet.</p>}
      </div>
    </dialog>
  );
}
