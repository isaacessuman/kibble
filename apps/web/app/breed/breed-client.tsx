"use client";

import { useNameFree } from "@/lib/use-name-free";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Strip } from "@/components/kibble";
import { roomArt, roomOf, namePool, type Pet } from "@/lib/pets";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { Near } from "near-kit";
import { PETS, guestCall } from "@/lib/guest-sign";
import { loadSession } from "@/lib/session";

/* The nursery, "Nursery Garden" (Isaac, 1 Nov). A garden hero with the latest birth's parents on its
   cushions; pets open to breeding, each in its own clay room; one pairing sheet with the real odds and
   the exact fee; your listings; and a practice pairing for anyone without a wallet. The contract rolls
   the pup and mints it to the proposer; the app then opens its birth on the pup's page (?born=1). */

export type Stud = { pet: Pet; fee: string };
export type Birth = { child: Pet; a: Pet | null; b: Pet | null } | null;
type Fees = { mint_fee: string; min_food: string };
type Mine = Pet & { guest: boolean };

const SPECIES = ["pup", "cat", "frog", "owl", "bot", "blob"] as const;
const MIN_STUD_FEE = 1_000_000_000_000_000_000_000n; // the contract asks at least 0.001 NEAR
const BREED_FEE_BPS = 1_000n; // 10% of the fee to Kibble (contracts/pets BREED_FEE_BPS)
const REST_MS = 2 * 24 * 3_600_000; // both parents rest two days (BREED_COOLDOWN)
const view = <T,>(method: string, args: Record<string, unknown>) => new Near({ network: "mainnet" }).view(PETS, method, args) as Promise<T>;

