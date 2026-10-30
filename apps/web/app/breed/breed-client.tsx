"use client";

import { useNameFree } from "@/lib/use-name-free";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Strip, PageHero } from "@/components/kibble";
import { renderFor, namePool, type Pet } from "@/lib/pets";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { Near } from "near-kit";
import { guestNear, PETS, guestCall } from "@/lib/guest-sign";
import { loadSession } from "@/lib/session";

/* The nursery. A stud rack of pets whose owners opened them to breeding, a form to propose a
   birth (stud + one of yours + a name, one wallet transaction), and a listing card to open one
   of your own. The contract rolls the child and mints it to the proposer. */

export type Stud = { pet: Pet; fee: string };
export type Birth = { child: Pet; a: Pet | null; b: Pet | null } | null;
type Fees = { mint_fee: string; min_food: string };
// shown only until the contract's own numbers arrive; the deposit always comes from get_config
const MINT_FEE = 0.1;
const FIRST_BOWL = 0.2;
const MIN_STUD_FEE = 1_000_000_000_000_000_000_000n; // the contract asks at least 0.001 NEAR
const fees = () => new Near({ network: "mainnet" }).view(PETS, "get_config", {}) as Promise<Fees>;
const REST_MS = 2 * 24 * 3_600_000;
const near = (yocto: string) => Number(BigInt(yocto) / 1_000_000_000_000_000_000n) / 1_000_000;
const fmt = (n: number) => n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
/** days of rest left after a birth, 0 when ready */
const restDays = (p: Pet) => (p.lastBredAt ? Math.max(0, Math.ceil((p.lastBredAt / 1e6 + REST_MS - Date.now()) / 86_400_000)) : 0);

