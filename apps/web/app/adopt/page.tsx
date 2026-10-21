"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Nav } from "@/components/kibble";
import { namePool } from "@/lib/pets";

const FOOD = [1, 2, 5, 10];
const PAY = ["Card", "Base", "Solana", "NEAR", "Other chain"];

export default function Adopt() {
  const router = useRouter();
  const [name, setName] = useState("Biscuit");
  const [food, setFood] = useState(2);
  const [pay, setPay] = useState("Card");
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24) || "pet";
  return (
    <>
      <Nav />
      <section className="wrap section grid cols-2" style={{ alignItems: "start", gap: 48 }}>
        <div className="stack" style={{ gap: 24 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Adopt a pet</span>
          <h1 className="display-lg" style={{ maxWidth: "14ch" }}>Name it, feed it once, and it is yours.</h1>
          <p className="body-lg muted" style={{ maxWidth: "48ch" }}>No wallet, no sign-up. We make a game account for your pet on the spot. You can link a real wallet later from Settings.</p>

          <form className="card stack" style={{ gap: 24 }} onSubmit={(e) => { e.preventDefault(); router.push("/pet/1"); }}>
            <div className="stack" style={{ gap: 8 }}>
              <label className="small" htmlFor="petname">Pet name</label>
              <div className="row">
                <input className="input" id="petname" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} style={{ flex: 1 }} />
                <Button variant="secondary" size="sm" onClick={() => setName(namePool[Math.floor(Math.random() * namePool.length)])}>Random</Button>
              </div>
              <span className="small muted">Your pet&apos;s account will be {slug}.kibble.testnet</span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              <span className="small">Starting kibble</span>
              <div className="grid cols-4" style={{ gap: 8 }}>
                {FOOD.map((f) => (
                  <button key={f} type="button" className={`chip ${food === f ? "chip--on" : ""}`} onClick={() => setFood(f)}>${f}</button>
                ))}
              </div>
              <span className="small muted">${food} is about {food * 250} conversations. Pets eat more as they level up.</span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              <span className="small">Pay with</span>
              <div className="row" style={{ gap: 8 }}>
                {PAY.map((p) => (
                  <button key={p} type="button" className={`chip ${pay === p ? "chip--on" : ""}`} onClick={() => setPay(p)}>{p}</button>
                ))}
              </div>
            </div>

            <div className="row" style={{ justifyContent: "space-between", paddingTop: 8, borderTop: "1px solid var(--cream-200)" }}>
              <div className="stack" style={{ gap: 0 }}>
                <span className="small muted">Total today</span>
                <span className="num-lg">${(food + 0.5).toFixed(2)}</span>
                <span className="small muted">${food.toFixed(2)} kibble + $0.50 adoption</span>
              </div>
              <Button size="lg" type="submit">Adopt {name || "it"}</Button>
            </div>
          </form>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 16 }}>
            <span className="label muted">Your pet is being rolled</span>
            <div style={{ width: "100%", maxWidth: 360, aspectRatio: "1", borderRadius: "var(--radius-md)", background: "var(--cream-000)", display: "grid", placeItems: "center", position: "relative", overflow: "hidden" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/pets/cat-fed.webp" alt="" style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(6px)", opacity: 0.6 }} />
              <span className="display-md" style={{ position: "absolute" }}>?</span>
            </div>
            <p className="body muted" style={{ maxWidth: "34ch" }}>Species, color and personality are rolled at birth. You find out the moment you adopt.</p>
            <div className="row" style={{ justifyContent: "center", gap: 8 }}>
              <Badge>6 species</Badge><Badge>8 personalities</Badge><Badge tone="rare">1 in 20 is Ink</Badge>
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