/** yoctoNEAR as NEAR, up to 6 decimals (0.0015 stays 0.0015; the contract's fees are in thousandths). */
function nearStr(yocto: bigint | string): string {
  const y = BigInt(yocto);
  const whole = y / 10n ** 24n;
  const frac = (y % 10n ** 24n).toString().padStart(24, "0").slice(0, 6).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
/** Time left of a parent's rest after a birth, in words; null when it is rested. */
function restLeft(p: Pet, now: number): string | null {
  if (!p.lastBredAt) return null;
  const ms = p.lastBredAt / 1e6 + REST_MS - now;
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  if (h >= 24) return `${Math.floor(h / 24)} d ${h % 24} h`;
  return h >= 1 ? `${h} h` : `${Math.max(1, Math.round(ms / 60_000))} min`;
}
/** Why `p` can't breed with `stud` right now, in plain words; null when it can. */
function whyNot(p: Mine, stud: Pet | null, now: number): string | null {
  if (p.guest) return "A guest pet breeds once you link a wallet to it (on its page)";
  if (p.level < 2) return `Breeds from level 2 (it's level ${p.level})`;
  if (p.mood === "asleep") return "Asleep: feed it first";
  const r = restLeft(p, now);
  if (r) return `Resting after a birth, ready in ${r}`;
  if (stud && stud.owner && stud.owner === p.owner) return `Same owner as ${stud.name}: a pet breeds with another owner's pet`;
  return null;
}
/** The pup's odds for a pair, as the contract rolls them (contracts/pets pet.rs from_parents). */
function oddsFor(a: { species: string; trait?: string | null }, b: { species: string; trait?: string | null }) {
  const her = (t?: string | null) => !!t && t !== "comet";
  const traits = Number(her(a.trait)) + Number(her(b.trait));
  return {
    species: a.species === b.species ? [[a.species, 100]] : [[a.species, 50], [b.species, 50]],
    trait: traits === 2 ? 50 : traits === 1 ? 25 : 5,
  } as { species: [string, number][]; trait: number };
}
/** A story cut at a word, not mid-word. */
function clip(s: string, n: number) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), n - 20)).replace(/[,.;:\s]+$/, "")}…`;
}

export function BreedClient({ studs, latest }: { studs: Stud[]; latest: Birth }) {
  const wallet = useWallet();
  const router = useRouter();
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [cfg, setCfg] = useState<Fees | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // listings changed here show at once, before the cached rack catches up
  const [mineFees, setMineFees] = useState<Record<string, string | null>>({});
  const [species, setSpecies] = useState<string>("all");
  const [readyOnly, setReadyOnly] = useState(false);
  const [sheet, setSheet] = useState<Stud | null>(null);

  // the fees, read again after a moment if the first read fails (the bill waits on them)
  useEffect(() => {
    setNow(Date.now());
    const read = (tries: number) => view<Fees>("get_config", {}).then(setCfg).catch(() => { if (tries > 0) setTimeout(() => read(tries - 1), 2500); });
    read(4);
  }, []);

  const loadMine = async () => {
    const s = loadSession();
    const lists = await Promise.all([
      wallet.account ? fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`, { cache: "no-store" }).then((r) => r.json()).then((d) => ((d.pets ?? []) as Pet[]).map((p) => ({ ...p, guest: false }))).catch(() => [] as Mine[]) : Promise.resolve([] as Mine[]),
      s && s.accountId !== wallet.account ? fetch(`/api/pets/of?account=${encodeURIComponent(s.accountId)}`, { cache: "no-store" }).then((r) => r.json()).then((d) => ((d.pets ?? []) as Pet[]).map((p) => ({ ...p, guest: true }))).catch(() => [] as Mine[]) : Promise.resolve([] as Mine[]),
    ]);
    setMine(lists.flat());
  };
  useEffect(() => { if (wallet.ready) void loadMine(); }, [wallet.account, wallet.ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // the rack, with this visitor's own listing changes laid over it
  const rack = useMemo(() => {
    const base = studs.filter((s) => !(s.pet.id in mineFees) || mineFees[s.pet.id] !== null).map((s) => (s.pet.id in mineFees ? { ...s, fee: mineFees[s.pet.id]! } : s));
    for (const [id, fee] of Object.entries(mineFees)) if (fee && !base.some((s) => s.pet.id === id)) { const p = mine?.find((m) => m.id === id); if (p) base.push({ pet: p, fee }); }
    return base;
  }, [studs, mineFees, mine]);
  // /breed?pair=ID (a pet's Family card): open the sheet for that pet once the rack is known
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("pair");
    const s = id ? rack.find((x) => x.pet.id === id) : null;
    if (s) setSheet(s);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = SPECIES.filter((k) => rack.some((s) => s.pet.species === k));
  const shown = rack
    .filter((s) => species === "all" || s.pet.species === species)
    .filter((s) => !readyOnly || (s.pet.mood !== "asleep" && !restLeft(s.pet, now)))
    .sort((a, b) => (BigInt(a.fee) < BigInt(b.fee) ? -1 : BigInt(a.fee) > BigInt(b.fee) ? 1 : 0));
  const myIds = new Set((mine ?? []).map((p) => p.id));

  return (
    <main className="br">
      <section className="br-hero wrap">
        <div className="br-hero__text">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>The nursery</span>
          <h1 className="display-xl">Breed a <em>pup</em></h1>
          <p className="body-lg muted">Pair your pet with another owner&apos;s, pay their fee, and a new pet is born on NEAR with something of both. Breeding has no gender: any two rested pets of level 2 or more, with different owners.</p>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <Button href="#partners">Find a partner</Button>
            <Button href="#listing" variant="secondary">List your pet</Button>
          </div>
        </div>
        <div className="br-garden" role="img" aria-label={latest?.a && latest?.b ? `${latest.a.name} and ${latest.b.name} on two cushions, an egg between them` : "Two cushions in a garden, an egg between them"}>
          {/* the latest birth's parents sit on the cushions; before any birth, two pets of the rack */}
          {[latest?.a ?? rack[0]?.pet ?? null, latest?.b ?? rack[1]?.pet ?? null].map((p, k) => p && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={k} className={`br-garden__pet br-garden__pet--${k ? "r" : "l"}`} src={roomArt({ ...p, mood: "content" })} alt="" />
          ))}
        </div>
      </section>

      <ol className="br-steps wrap" aria-label="How it works">
        <li><b>1</b><span><strong>Pick a partner</strong> from pets open to breeding</span></li>
        <li><b>2</b><span><strong>Choose your pet</strong> and name the pup</span></li>
        <li><b>3</b><span><strong>Meet the pup</strong>, minted to you on NEAR</span></li>
      </ol>

      {error && <div className="wrap"><Strip tone="warn">{error}</Strip></div>}

      {latest && (
        <section className="wrap br-latest" aria-label="Latest birth">
          <div className="br-latest__head"><span className="title">Latest birth</span><span className="small muted">pet #{latest.child.id}</span></div>
          <div className="br-latest__row">
            <a className="br-latest__pup" href={`/pet/${latest.child.id}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={roomArt({ ...latest.child, mood: "content" })} alt="" />
              <span><b>{latest.child.name}</b><small>{latest.child.species} · {latest.child.personality}{latest.child.trait ? ` · ${latest.child.trait}` : ""}</small></span>
            </a>
            <div className="br-latest__parents">
              <span className="small muted">Parents</span>
              <div className="row" style={{ gap: 12 }}>
                {[latest.a, latest.b].map((p, k) => p ? (
                  <a key={k} href={`/pet/${p.id}`} className="br-mini">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={roomArt({ ...p, mood: "content" })} alt="" />
                    <span>{p.name}</span>
                  </a>
                ) : <span key={k} className="br-mini"><span className="br-mini__blank" /><span>#{latest.child.parents?.[k] ?? "?"}</span></span>)}
              </div>
            </div>
            {latest.child.memory && <p className="small muted br-latest__story">&ldquo;{clip(latest.child.memory, 160)}&rdquo;</p>}
          </div>
        </section>
      )}

      <section className="wrap stack" id="partners" style={{ gap: 14, scrollMarginTop: 80 }}>
        <div className="br-head">
          <h2 className="display-md">Open to breeding</h2>
          <span className="small muted">{rack.length} {rack.length === 1 ? "pet" : "pets"} · 90% of each fee goes into its bowl</span>
        </div>
        {rack.length > 1 && (
          <div className="br-filters" role="group" aria-label="Filter">
            {["all", ...kinds].map((k) => <button key={k} type="button" className={`chip ${species === k ? "chip--on" : ""}`} aria-pressed={species === k} onClick={() => setSpecies(k)}>{k === "all" ? "All" : k.charAt(0).toUpperCase() + k.slice(1)}</button>)}
            <button type="button" className={`chip ${readyOnly ? "chip--on" : ""}`} aria-pressed={readyOnly} onClick={() => setReadyOnly((v) => !v)}>Ready now</button>
          </div>
        )}
        {rack.length === 0 && <p className="body muted" style={{ margin: 0 }}>No pet is open to breeding yet. Be the first: list one of yours below, and 90% of every fee lands in its bowl.</p>}
        <div className="br-rack">
          {shown.map((s) => {
            const p = s.pet;
            const own = myIds.has(p.id);
            const rest = restLeft(p, now);
            const status = own ? "Yours" : p.mood === "asleep" ? "Asleep" : rest ? `Resting · ${rest}` : "Ready";
            const can = !own && p.mood !== "asleep" && !rest;
            return (
              <article key={p.id} className="br-stud" data-ready={can}>
                <a className="br-stud__room" href={`/pet/${p.id}`} style={{ backgroundImage: `url(${roomOf(p.species)})` }} aria-label={`${p.name}'s page`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={roomArt({ ...p, mood: p.mood === "asleep" ? "asleep" : "content" })} alt="" loading="lazy" />
                  <span className={`br-stud__status ${can ? "is-ready" : ""}`}>{status}</span>
                </a>
                <div className="br-stud__body">
                  <div className="br-stud__top"><b>{p.name}</b><span className="small muted">Level {p.level} · {p.species}</span></div>
                  <span className="small muted">{p.personality}{p.trait ? ` · ${p.trait}` : ""} · {p.children ?? 0} {p.children === 1 ? "pup" : "pups"} so far</span>
                  <div className="br-stud__fee"><span className="br-fee">{nearStr(s.fee)} NEAR</span><span className="small muted">fee</span></div>
                  <Button onClick={() => { setError(null); setSheet(s); }} disabled={!can} variant={can ? "primary" : "secondary"} className="br-stud__go">{own ? "Your pet" : can ? `Pair with ${p.name}` : status}</Button>
                </div>
              </article>
            );
          })}
        </div>
        {shown.length === 0 && rack.length > 0 && <p className="small muted" style={{ margin: 0 }}>None matches the filter. <button type="button" className="br-link" onClick={() => { setSpecies("all"); setReadyOnly(false); }}>Show all</button></p>}
      </section>

      {(!wallet.account || (mine && mine.filter((m) => !m.guest).length === 0)) && <Practice />}

      <Listings mine={mine} fees={mineFees} onChanged={(id, fee) => { if (fee !== undefined) setMineFees((m) => ({ ...m, [id]: fee })); void loadMine(); router.refresh(); }} onError={setError} />

      <section className="wrap br-rules" aria-label="How the dice fall">
        <span className="title">How the dice fall</span>
        <ul>
          <li><b>Species</b> and <b>colour</b>: each from one parent, 50/50.</li>
          <li><b>Personality</b>: one parent&apos;s 4 times in 5, otherwise a fresh roll.</li>
          <li><b>Rare trait</b>: 50% when both parents have one, 25% when one does, 5% when neither does. A pup with no trait is a comet 1 time in 100, which no adoption gives.</li>
          <li><b>After</b>: the pup starts at level 1 with a first memory about its parents; both parents get 20 XP and rest two days.</li>
        </ul>
      </section>

      {sheet && <PairSheet stud={sheet} mine={mine} cfg={cfg} now={now} onClose={() => setSheet(null)} onFee={(fee) => setSheet((s) => (s ? { ...s, fee } : s))} />}
    </main>
  );
}

