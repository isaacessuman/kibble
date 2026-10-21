"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, KibbleBar, PetSprite } from "@/components/kibble";
import { money, renderFor, type Pet } from "@/lib/pets";
import { FeedSheet } from "../pet/[id]/feed-sheet";

/* The lawn. Each pet gets a spot from its id, wanders a little on its own, and shows how it is
   doing by how it moves: breathing when fed, drooping when hungry, snoring when asleep. */

const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export function TownClient({ pets }: { pets: Pet[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string | null>(pets[0]?.id ?? null);
  const [feeding, setFeeding] = useState<Pet | null>(null);
  const [mounted, setMounted] = useState(false);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    setMounted(true);
    const check = () => setNarrow(window.innerWidth < 640);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  const placed = useMemo(() => {
    // phones get two columns and more rows; the lawn grows to fit
    const cols = narrow ? 2 : Math.max(3, Math.min(6, Math.ceil(Math.sqrt(pets.length * 1.6))));
    return pets.map((p, i) => {
      const h = hash(p.id);
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = ((col + 0.5) / cols) * 100 + ((h % 11) - 5) * 0.8;
      const rowGap = narrow ? 24 : 30;
      const y = 18 + row * rowGap + ((h >> 4) % 9) * 1.2;
      return { pet: p, x: Math.max(narrow ? 20 : 6, Math.min(narrow ? 80 : 94, x)), y: Math.max(8, Math.min(84, y)), dx: ((h >> 8) % (narrow ? 20 : 60)) - (narrow ? 10 : 30), dy: ((h >> 12) % 30) - 15, dur: 14 + ((h >> 16) % 12) };
    });
  }, [pets, narrow]);

  const sel = pets.find((p) => p.id === picked) ?? null;
  const hungry = pets.filter((p) => p.mood !== "content").length;
  const total = pets.reduce((a, p) => a + p.balanceUsd, 0);
  const tone = (p: Pet) => (p.trait ? "gold" : p.mood === "hungry" ? "coral" : p.mood === "asleep" ? "ink-soft" : "mint");

  return (
    <>
      <section className="wrap row" style={{ justifyContent: "space-between", alignItems: "end", gap: 24, paddingTop: 40, paddingBottom: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Kibble Town</span>
          <h1 className="display-lg">Every pet, on one lawn.</h1>
          <p className="body muted" style={{ maxWidth: "56ch" }}>They breathe when fed, droop when hungry and snore when the bowl is empty. Hover one to see how it is doing. Click to feed it or say hello.</p>
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="card row" style={{ gap: 24, padding: "14px 20px" }}>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg">{pets.length}</span><span className="label muted">Alive</span></div>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg" style={{ color: "var(--mint)" }}>{money(total)}</span><span className="label muted">Kibble in bellies</span></div>
            <div className="stack" style={{ gap: 0 }}><span className="num-lg" style={{ color: hungry ? "var(--coral)" : undefined }}>{hungry}</span><span className="label muted">Need food</span></div>
          </div>
          <Button href="/adopt">Adopt a pet</Button>
          <Button href="/shelter" variant="secondary">The shelter</Button>
        </div>
      </section>

      <section className="wrap" style={{ paddingBottom: 72 }}>
        <div className="kb-lawn" style={narrow ? { height: `${Math.max(420, 140 + Math.ceil(pets.length / 2) * 190)}px` } : undefined}>
          <div className="row" style={{ position: "absolute", left: 24, top: 20, gap: 8, zIndex: 3 }}>
            <Badge tone="money" dot>Fed</Badge><Badge tone="warn" dot>Hungry</Badge><Badge tone="neutral" dot>Asleep</Badge><Badge tone="rare" dot>Rare</Badge>
          </div>
          {pets.length === 0 && <div className="card" style={{ position: "absolute", inset: "40% 20%", display: "grid", placeItems: "center" }}><span className="body muted">The lawn is empty. Adopt the first pet.</span></div>}
          {placed.map(({ pet, x, y, dx, dy, dur }) => (
            <div
              key={pet.id}
              className={`kb-lawn__pet ${picked === pet.id ? "kb-lawn__pet--on" : ""}`}
              style={{ left: `${x}%`, top: `${y}%`, "--dx": `${dx}px`, "--dy": `${dy}px`, "--dur": `${dur}s`, animationPlayState: mounted && pet.mood !== "asleep" ? "running" : "paused" } as React.CSSProperties}
            >
              <PetSprite src={renderFor(pet)} species={pet.species} mood={pet.mood} name={pet.name} level={pet.level} size="min(150px, 18vw)" onClick={() => setPicked(pet.id)} />
              <span className="kb-lawn__tag"><span className="kb-lawn__dot" style={{ background: `var(--${tone(pet)})` }} />{pet.name}{!narrow && <span className="num muted" style={{ marginLeft: 6 }}>{money(pet.balanceUsd)}</span>}</span>
            </div>
          ))}
          {sel && (
            <div className="card stack kb-lawn__card">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
                <span className="display-md">{sel.name}</span>
                <span className="label muted">{sel.species} · L{sel.level}</span>
              </div>
              <KibbleBar filled={sel.kibble} amount={money(sel.balanceUsd)} name={sel.name} />
              <span className="small muted">{sel.mood === "asleep" ? `${sel.name} is asleep. Feed it to wake it.` : sel.mood === "hungry" ? `${sel.name} is hungry.` : sel.mood === "sad" ? `${sel.name} misses its owner.` : `${sel.name} is doing fine. Kept by ${sel.owner || "a guest"}.`}</span>
              <div className="row" style={{ gap: 8 }}>
                <Button size="sm" onClick={() => setFeeding(sel)} className="grow">Feed {sel.name}</Button>
                <Button size="sm" variant="secondary" href={`/pet/${sel.id}`} className="grow">Say hello</Button>
              </div>
            </div>
          )}
        </div>
      </section>
      {feeding && <FeedSheet petId={feeding.id} petName={feeding.name} onClose={() => setFeeding(null)} onFed={() => { setFeeding(null); router.refresh(); }} />}
    </>
  );
}
