"use client";

import { markSeen } from "../pet/[id]/first-day";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, PetSprite, Strip, PageHero } from "@/components/kibble";
import { renderFor, type Pet } from "@/lib/pets";
import { loadSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { useWallet } from "@/lib/wallet";

type Result = { human: { answer: string; correct: boolean; ms: number }; pet: { answer: string; correct: boolean; ms: number }; winner: "you" | "pet" | "nobody"; xp: number };

export function RaceClient({ riddle: today, seconds }: { riddle: { id: string }; seconds: number }) {
  // the riddle's words arrive with the started clock (api/race), not with the page
  const [shown, setShown] = useState<{ text: string; hint: string } | null>(null);
  const riddle = { id: today.id, text: shown?.text ?? "", hint: shown?.hint ?? "" };
  const [pet, setPet] = useState<Pet | null>(null);
  const [petId, setPetId] = useState<string | null>(null);
  const [left, setLeft] = useState(seconds);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<"idle" | "open" | "judging" | "done" | "already">("idle");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(0);

  // the racer: this browser's guest pet, or (12 Nov) any pet of the connected wallet, picked from a list
  const wallet = useWallet();
  const [mine, setMine] = useState<Pet[]>([]);
  useEffect(() => markSeen("race"), []);
  useEffect(() => {
    const s = loadSession();
    const guest = s ? fetch(`/api/pets/of?account=${encodeURIComponent(s.accountId)}`).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets?.filter((p) => p.id === s.petId) ?? []).catch(() => [] as Pet[]) : Promise.resolve([] as Pet[]);
    const owned = wallet.account ? fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[]) : Promise.resolve([] as Pet[]);
    Promise.all([guest, owned]).then(([g, w]) => {
      const all = [...g, ...w.filter((p) => !g.some((x) => x.id === p.id))];
      setMine(all);
      setPetId((id) => (id && all.some((p) => p.id === id) ? id : all[0]?.id ?? s?.petId ?? null));
    });
  }, [wallet.account]);
  useEffect(() => {
    setPet(mine.find((p) => p.id === petId) ?? null);
    setResult(null); setPhase("idle");
    if (!petId) return;
    fetch(`/api/race?pet=${encodeURIComponent(petId)}`).then((r) => r.json()).then((d: { done?: Result | null }) => { if (d.done) { setResult(d.done); setPhase("already"); } }).catch(() => undefined);
  }, [petId, mine]);
  // an owner sign-in for the picked pet: this browser's guest key, else the wallet's one sign-in (no transaction)
  const tokenFor = async (id: string) => {
    const c = cachedToken(id);
    if (c?.kind === "owner") return c.token;
    const g = await guestOwnerToken(id).catch(() => null);
    if (g) return g;
    if (wallet.account) return walletOwnerToken(wallet.account, wallet.signMessage);
    throw new Error("Connect the wallet that owns this pet");
  };

  useEffect(() => {
    if (phase !== "open") return;
    const t = setInterval(() => {
      const l = Math.max(0, seconds - Math.round((Date.now() - started.current) / 1000));
      setLeft(l);
      if (l === 0) { clearInterval(t); submit(""); }
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // the clock starts on the server (it times the answer); the countdown here only shows it
  const start = async () => {
    if (!petId) return;
    setError(null);
    try {
      const token = await tokenFor(petId);
      const r = await fetch("/api/race", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId, token, start: true }) });
      const d = (await r.json()) as { error?: string; elapsed?: number; riddle?: { text: string; hint: string } };
      if (!r.ok) throw new Error(d.error);
      if (d.riddle) setShown({ text: d.riddle.text, hint: d.riddle.hint });
      started.current = Date.now() - (d.elapsed ?? 0);
      setLeft(seconds);
      setPhase("open");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The riddle race could not start");
    }
  };

  const submit = async (answer: string) => {
    if (!petId) return;
    setPhase("judging");
    setError(null);
    try {
      const token = await tokenFor(petId);
      const r = await fetch("/api/race", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ petId, token, answer }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setResult(d);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The riddle race failed");
      setPhase("idle");
    }
  };

  const won = result?.winner === "you";
  return (
    <>
      <PageHero compact eyebrow="Riddle race · today's riddle" tone="coral" art="/town/places/arena.jpg" artAlt="The arena" title={pet ? `Beat ${pet.name} to today's riddle` : "Beat your pet to today's riddle"} lede={`One riddle a day (it changes at 00:00 UTC), the same for every pet, and ${seconds} seconds on the clock. You get one answer. Be right and quicker than your pet and it earns 20 XP for cheering you on; if it beats you, it earns 10. Its answer is thought in a NEAR AI enclave and not charged to its bowl.`}>
        <Badge tone="warn">{seconds} seconds on the clock</Badge>
        <Badge tone="neutral">one riddle race a day</Badge>
      </PageHero>
      <section className="wrap" style={{ paddingBottom: 16 }}><span className="small muted">No answer in time is a miss. Your pet answers after you, and its time is how long its model takes. The go-kart race, the Kibble Grand Prix, is in <a href="/town">the town</a> on Kartwheel Cay.</span></section>
      {error && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone="warn">{error}</Strip></section>}
      <section className="wrap grid" style={{ gridTemplateColumns: "1fr", gap: 24, alignItems: "start", paddingBottom: 72 }}>
        <style>{`@media (min-width: 980px){ .race-cols { grid-template-columns: minmax(0,1fr) 320px !important; } }`}</style>
        <div className="race-cols grid" style={{ gridTemplateColumns: "1fr", gap: 24, alignItems: "start" }}>
          <div className="card stack" style={{ gap: 20 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <Badge tone="private">Riddle no. {riddle.id.replace(/^r0*/, "")}</Badge>
              <span className="num small muted">{phase === "open" ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left` : phase === "idle" ? `${seconds} seconds` : "finished"}</span>
            </div>
            <div aria-hidden style={{ height: 10, borderRadius: 999, background: "var(--cream-200)", overflow: "hidden" }}>
              <div style={{ width: `${phase === "open" ? (100 * left) / seconds : 0}%`, height: "100%", background: left < 10 && phase === "open" ? "var(--coral)" : "var(--kibble)", transition: "width .25s linear" }} />
            </div>
            <p className="display-md" style={{ margin: 0, fontWeight: 500, lineHeight: 1.2, minHeight: 80 }}>{phase === "idle" ? "The riddle appears when you start the clock." : riddle.text}</p>
            {phase === "idle" && (
              !petId ? (
                <div className="stack" style={{ gap: 8 }}><span className="body muted">{wallet.account ? `${wallet.account} has no pets yet.` : "Race a pet you own: connect its NEAR wallet, or adopt one here."}</span><div className="row" style={{ gap: 8 }}>{!wallet.account && <Button onClick={() => { void wallet.connect().catch(() => undefined); }}>Connect wallet</Button>}<Button variant={wallet.account ? "primary" : "secondary"} href="/adopt">Adopt a pet</Button></div></div>
              ) : (
                <div className="row" style={{ gap: 10 }}>{mine.length > 1 && <select className="input" aria-label="Which pet races" value={petId ?? ""} onChange={(e) => setPetId(e.target.value)} style={{ width: "auto" }}>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}<Button onClick={start} disabled={!pet || pet.mood === "asleep"}>{pet?.mood === "asleep" ? `${pet.name} is asleep` : "Start the clock"}</Button></div>
              )
            )}
            {phase === "open" && (
              <form className="row" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
                <input className="input" placeholder="Your answer" aria-label="Your answer" value={draft} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1, minWidth: 0 }} autoFocus />
                <Button type="submit" disabled={!draft.trim()}>Answer</Button>
              </form>
            )}
            {phase === "judging" && <Strip tone="chain" busy>Your answer is in. {pet?.name ?? "Your pet"} is thinking inside its enclave…</Strip>}
            {(phase === "done" || phase === "already") && result && (
              <>
                <div className="stack" style={{ gap: 6, background: won ? "var(--mint-soft)" : result.winner === "pet" ? "var(--coral-soft)" : "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "18px 22px" }}>
                  <span className="label" style={{ color: won ? "var(--mint)" : "var(--coral)" }}>{won ? "You won" : result.winner === "pet" ? `${pet?.name ?? "Your pet"} was faster` : "Nobody got it"}</span>
                  <span className="body">
                    {won ? `You answered correctly in ${(result.human.ms / 1000).toFixed(1)} s. ${pet?.name ?? "Your pet"} earns ${result.xp} XP for cheering (a pet takes at most 100 XP a day from games).` : result.winner === "pet" ? `${pet?.name ?? "Your pet"} got it in ${(result.pet.ms / 1000).toFixed(1)} s. It says you owe it a piece of kibble. It earns ${result.xp} XP.` : "Both of you missed it. Try again tomorrow."}
                  </span>
                  <span className="small muted">Your answer: “{result.human.answer || "(none)"}”{phase === "already" ? " · raced earlier today" : ""}</span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  {result.winner === "pet" && pet && <Button href={`/pet/${pet.id}`}>Pay up: feed {pet.name}</Button>}
                  <Button variant="secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(won ? `I beat my Kibble pet ${pet?.name ?? ""} to today's riddle.` : `My Kibble pet ${pet?.name ?? ""} beat me to today's riddle.`)}&url=${encodeURIComponent("https://playkibble.com/race")}`}>Share</Button>
                </div>
              </>
            )}
          </div>

          <div className="card stack" style={{ alignItems: "center", textAlign: "center", gap: 12 }}>
            {pet ? (
              <>
                <PetSprite src={renderFor(pet)} species={pet.species} mood={pet.mood} name={pet.name} level={pet.level} size="min(220px, 100%)" />
                <span className="display-md">{pet.name}</span>
                {phase === "open" || phase === "judging" ? (
                  <><span className="label muted">{phase === "judging" ? "Thinking in a sealed enclave" : "Waits for your answer, then answers itself"}</span><span className="kb-thinking" aria-label={`${pet.name} is thinking`}><span /><span /><span /></span></>
                ) : result ? (
                  <><div className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "12px 16px" }}>“{result.pet.answer}”</div><span className="num small muted">answered in {(result.pet.ms / 1000).toFixed(1)} s · not charged</span></>
                ) : (
                  <span className="small muted">Waiting for the start.</span>
                )}
                <div className="row" style={{ gap: 6 }}><Badge>Level {pet.level}</Badge><Badge tone="money">{pet.duelWins} duel wins</Badge></div>
              </>
            ) : (
              <span className="body muted">Your pet appears here.</span>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