export function BreedClient({ studs, latest }: { studs: Stud[]; latest: Birth }) {
  const wallet = useWallet();
  const router = useRouter();
  const [mine, setMine] = useState<Pet[]>([]);
  const [guestPet, setGuestPet] = useState<string | null>(null);
  const [picked, setPicked] = useState<Stud | null>(null);
  const [withPet, setWithPet] = useState<string>("");
  const [name, setName] = useState("");
  const nameFree = useNameFree(name);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listPet, setListPet] = useState<string>("");
  const [fee, setFee] = useState("0.05");
  const [cfg, setCfg] = useState<Fees | null>(null);

  useEffect(() => { fees().then(setCfg).catch(() => undefined); }, []);

  // a random name from the pool, picked after mount so the server and the client render the same input
  useEffect(() => { setName((n) => n || namePool[Math.floor(Math.random() * namePool.length)]); }, []);
  // my pets: the wallet's, and the guest pet in this browser
  useEffect(() => {
    const s = loadSession();
    setGuestPet(s?.petId ?? null);
    const accounts = [wallet.account, s?.accountId].filter((x): x is string => !!x);
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`).then((r) => r.json()).then((d) => (d.pets ?? []) as Pet[]).catch(() => [] as Pet[]))).then((lists) => {
      const all = lists.flat();
      setMine(all);
      if (!withPet && all[0]) setWithPet(all[0].id);
      if (!listPet && all[0]) { setListPet(all[0].id); if (all[0].studFee) setFee(fmt(near(all[0].studFee))); }
    });
  }, [wallet.account]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = mine.filter((p) => p.level >= 2 && p.mood !== "asleep" && restDays(p) === 0);
  const canPay = !!wallet.account;
  const listed = mine.find((p) => p.id === listPet);
  const mintFee = cfg ? near(cfg.mint_fee) : MINT_FEE;
  const firstBowl = cfg ? near(cfg.min_food) : FIRST_BOWL;
  const total = picked ? near(picked.fee) + mintFee + firstBowl : 0;

  const breed = async () => {
    if (!picked || !withPet) return;
    setBusy("breed");
    setError(null);
    try {
      const account = wallet.account ?? (await wallet.connect());
      if (!account) throw new Error("Connect a wallet to pay the fee and the child's first bowl");
      const before = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()).pets ?? []) as Pet[];
      // added in yocto: float NEAR sums (0.7 + 0.1 + 0.2) come out a hair short and the contract refuses them
      const c = cfg ?? (await fees());
      const deposit = (BigInt(picked.fee) + BigInt(c.mint_fee) + BigInt(c.min_food)).toString();
      await wallet.call(PETS, "breed", { stud_id: picked.pet.id, pet_id: withPet, name: name.trim(), expected_fee: picked.fee }, deposit, "80000000000000");
      let child: Pet | undefined;
      for (let i = 0; i < 6 && !child; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const now = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()).pets ?? []) as Pet[];
        child = now.filter((p) => !before.some((b) => b.id === p.id)).sort((a, b) => Number(b.id) - Number(a.id))[0];
      }
      if (!child) throw new Error("The birth went through but the child has not shown up yet. Open My pets in a moment.");
      await fetch(`/api/pet/${child.id}/born`, { method: "POST" }).catch(() => undefined);
      router.push(`/pet/${child.id}?born=1`);
    } catch (e) {
      setError(describeTxError(e, "The breeding did not go through"));
    } finally {
      setBusy(null);
    }
  };

  const list = async (pet: Pet, open: boolean) => {
    setBusy(`list-${pet.id}`);
    setError(null);
    try {
      // the fee as typed, exactly: a "0" or a typo is an error, never quietly swapped for 0.05
      const yocto = open ? nearToYocto(fee) : null;
      if (yocto !== null && BigInt(yocto) < MIN_STUD_FEE) throw new Error("Ask at least 0.001 NEAR");
      const args = { pet_id: pet.id, fee: yocto };
      // the guest pet is owned by its guest account, so its key signs even when a wallet is connected
      if (pet.id === guestPet) {
        const g = guestNear(PETS);
        if (!g) throw new Error("No guest key in this browser");
        await guestCall(PETS, "set_stud_fee", args, "30 Tgas");
      } else {
        await wallet.call(PETS, "set_stud_fee", args, "1", "30000000000000");
      }
      router.refresh();
    } catch (e) {
      setError(describeTxError(e, open ? "Could not list the pet" : "Could not unlist the pet"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="br">
      <PageHero
        eyebrow="The nursery"
        tone="coral"
        title="Two pets, one new pet."
        lede={<>Pick a stud, pick one of yours, name the pup. The contract rolls the species, colour, personality and trait from both parents, pays the stud&apos;s bowl, and the newborn gets a first memory written from both diaries inside the enclave. Breeding has no gender: any two awake, rested pets of level 2 or more, with different owners, can.</>}
        aside={
          latest ? (
            <div className="br-birth">
              <span className="label muted">Latest birth · pet #{latest.child.id}</span>
              <div className="br-birth__row">
                <Parent p={latest.a} fallback={latest.child.parents?.[0]} />
                <span className="br-birth__op">+</span>
                <Parent p={latest.b} fallback={latest.child.parents?.[1]} />
                <span className="br-birth__op">=</span>
                <a href={`/pet/${latest.child.id}`} className="br-birth__pet br-birth__pet--child">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={renderFor(latest.child)} alt="" />
                  <span className="br-birth__name">{latest.child.name}</span>
                  <span className="small muted">newborn{latest.child.trait === "comet" ? " · comet" : ""}</span>
                </a>
              </div>
              {latest.child.memory && <span className="small muted br-birth__story">&ldquo;{latest.child.memory.slice(0, 140)}{latest.child.memory.length > 140 ? "…" : ""}&rdquo;</span>}
            </div>
          ) : (
            <div className="br-birth">
              <span className="label muted">No births yet</span>
              <div className="br-birth__row" aria-hidden="true">
                <span className="br-birth__pet"><img src="/pets/pup-fed.webp" alt="" /><span className="br-birth__name">a pup</span></span>
                <span className="br-birth__op">+</span>
                <span className="br-birth__pet"><img src="/pets/bot-fed.webp" alt="" /><span className="br-birth__name">a bot</span></span>
                <span className="br-birth__op">=</span>
                <span className="br-birth__pet br-birth__pet--child"><img src="/pets/cat-fed.webp" alt="" /><span className="br-birth__name">?</span></span>
              </div>
              <span className="small muted">The first child born here will show up in this corner.</span>
            </div>
          )
        }
      >
        <Badge tone="money">90% of the fee to the stud&apos;s bowl</Badge>
        <Badge tone="neutral">2 days rest for both parents</Badge>
        <Badge tone="rare">1 in 100 is a comet</Badge>
      </PageHero>

      {error && <Strip tone="warn">{error}</Strip>}

      <section className="stack" style={{ gap: 14 }}>
        <div className="br-head">
          <h2 className="display-md">Studs for hire</h2>
          <span className="small muted">{studs.length} listed · fees go into their bowls</span>
        </div>
        {studs.length === 0 && <p className="body muted" style={{ margin: 0 }}>Nobody has opened a pet to breeding yet. Be the first: list one of yours below.</p>}
        <div className="br-rack">
          {studs.map((s) => {
            const p = s.pet;
            const own = mine.some((m) => m.id === p.id);
            const rest = restDays(p);
            const blocked = own || p.mood === "asleep" || rest > 0;
            const on = picked?.pet.id === p.id;
            return (
              <article key={p.id} className={`br-stud ${on ? "br-stud--on" : ""} ${blocked ? "br-stud--off" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={renderFor(p)} alt="" className="br-stud__img" />
                <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                  <span className="br-stud__name">{p.name} <span className="small muted">#{p.id}</span></span>
                  <span className="small muted">{p.species} · level {p.level} · {p.personality}{p.trait ? ` · ${p.trait}` : ""} · {p.children ?? 0} {p.children === 1 ? "pup" : "pups"} sired</span>
                  <span className="row" style={{ gap: 8, marginTop: 4 }}>
                    <span className="num">{fmt(near(s.fee))} NEAR</span>
                    {on ? (
                      <Badge tone="money">chosen</Badge>
                    ) : own ? (
                      <Badge tone="neutral">yours</Badge>
                    ) : p.mood === "asleep" ? (
                      <Badge tone="neutral">asleep</Badge>
                    ) : rest > 0 ? (
                      <Badge tone="neutral">resting {rest}d</Badge>
                    ) : (
                      <button type="button" className="br-choose" onClick={() => { setPicked(s); setError(null); }}>Choose</button>
                    )}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="br-cols">
        <div className="br-propose" aria-label="Propose a breeding">
          <span className="display-md">Make a pup</span>
          <div className="br-pair">
            <div className="stack" style={{ gap: 6, minWidth: 0 }}>
              <span className="label muted">Stud</span>
              {picked ? (
                <div className="br-slot">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={renderFor(picked.pet)} alt="" />
                  <span style={{ fontWeight: 800 }}>{picked.pet.name} #{picked.pet.id}</span>
                  <span className="num small muted" style={{ marginLeft: "auto" }}>{fmt(near(picked.fee))}</span>
                  <button type="button" className="br-choose" onClick={() => setPicked(null)} aria-label="Clear the stud">✕</button>
                </div>
              ) : (
                <div className="br-slot br-slot--empty"><span className="small muted">Choose a stud from the rack above</span></div>
              )}
            </div>
            <span className="br-pair__op" aria-hidden="true">+</span>
            <label className="stack" style={{ gap: 6, minWidth: 0 }}>
              <span className="label muted">Your pet</span>
              <select className="input" value={withPet} onChange={(e) => setWithPet(e.target.value)}>
                {ready.length === 0 && <option value="">{mine.length ? "None of yours is ready: awake, level 2, rested" : canPay ? "You have no pet yet" : "Connect a wallet to see your pets"}</option>}
                {ready.map((p) => <option key={p.id} value={p.id}>{p.name} #{p.id} · {p.species} · level {p.level}</option>)}
              </select>
            </label>
          </div>
          <label className="stack" style={{ gap: 6 }}>
            <span className="label muted">Name the pup</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
            {nameFree === false && <span className="small muted">Another pet already has that name: pick a different one.</span>}
          </label>
          <div className="br-go">
            <Button onClick={breed} disabled={busy !== null || !picked || !withPet || name.trim().length < 2 || nameFree === false}>{busy === "breed" ? "Confirm in your wallet" : picked ? (canPay ? `Breed for ${fmt(total)} NEAR` : "Connect a wallet and breed") : "Pick a stud first"}</Button>
            <span className="small muted">
              {picked
                ? <>{fmt(near(picked.fee) * 0.9)} NEAR into {picked.pet.name}&apos;s bowl, {fmt(near(picked.fee) * 0.1)} to Kibble, {fmt(mintFee)} mint fee and {fmt(firstBowl)} into the pup&apos;s first bowl. One wallet signature; the pup is minted to you and appears on My pets.</>
                : <>You pay the stud&apos;s fee, the {fmt(mintFee)} NEAR mint fee and {fmt(firstBowl)} NEAR into the pup&apos;s first bowl, in one wallet transaction.</>}
            </span>
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="br-listing">
            <span className="label" style={{ color: "var(--gold)" }}>Your listing</span>
            <span className="display-md" style={{ fontSize: 24 }}>List a pet as a stud, earn while it sleeps</span>
            <span className="small muted">Any awake pet of yours at level 2 or more can be listed. Set the fee; 90% lands in its bowl the moment someone breeds with it, and the bowl pays for its thoughts.</span>
            {mine.length > 0 ? (
              <>
                <div className="br-listing__fields">
                  <select className="input" value={listPet} onChange={(e) => { setListPet(e.target.value); const p = mine.find((m) => m.id === e.target.value); if (p?.studFee) setFee(fmt(near(p.studFee))); }} aria-label="Pet to list">
                    {mine.map((p) => <option key={p.id} value={p.id}>{p.name} #{p.id}{p.studFee ? ` · listed at ${fmt(near(p.studFee))}` : p.level < 2 ? " · breeds from level 2" : ""}</option>)}
                  </select>
                  <input className="input num" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} aria-label="Stud fee in NEAR" />
                </div>
                <div className="row" style={{ gap: 10 }}>
                  {listed?.studFee ? (
                    <>
                      <Button size="sm" onClick={() => list(listed, true)} disabled={busy !== null}>{busy === `list-${listed.id}` ? "Saving" : "Update fee"}</Button>
                      <Button size="sm" variant="secondary" onClick={() => list(listed, false)} disabled={busy !== null}>Unlist</Button>
                    </>
                  ) : (
                    <Button size="sm" onClick={() => listed && list(listed, true)} disabled={busy !== null || !listed || listed.level < 2 || listed.mood === "asleep"}>{busy === `list-${listed?.id}` ? "Listing" : "Open to breeding"}</Button>
                  )}
                </div>
              </>
            ) : (
              <div className="row" style={{ gap: 10 }}>
                {!wallet.account && <Button size="sm" variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>}
                <Button size="sm" variant="secondary" href="/adopt">Adopt a pet</Button>
              </div>
            )}
          </div>
          <div className="card stack br-dice">
            <span className="title">How the dice fall</span>
            <span className="small muted">Species and colour each come from one parent, 50/50. The personality is one parent&apos;s, with a fresh roll one time in five. Traits: a pup gets one 50% of the time when both parents have one, 25% when one does, and 5% when neither does. A pup that inherits no trait has a 1-in-100 chance of being born a comet, which no adoption can give. The pup starts at level 1 with a first memory about its family, and both parents rest for two days.</span>
          </div>
        </div>
      </section>
    </main>
  );
}

function Parent({ p, fallback }: { p: Pet | null; fallback?: string }) {
  if (!p) return <span className="br-birth__pet"><span className="br-birth__blank" /><span className="br-birth__name">#{fallback ?? "?"}</span></span>;
  return (
    <a href={`/pet/${p.id}`} className="br-birth__pet">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={renderFor(p)} alt="" />
      <span className="br-birth__name">{p.name}</span>
      <span className="small muted">#{p.id}</span>
    </a>
  );
}
