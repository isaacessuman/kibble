"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { generateKey } from "near-kit";
import { Badge, Button, Nav, PetSprite, Strip } from "@/components/kibble";
import { namePool } from "@/lib/pets";
import { saveSession } from "@/lib/session";

type Rolled = { id: string; name: string; species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob"; palette: string; personality_id: string; rare_trait: string; kibble: number };

export default function Adopt() {
  const router = useRouter();
  const [name, setName] = useState("Biscuit");
  const [nick, setNick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rolled, setRolled] = useState<{ pet: Rolled; accountId: string; mintTx: string } | null>(null);
  const slug = (nick || name).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24) || "pet";

  const adopt = async () => {
    setBusy(true);
    setError(null);
    try {
      const petsPair = generateKey();
      const arenaPair = generateKey();
      const r = await fetch("/api/guest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nick: slug, name, petsKey: String(petsPair.publicKey), arenaKey: String(arenaPair.publicKey) }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Something went wrong");
      saveSession({ accountId: d.accountId, petId: d.pet.id, petName: d.pet.name, petsKey: petsPair.secretKey, arenaKey: arenaPair.secretKey, createdAt: Date.now() });
      setRolled({ pet: d.pet, accountId: d.accountId, mintTx: d.mintTx });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  if (rolled) {
    const p = rolled.pet;
    const trait = p.rare_trait === "none" ? null : p.rare_trait;
    return (
      <>
        <Nav />
        <section className="wrap section stack" style={{ alignItems: "center", textAlign: "center", gap: 20 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Born just now on NEAR</span>
          <PetSprite src={`/pets/${p.species}-${trait ?? "fed"}.webp`} species={p.species} name={p.name} size="min(380px, 100%)" onClick={() => {}} />
          <h1 className="display-xl">{p.name}</h1>
          <p className="body-lg muted" style={{ maxWidth: "40ch" }}>
            A {p.palette} {p.species} with the {cap(p.personality_id)} personality{trait ? ` and a rare ${trait}` : ""}. It lives at <span className="num">{rolled.accountId}</span> and starts with {p.kibble} of 8 kibble.
          </p>
          <div className="row" style={{ justifyContent: "center", gap: 8 }}>
            {trait && <Badge tone="rare">{cap(trait)}</Badge>}
            <Badge tone="money" dot>Live on NEAR mainnet</Badge>
          </div>
          <div className="row" style={{ justifyContent: "center" }}>
            <Button size="lg" onClick={() => router.push(`/pet/${p.id}`)}>Meet {p.name}</Button>
          </div>
          <p className="small muted" style={{ maxWidth: "48ch" }}>
            Your pet&apos;s keys are saved in this browser. Keep this device, or link a wallet from the pet page later so you can reach {p.name} from anywhere.
          </p>
        </section>
      </>
    );
  }

  return (
    <>
      <Nav />
      <section className="wrap section grid cols-2" style={{ alignItems: "start", gap: 48 }}>
        <div className="stack" style={{ gap: 24 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Adopt a pet</span>
          <h1 className="display-lg" style={{ maxWidth: "14ch" }}>Name it, and it is yours.</h1>
          <p className="body-lg muted" style={{ maxWidth: "48ch" }}>No wallet, no sign-up. We make a game account for your pet on NEAR and put the first kibble in its bowl. You can link a real wallet later.</p>

          <form className="card stack" style={{ gap: 24 }} onSubmit={(e) => { e.preventDefault(); adopt(); }}>
            <div className="stack" style={{ gap: 8 }}>
              <label className="small" htmlFor="petname">Pet name</label>
              <div className="row">
                <input className="input" id="petname" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} style={{ flex: 1 }} disabled={busy} />
                <Button variant="secondary" size="sm" onClick={() => setName(namePool[Math.floor(Math.random() * namePool.length)])}>Random</Button>
              </div>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <label className="small" htmlFor="nick">Account nickname <span className="muted">(optional)</span></label>
              <input className="input" id="nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder={slug} disabled={busy} />
              <span className="small muted">Your pet&apos;s account will be <span className="num">{slug}.players.kibble.near</span></span>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="small">Starting kibble</span>
              <div className="row" style={{ gap: 8 }}>
                <span className="chip chip--on">Sponsored · 0.2 NEAR</span>
              </div>
              <span className="small muted">During the hackathon the first bowl is on us: 0.2 NEAR, about 250 conversations. Paid adoption with more kibble comes next.</span>
            </div>
            {error && <Strip tone="warn">{error}</Strip>}
            <div className="row" style={{ justifyContent: "space-between", paddingTop: 8, borderTop: "1px solid var(--cream-200)" }}>
              <span className="small muted">Takes about five seconds. Two transactions on NEAR.</span>
              <Button size="lg" type="submit" disabled={busy || name.trim().length < 2}>{busy ? "Rolling your pet" : `Adopt ${name || "it"}`}</Button>
            </div>
          </form>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 16 }}>
            <span className="label muted">Your pet is rolled at birth</span>
            <div style={{ width: "100%", maxWidth: 360, aspectRatio: "1", borderRadius: "var(--radius-md)", background: "var(--cream-000)", display: "grid", placeItems: "center", position: "relative", overflow: "hidden" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/pets/cat-fed.webp" alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(6px)", opacity: 0.6 }} />
              <span className="display-md" style={{ position: "absolute" }}>?</span>
            </div>
            <p className="body muted" style={{ maxWidth: "34ch" }}>Species, color and personality come from the block that mints your pet. You find out the moment you adopt.</p>
            <div className="row" style={{ justifyContent: "center", gap: 8 }}>
              <Badge>6 species</Badge><Badge>8 personalities</Badge><Badge tone="rare">1 in 5 has a trait</Badge>
            </div>
          </div>
          <div className="card stack" style={{ gap: 8, padding: "20px 24px" }}>
            <span className="title">What your pet can and cannot do with its money</span>
            <span className="body muted">It can pay for its own thoughts, stake a duel and take a job. It cannot send money anywhere else. You can retire it any time and the kibble comes back to you.</span>
            <Badge tone="money" dot>Rules enforced on NEAR</Badge>
          </div>
        </div>
      </section>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
