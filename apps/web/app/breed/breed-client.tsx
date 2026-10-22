"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, PetSprite, Strip, PageHero } from "@/components/kibble";
import { renderFor, namePool, type Pet } from "@/lib/pets";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { guestNear, PETS, guestCall } from "@/lib/guest-sign";
import { loadSession } from "@/lib/session";

/* The breeding board. Owners list a pet with a fee (wallet or guest key). A proposer picks a
   stud, one of their own pets and a name, and pays the fee plus the mint fee and the child's
   first bowl in one wallet transaction; the contract rolls the child and gives it to them. */

export type Stud = { pet: Pet; fee: string };
const MINT_FEE = 0.1;
const FIRST_BOWL = 0.2;
const near = (yocto: string) => Number(BigInt(yocto) / 1_000_000_000_000_000_000n) / 1_000_000;
const fmt = (n: number) => n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");

export function BreedClient({ studs }: { studs: Stud[] }) {
  const wallet = useWallet();
  const router = useRouter();
  const [mine, setMine] = useState<Pet[]>([]);
  const [guestPet, setGuestPet] = useState<string | null>(null);
  const [picked, setPicked] = useState<Stud | null>(null);
  const [withPet, setWithPet] = useState<string>("");
  const [name, setName] = useState(namePool[Math.floor(Math.random() * namePool.length)]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fee, setFee] = useState("0.05");
  const [listing, setListing] = useState<string | null>(null);

  // my pets: the wallet's, and the guest pet in this browser
  useEffect(() => {
    const s = loadSession();
    setGuestPet(s?.petId ?? null);
    const accounts = [wallet.account, s?.accountId].filter((x): x is string => !!x);
    Promise.all(accounts.map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`).then((r) => r.json()).then((d) => (d.pets ?? []) as Pet[]).catch(() => [] as Pet[]))).then((lists) => {
      const all = lists.flat();
      setMine(all);
      if (!withPet && all[0]) setWithPet(all[0].id);
    });
  }, [wallet.account]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = mine.filter((p) => p.level >= 2 && p.mood !== "asleep");
  const canPay = !!wallet.account;

  const breed = async () => {
    if (!picked || !withPet) return;
    setBusy("breed");
    setError(null);
    try {
      const account = wallet.account ?? (await wallet.connect());
      if (!account) throw new Error("Connect a wallet to pay the fee and the child's first bowl");
      const before = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()).pets ?? []) as Pet[];
      const total = near(picked.fee) + MINT_FEE + FIRST_BOWL;
      await wallet.call(PETS, "breed", { stud_id: picked.pet.id, pet_id: withPet, name: name.trim() }, nearToYocto(total), "80000000000000");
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
      const args = { pet_id: pet.id, fee: open ? nearToYocto(Number(fee) || 0.05) : null };
      if (pet.id === guestPet && !wallet.account) {
        const g = guestNear(PETS);
        if (!g) throw new Error("No guest key in this browser");
        await guestCall(PETS, "set_stud_fee", args, "30 Tgas");
      } else {
        await wallet.call(PETS, "set_stud_fee", args, "0", "30000000000000");
      }
      router.refresh();
      setListing(null);
    } catch (e) {
      setError(describeTxError(e, open ? "Could not list the pet" : "Could not unlist the pet"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="br">
      <PageHero
        eyebrow="Breeding"
        tone="coral"
        title="Two pets, one new life."
        lede={<>Any two pets of different owners, both awake and level 2 or more. The lending owner names a fee; the proposer pays it plus the mint fee and the child&apos;s first bowl, and keeps the child. Species and colour each come from one parent, the personality too with a one-in-five fresh roll, and the child is born with both parents&apos; stories in its diary.</>}
        aside={
          <div className="card stack" style={{ gap: 10 }}>
            <span className="label muted">Open one of yours to breeding</span>
            {mine.length === 0 && <span className="small muted">{wallet.account || guestPet ? "No pets of yours here yet." : "Connect a wallet, or adopt a pet, to list one."}</span>}
            {mine.map((p) => (
              <div key={p.id} className="row" style={{ justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                <span className="row" style={{ gap: 8, alignItems: "center" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={renderFor(p)} alt="" width={40} height={40} style={{ borderRadius: 10 }} />
                  <span className="stack" style={{ gap: 0 }}><span style={{ fontWeight: 800 }}>{p.name}</span><span className="small muted">level {p.level}{p.studFee ? ` · listed at ${fmt(near(p.studFee))} NEAR` : p.level < 2 ? " · breeds from level 2" : ""}</span></span>
                </span>
                {p.studFee ? (
                  <Button size="sm" variant="secondary" onClick={() => list(p, false)} disabled={busy !== null}>Unlist</Button>
                ) : listing === p.id ? (
                  <span className="row" style={{ gap: 6 }}>
                    <input className="input" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} style={{ width: 90 }} aria-label="Stud fee in NEAR" />
                    <Button size="sm" onClick={() => list(p, true)} disabled={busy !== null || p.level < 2}>{busy === `list-${p.id}` ? "Listing" : "List"}</Button>
                  </span>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setListing(p.id)} disabled={busy !== null || p.level < 2 || p.mood === "asleep"}>Open to breeding</Button>
                )}
              </div>
            ))}
            {!wallet.account && <Button size="sm" variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</Button>}
            <div className="br-family" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/pets/pup-fed.webp" alt="" /><span>+</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/pets/bot-fed.webp" alt="" /><span>=</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/pets/pup-fed-beanie.webp" alt="" className="br-family__child" />
            </div>
          </div>
        }
      >
        <Badge tone="rare">1 in 100 is born with a comet</Badge>
        <Badge tone="money">95% of the fee to the stud&apos;s bowl</Badge>
        <Badge tone="neutral">a week&apos;s rest after each birth</Badge>
      </PageHero>

      {error && <Strip tone="warn">{error}</Strip>}

      <section className="stack" style={{ gap: 14, paddingBottom: 24 }}>
        <h2 className="display-md">Open to breeding</h2>
        {studs.length === 0 && <p className="body muted">Nobody has opened a pet to breeding yet. Be the first: list one of yours above.</p>}
        <div className="br-grid">
          {studs.map((s) => {
            const p = s.pet;
            const own = mine.some((m) => m.id === p.id);
            return (
              <article key={p.id} className={`card br-stud ${picked?.pet.id === p.id ? "br-stud--on" : ""}`}>
                <PetSprite src={renderFor(p)} species={p.species} mood={p.mood} name={p.name} level={p.level} size="100%" />
                <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                  <span className="title">{p.name}</span>
                  <span className="num">{fmt(near(s.fee))} NEAR</span>
                </div>
                <span className="small muted">{p.species} · level {p.level}{p.trait ? ` · ${p.trait}` : ""} · {p.children ?? 0} {p.children === 1 ? "child" : "children"} · {p.owner}</span>
                <Button size="sm" onClick={() => { setPicked(s); setError(null); }} disabled={own || p.mood === "asleep"}>{own ? "Yours" : p.mood === "asleep" ? "Asleep" : "Breed with " + p.name}</Button>
              </article>
            );
          })}
        </div>
      </section>

      {picked && (
        <section className="card stack br-form" style={{ gap: 14 }} aria-label="Propose a breeding">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <span className="title">Breed with {picked.pet.name}</span>
            <button type="button" className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)" }} onClick={() => setPicked(null)}>Cancel</button>
          </div>
          <div className="br-fields">
            <label className="stack" style={{ gap: 6 }}>
              <span className="small">Your pet</span>
              <select className="input" value={withPet} onChange={(e) => setWithPet(e.target.value)}>
                {ready.length === 0 && <option value="">No pet of yours is ready (awake, level 2 or more)</option>}
                {ready.map((p) => <option key={p.id} value={p.id}>{p.name} · level {p.level}</option>)}
              </select>
            </label>
            <label className="stack" style={{ gap: 6 }}>
              <span className="small">The child&apos;s name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
            </label>
          </div>
          <span className="small muted">You pay {fmt(near(picked.fee))} NEAR to {picked.pet.name}&apos;s bowl, {MINT_FEE} NEAR mint fee and {FIRST_BOWL} NEAR into the child&apos;s first bowl: {fmt(near(picked.fee) + MINT_FEE + FIRST_BOWL)} NEAR in one transaction{canPay ? ` from ${wallet.account}` : ", from a connected wallet"}. The child is minted to you.</span>
          <div className="row" style={{ gap: 10 }}>
            <Button onClick={breed} disabled={busy !== null || !withPet || name.trim().length < 2}>{busy === "breed" ? "Confirm in your wallet" : canPay ? `Breed · ${fmt(near(picked.fee) + MINT_FEE + FIRST_BOWL)} NEAR` : "Connect a wallet and breed"}</Button>
          </div>
        </section>
      )}
    </main>
  );
}