/** The pairing sheet: the partner and your pet on two cushions, the pup's name, its odds, the exact fee,
    one signature. The fee is read live before signing; a changed fee is shown, never paid unseen. */
function PairSheet({ stud, mine, cfg, now, onClose, onFee }: { stud: Stud; mine: Mine[] | null; cfg: Fees | null; now: number; onClose: () => void; onFee: (fee: string) => void }) {
  const wallet = useWallet();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [withPet, setWithPet] = useState<string>("");
  const [name, setName] = useState("");
  const nameFree = useNameFree(name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const options = (mine ?? []).map((p) => ({ p, why: whyNot(p, stud.pet, now) }));
  const pet = options.find((o) => o.p.id === withPet && !o.why)?.p ?? null;

  const auto = useRef(0);
  useEffect(() => { ref.current?.showModal(); setName(namePool[Math.floor(Math.random() * namePool.length)]); }, []);
  // a suggested name another pet already has is swapped for another (a few tries), never left to the person
  useEffect(() => { if (nameFree === false && auto.current < 6) { auto.current++; setName(namePool[Math.floor(Math.random() * namePool.length)]); } }, [nameFree]);
  // the first pet that can breed, never one that can't
  useEffect(() => { if (!withPet) { const first = options.find((o) => !o.why); if (first) setWithPet(first.p.id); } }, [mine]); // eslint-disable-line react-hooks/exhaustive-deps

  const fee = BigInt(stud.fee);
  const toStud = fee - (fee * BREED_FEE_BPS) / 10_000n;
  const mint = cfg ? BigInt(cfg.mint_fee) : null;
  const bowl = cfg ? BigInt(cfg.min_food) : null;
  const total = mint !== null && bowl !== null ? fee + mint + bowl : null;
  const odds = pet ? oddsFor(stud.pet, pet) : null;
  const nameOk = name.trim().length >= 2 && nameFree !== false;

  const breed = async () => {
    setErr(null);
    if (!wallet.account) { await wallet.connect().catch(() => undefined); return; }
    if (!pet || total === null) return;
    setBusy(true);
    try {
      // the fee as the chain has it now: a change since the page loaded is shown first, not paid unseen
      const live = await view<{ stud_fee?: string | null } | null>("get_pet", { pet_id: stud.pet.id }).catch(() => null);
      if (live && !live.stud_fee) throw new Error(`${stud.pet.name} isn't open to breeding any more.`);
      if (live?.stud_fee && live.stud_fee !== stud.fee) { onFee(live.stud_fee); throw new Error(`${stud.pet.name}'s fee is now ${nearStr(live.stud_fee)} NEAR. Check the total and press again.`); }
      const out = (await wallet.call(PETS, "breed", { stud_id: stud.pet.id, pet_id: pet.id, name: name.trim(), expected_fee: stud.fee }, total.toString(), "80000000000000")) as unknown;
      // the contract returns the pup's view: open its birth straight away
      let child: string | null = null;
      try {
        const v = (out as { status?: { SuccessValue?: string } })?.status?.SuccessValue;
        if (v) child = String((JSON.parse(atob(v)) as { id?: string }).id ?? "") || null;
      } catch { /* read it from the list below */ }
      if (!child) {
        const before = new Set((mine ?? []).map((p) => p.id));
        for (let i = 0; i < 8 && !child; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          const list = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account!)}`, { cache: "no-store" })).json()).pets ?? []) as Pet[];
          child = list.filter((p) => !before.has(p.id)).sort((a, b) => Number(b.id) - Number(a.id))[0]?.id ?? null;
        }
      }
      if (!child) throw new Error("The breeding was sent, but the pup hasn't shown up yet. Check My pets in a minute before trying again.");
      router.push(`/pet/${child}?born=1`);
    } catch (e) {
      setErr(describeTxError(e, "The breeding did not go through"));
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="br-sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }} aria-labelledby="br-sheet-title">
      <div className="br-sheet__in">
        <button type="button" className="br-sheet__x" onClick={() => ref.current?.close()} aria-label="Close">✕</button>
        <h2 id="br-sheet-title" className="display-md">Make a pup</h2>
        <div className="br-pairup">
          <figure>
            <span className="br-cushion br-cushion--mint">{pet && (/* eslint-disable-next-line @next/next/no-img-element */ <img src={roomArt({ ...pet, mood: "content" })} alt="" />)}</span>
            <figcaption><b>{pet?.name ?? "Your pet"}</b><small>{pet ? `${pet.species} · yours` : "choose below"}</small></figcaption>
          </figure>
          <span className="br-egg" aria-hidden="true" />
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <span className="br-cushion br-cushion--lilac"><img src={roomArt({ ...stud.pet, mood: "content" })} alt="" /></span>
            <figcaption><b>{stud.pet.name}</b><small>{stud.pet.species} · partner</small></figcaption>
          </figure>
        </div>

        {wallet.account ? (
          <fieldset className="br-pick">
            <legend className="label muted">Your pet</legend>
            {mine === null && <span className="small muted">Looking for your pets…</span>}
            {mine && mine.length === 0 && <span className="small muted">You have no pet yet. <a href="/adopt">Adopt one</a>, then come back at level 2.</span>}
            {options.map(({ p, why }) => (
              <label key={p.id} className={`br-opt ${why ? "is-off" : ""}`}>
                <input type="radio" name="br-pet" value={p.id} checked={withPet === p.id} disabled={!!why} onChange={() => setWithPet(p.id)} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={roomArt({ ...p, mood: p.mood === "asleep" ? "asleep" : "content" })} alt="" />
                <span><b>{p.name}</b><small>{why ?? `${p.species} · level ${p.level} · ready`}</small></span>
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>Connect the NEAR wallet that owns your pet. A guest pet breeds once you link a wallet to it on its page.</p>
        )}

        <label className="stack" style={{ gap: 6 }}>
          <span className="label muted">Name the pup</span>
          <div className="row" style={{ gap: 8 }}>
            <input className="input" value={name} onChange={(e) => { auto.current = 99; setName(e.target.value); }} maxLength={24} style={{ flex: 1, minWidth: 0 }} />
            <button type="button" className="br-dice" onClick={() => { auto.current = 0; setName(namePool[Math.floor(Math.random() * namePool.length)]); }} aria-label="Another name">🎲</button>
          </div>
          {nameFree === false && <span className="small muted">Another pet already has that name: pick a different one.</span>}
        </label>

        {odds && pet && (
          <div className="br-odds" aria-label="What the pup may get">
            <span className="label muted">What the pup may get</span>
            <div className="br-odds__row">
              <span><small>Species</small><b>{odds.species.map(([s, n]) => `${s} ${n}%`).join(" · ")}</b></span>
              <span><small>Colour</small><b>{pet.name}&apos;s or {stud.pet.name}&apos;s</b></span>
              <span><small>Rare trait</small><b>{odds.trait}%</b></span>
            </div>
          </div>
        )}

        <dl className="br-bill">
          <div><dt>{stud.pet.name}&apos;s fee</dt><dd>{nearStr(fee)} NEAR</dd></div>
          <div className="br-bill__sub"><dt>into {stud.pet.name}&apos;s bowl · to Kibble</dt><dd>{nearStr(toStud)} · {nearStr(fee - toStud)}</dd></div>
          <div><dt>Minting the pup</dt><dd>{mint !== null ? `${nearStr(mint)} NEAR` : "…"}</dd></div>
          <div><dt>The pup&apos;s first bowl</dt><dd>{bowl !== null ? `${nearStr(bowl)} NEAR` : "…"}</dd></div>
          <div className="br-bill__total"><dt>Total, one signature</dt><dd>{total !== null ? `${nearStr(total)} NEAR` : "…"}</dd></div>
        </dl>
        <p className="small muted" style={{ margin: 0 }}>Both parents get 20 XP and rest two days. The pup is minted to you.</p>

        {err && <Strip tone="warn">{err}</Strip>}
        <Button size="lg" onClick={breed} disabled={busy || (!!wallet.account && (!pet || !nameOk || total === null))}>
          {busy ? "Confirm in your wallet" : !wallet.account ? "Connect a wallet to breed" : total !== null ? `Breed for ${nearStr(total)} NEAR` : "Reading the fees…"}
        </Button>
      </div>
    </dialog>
  );
}

/** Your pets as listings: open one to breeding with a fee, change it, or take it down (taking it down
    always works once pets v16 is live; before, a sleeping pet can't be unlisted). Guest pets sign with
    their own key in this browser. */
function Listings({ mine, fees, onChanged, onError }: { mine: Mine[] | null; fees: Record<string, string | null>; onChanged: (id: string, fee: string | null | undefined) => void; onError: (e: string | null) => void }) {
  const wallet = useWallet();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const feeOf = (p: Mine) => (p.id in fees ? fees[p.id] : p.studFee ?? null);

  const save = async (p: Mine, open: boolean) => {
    setBusy(p.id);
    onError(null);
    try {
      const typed = draft[p.id] ?? (feeOf(p) ? nearStr(feeOf(p)!) : "0.05");
      const yocto = open ? nearToYocto(typed) : null;
      if (yocto !== null && BigInt(yocto) < MIN_STUD_FEE) throw new Error("Ask at least 0.001 NEAR");
      const args = { pet_id: p.id, fee: yocto };
      if (p.guest) {
        // the relay may answer before it knows the outcome: read the pets again rather than assume it landed
        await guestCall(PETS, "set_stud_fee", args, "30 Tgas");
        onChanged(p.id, undefined);
      } else {
        await wallet.call(PETS, "set_stud_fee", args, "1", "30000000000000");
        onChanged(p.id, yocto);
      }
    } catch (e) {
      onError(describeTxError(e, open ? "Could not open the pet to breeding" : "Could not take the listing down"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="wrap br-listing" id="listing" aria-label="Your listings" style={{ scrollMarginTop: 80 }}>
      <div className="br-head">
        <h2 className="display-md">Your listing</h2>
        <span className="small muted">Open a pet to breeding and 90% of every fee lands in its bowl, which pays for its thoughts</span>
      </div>
      {!wallet.account && !mine?.length && (
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <Button variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>
          <Button variant="secondary" href="/adopt">Adopt a pet</Button>
        </div>
      )}
      {mine && mine.length === 0 && wallet.account && <p className="small muted" style={{ margin: 0 }}>No pets yet. <a href="/adopt">Adopt one</a>: it can be listed from level 2.</p>}
      <div className="br-mylist">
        {(mine ?? []).map((p) => {
          const fee = feeOf(p);
          const asleep = p.mood === "asleep";
          const blocked = p.level < 2 && !fee ? `Can be listed from level 2 (it's level ${p.level})` : asleep && !fee ? "Asleep: feed it before listing" : null;
          return (
            <article key={p.id} className="br-own" data-open={!!fee}>
              <span className="br-own__room" style={{ backgroundImage: `url(${roomOf(p.species)})` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={roomArt({ ...p, mood: p.mood === "asleep" ? "asleep" : "content" })} alt="" />
                {fee && <span className="br-own__sign">Open to breeding</span>}
              </span>
              <div className="br-own__body">
                <div className="br-stud__top"><b>{p.name}</b><span className="small muted">Level {p.level}{p.guest ? " · guest" : ""}</span></div>
                <span className="small muted">{p.children ?? 0} {p.children === 1 ? "pup" : "pups"} so far{fee ? ` · listed at ${nearStr(fee)} NEAR` : ""}</span>
                {blocked ? (
                  <span className="small br-own__why">{blocked}</span>
                ) : (
                  <>
                    {asleep && <span className="small br-own__why">Asleep: feed it to change the fee or take the listing down.</span>}
                    {!asleep && <label className="br-own__fee">
                      <span className="small muted">Fee</span>
                      <input className="input num" inputMode="decimal" value={draft[p.id] ?? (fee ? nearStr(fee) : "0.05")} onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))} aria-label={`${p.name}'s fee in NEAR`} />
                      <span className="small muted">NEAR</span>
                    </label>}
                    {!asleep && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <Button onClick={() => save(p, true)} disabled={busy !== null}>{busy === p.id ? "Saving…" : fee ? "Update fee" : "Open to breeding"}</Button>
                      {fee && <Button variant="secondary" onClick={() => save(p, false)} disabled={busy !== null}>Close listing</Button>}
                    </div>}
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** A practice pairing for anyone without a pet that can breed: two demo pets, the same dice as the
    contract, a sample pup. Nothing is minted and nothing is signed. */
function Practice() {
  const [a, setA] = useState<string>("pup");
  const [b, setB] = useState<string>("cat");
  const [pup, setPup] = useState<{ species: string; trait: string | null } | null>(null);
  const roll = () => {
    const species = Math.random() < 0.5 ? a : b;
    const trait = Math.random() < 0.05 ? ["crown", "halo", "shades", "sparkle"][Math.floor(Math.random() * 4)] : Math.random() < 0.01 ? "comet" : null;
    setPup({ species, trait });
  };
  const Pick = ({ value, set, label }: { value: string; set: (s: string) => void; label: string }) => (
    <div className="br-practice__pick" role="radiogroup" aria-label={label}>
      <span className="label muted">{label}</span>
      <div className="br-practice__chips">
        {SPECIES.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={value === s} className={`br-chipet ${value === s ? "is-on" : ""}`} onClick={() => { set(s); setPup(null); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/pets/cut/${s}-fed.webp`} alt="" /><span>{s}</span>
          </button>
        ))}
      </div>
    </div>
  );
  const odds = oddsFor({ species: a }, { species: b });
  return (
    <section className="wrap br-practice" aria-label="Practice pairing">
      <div className="br-head"><h2 className="display-md">Try a pairing, no wallet needed</h2><span className="br-demo">Demo · nothing is minted</span></div>
      <div className="br-practice__grid">
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>
          <Pick value={a} set={setA} label="Parent 1" />
          <Pick value={b} set={setB} label="Parent 2" />
          <Button onClick={roll}>🎲 Roll the dice</Button>
        </div>
        <div className="br-practice__out" aria-live="polite">
          {pup ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/pets/cut/${pup.species}-${pup.trait && pup.trait !== "comet" ? pup.trait : "fed"}.webp`} alt={`A sample ${pup.species}`} />
              <b>A {pup.species}{pup.trait ? ` with ${pup.trait === "comet" ? "a comet mark" : `a ${pup.trait}`}` : ""}</b>
              <span className="small muted">Roll again: the real pup is rolled by the contract from the block it&apos;s born in.</span>
            </>
          ) : (
            <>
              <span className="br-egg br-egg--big" aria-hidden="true" />
              <b>{odds.species.map(([s, n]) => `${s} ${n}%`).join(" · ")}</b>
              <span className="small muted">Colour from either parent · rare trait 5% when neither parent has one</span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
