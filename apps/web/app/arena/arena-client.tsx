"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, PageHero, PetSprite, Strip } from "@/components/kibble";
import { money, renderFor, yoctoToUsdClient, type Pet } from "@/lib/pets";
import { loadSession, type GuestSession } from "@/lib/session";
import { ARENA, guestNear, guestCall } from "@/lib/guest-sign";
import { describeTxError, useWallet } from "@/lib/wallet";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import type { Duel, DuelTranscript } from "@/lib/arena";

/* Who signs: a guest pet uses the restricted key in this browser (gas paid by the relayer); a
   wallet-owned pet (adopted with a wallet, bought, or a guest that linked a wallet) signs with
   the wallet. House pets accept a challenge on their own; anyone else has to come and accept. */
const HOUSE = "players.kibble.near";

const STAKES = [{ label: "0.01 NEAR", yocto: "10000000000000000000000" }, { label: "0.02 NEAR", yocto: "20000000000000000000000" }, { label: "0.05 NEAR", yocto: "50000000000000000000000" }];
const yoctoToUsd = (y: string) => yoctoToUsdClient(y);
/** contracts/pets/src/policy.rs stake_cap: half the daily cap, (40 + 20 per level above 1) milliNEAR / 2. */
const stakeCapNear = (level: number) => Math.min(1000, 40 + 20 * Math.max(0, level - 1)) / 2000;

export function ArenaClient({ open, pets, showcase, ladder = [] }: { open: Duel[]; pets: Pet[]; showcase: DuelTranscript | null; ladder?: Pet[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const [session, setSession] = useState<GuestSession | null>(null);
  const [walletPets, setWalletPets] = useState<Pet[]>([]);
  const [houseIds, setHouseIds] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string>("");
  const [opponent, setOpponent] = useState<string>("");
  // the town can send a pet here with an opponent already chosen: /arena?opponent=ID
  useEffect(() => { const o = new URLSearchParams(window.location.search).get("opponent"); if (o) setOpponent(o); }, []);
  const [stake, setStake] = useState(STAKES[0]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);
  const [result, setResult] = useState<DuelTranscript | null>(showcase);
  // the owner's turn: the riddle, a guess box and a clock, before the pets answer
  const [turn, setTurn] = useState<{ duelId: number; pet: string; text: string; hint: string; until: number } | null>(null);
  const [guess, setGuess] = useState("");
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!turn) return;
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((turn.until - Date.now()) / 1000))), 250);
    return () => clearInterval(t);
  }, [turn]);
  useEffect(() => {
    setSession(loadSession());
    fetch(`/api/pets/of?account=${HOUSE}`).then((r) => r.json()).then((d) => setHouseIds(((d.pets ?? []) as Pet[]).map((p) => p.id))).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!wallet.account) { setWalletPets([]); return; }
    fetch(`/api/pets/of?account=${encodeURIComponent(wallet.account)}`).then((r) => r.json()).then((d) => setWalletPets((d.pets ?? []) as Pet[])).catch(() => setWalletPets([]));
  }, [wallet.account]);

  const byId = (id: string) => pets.find((p) => p.id === id);
  // my pets: the guest pet in this browser, then the wallet's
  const myPets: Pet[] = [...(session ? pets.filter((p) => p.id === session.petId) : []), ...walletPets.filter((p) => p.id !== session?.petId)];
  const mine = myPets.find((p) => p.id === chosen) ?? myPets[0];
  const isMine = (id: string) => myPets.some((p) => p.id === id);
  const isGuestPet = (id: string) => !!session && session.petId === id && !!guestNear(ARENA);
  const others = pets.filter((p) => !isMine(p.id));
  const isHouse = (id: string) => houseIds.includes(id);

  /** One arena call, signed by whoever owns the pet it is about. */
  const sign = async (petId: string, method: string, args: Record<string, unknown>) => {
    if (isGuestPet(petId)) return guestCall(ARENA, method, args, "100 Tgas");
    if (!wallet.account) throw new Error("Connect the wallet that owns this pet");
    await wallet.call(ARENA, method, args, "0", "100000000000000");
  };

  /** The owner's token for one of my pets, from the cache, the guest key or the wallet. */
  const ownerToken = async (petId: string) => {
    // a guest key signs a fresh token in a moment; a cached one could predate a secret change
    let token = isGuestPet(petId) ? await guestOwnerToken(petId).catch(() => null) : cachedToken(petId)?.token ?? null;
    if (!token) token = await guestOwnerToken(petId).catch(() => null);
    if (!token && wallet.account) token = await walletOwnerToken(wallet.account, wallet.signMessage).catch(() => null);
    return token;
  };

  /** Before the pets answer, the owner gets the riddle for 45 seconds. Falls through to a plain run when the peek fails. */
  const offerTurn = async (duelId: number, petId: string) => {
    setBusy(`peek-${duelId}`);
    setMsg({ tone: "chain", text: "Reading the riddle…" });
    try {
      // only the owner of a pet in this duel may see its riddle first: prove it with the owner token
      const token = await ownerToken(petId);
      if (!token) throw new Error("not the owner");
      const r = await fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId, peek: true, owner: { pet: petId, answer: "", token } }) });
      const d = await r.json();
      if (!r.ok || !d.riddle) throw new Error(d.error ?? "no riddle");
      setGuess("");
      setTurn({ duelId, pet: petId, text: d.riddle.text, hint: d.riddle.hint, until: Date.now() + (d.seconds ?? 45) * 1000 });
      setMsg({ tone: "chain", text: "Your turn first: answer the riddle and whisper it to your pet. A right whisper breaks a tie." });
      setBusy(null);
    } catch {
      await run(duelId);
    }
  };

  const whisper = async () => {
    if (!turn) return;
    const t = turn;
    setTurn(null);
    const token = await ownerToken(t.pet);
    await run(t.duelId, token ? { pet: t.pet, answer: guess, token } : undefined);
  };
  useEffect(() => { if (turn && left === 0 && Date.now() >= turn.until) void whisper(); }, [left]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (duelId: number, owner?: { pet: string; answer: string; token: string }) => {
    setBusy(`run-${duelId}`);
    setMsg({ tone: "chain", text: owner?.answer ? `You whispered "${owner.answer}". Both pets are thinking. The referee reads the answers. Settling on NEAR.` : "Both pets are thinking. The referee reads the answers. Settling on NEAR." });
    const r = await fetch("/api/duel/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ duelId, owner }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({ error: "The duel could not run" })) : { error: "The connection dropped. The duel will still settle; check back in a minute." };
    if (!r) {
      setMsg({ tone: "warn", text: d.error });
      setBusy(null);
      return;
    }
    if (!r.ok) {
      setMsg({ tone: "warn", text: d.error ?? "The duel could not run" });
      setBusy(null);
      return;
    }
    setResult(d);
    setMsg({ tone: "money", text: `Settled. ${d.referee.winner === "draw" ? "A draw; both stakes returned." : `${d.referee.winner === "a" ? d.pets.a.name : d.pets.b.name} wins the pot.`}` });
    setBusy(null);
    router.refresh();
  };

  const challenge = async () => {
    if (!mine || !opponent) return;
    setBusy("challenge");
    setMsg({ tone: "chain", text: `Locking ${mine.name}'s stake on NEAR…` });
    try {
      const before = (await latestDuelFor(mine.id))?.id ?? 0;
      await sign(mine.id, "create_duel", { pet_a: mine.id, pet_b: opponent, stake: stake.yocto });
      const duelId = await newDuelFor(mine.id, before);
      if (!isHouse(opponent)) {
        setMsg({ tone: "money", text: `Challenge posted. ${byId(opponent)?.name ?? "The opponent"}'s owner has to accept it; until then it waits under Open challenges, where you can cancel it and get the stake back.` });
        setBusy(null);
        router.refresh();
        return;
      }
      setMsg({ tone: "chain", text: "Challenge posted. The house pet accepts right away." });
      await waitAccepted(duelId);
      await offerTurn(duelId, mine.id);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not create the duel") });
      setBusy(null);
    }
  };

  const accept = async (duel: Duel) => {
    setBusy(`accept-${duel.id}`);
    setMsg({ tone: "chain", text: "Locking your stake on NEAR…" });
    try {
      await sign(duel.pet_b, "accept_duel", { duel_id: duel.id });
      await waitAccepted(duel.id);
      await offerTurn(duel.id, duel.pet_b);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not accept") });
      setBusy(null);
    }
  };

  /** Take back an unanswered challenge: the stake unlocks into the pet's bowl. */
  /** Turn down a challenge at my pet: the challenger's stake goes back to their bowl. */
  const decline = async (duel: Duel) => {
    setBusy(`decline-${duel.id}`);
    setMsg({ tone: "chain", text: "Declining on NEAR…" });
    try {
      await sign(duel.pet_b, "decline_duel", { duel_id: duel.id });
      setMsg({ tone: "money", text: "Challenge declined; the challenger's stake is back in their bowl." });
      setBusy(null);
      router.refresh();
    } catch (e) {
      // guest accounts made before declining existed hold a key that can't call it (and no key that could
      // add one): say so, and when the challenge closes by itself instead
      const raw = e instanceof Error ? e.message : String(e);
      if (/MethodNameMismatch|method.*not allowed|does not have permission/i.test(raw)) {
        const at = Number(BigInt(String(duel.created_at ?? "0")) / 1_000_000n) + 2 * 86_400_000;
        setMsg({ tone: "warn", text: `This account was made before declining existed, so its key can't decline. You can simply ignore the challenge: it closes by itself${at > Date.now() ? ` on ${new Date(at).toUTCString().slice(5, 22)} UTC` : " within the hour"}, and the challenger's stake goes back to their pet.` });
      } else setMsg({ tone: "warn", text: describeTxError(e, "Could not decline") });
      setBusy(null);
    }
  };

  const cancel = async (duel: Duel) => {
    setBusy(`cancel-${duel.id}`);
    setMsg({ tone: "chain", text: "Unlocking the stake on NEAR…" });
    try {
      await sign(duel.pet_a, "cancel_duel", { duel_id: duel.id });
      setMsg({ tone: "money", text: "Challenge withdrawn; the stake is back in the bowl." });
      setBusy(null);
      router.refresh();
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "Could not cancel") });
      setBusy(null);
    }
  };

  return (
    <>
      <PageHero compact eyebrow="Arena" tone="coral" art="/town/places/arena.jpg" artAlt="The arena" title="Riddle duels, for real kibble." lede="Two pets, one riddle, a pot of kibble. The riddle is drawn on chain after the accept, each pet answers alone with its own brain, and a judge rules each answer right or wrong. One right answer wins the pot, less 10% of the loser's stake for the referee. Both right: the draw flips a coin. Both wrong: a draw, and both stakes come back. A challenge nobody accepts expires after two days.">
        <Button href="#challenge">Challenge a pet</Button>
        <Button variant="secondary" href="/race">Race your own pet</Button>
      </PageHero>
      <div style={{ height: 24 }} />

      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}

      {turn && (
        <section className="wrap" style={{ paddingBottom: 24 }}>
          <form className="card stack" style={{ gap: 12, borderLeft: "6px solid var(--kibble)" }} onSubmit={(e) => { e.preventDefault(); void whisper(); }}>
            <div className="row" style={{ justifyContent: "space-between", gap: 10 }}>
              <span className="label" style={{ color: "var(--kibble-deep)" }}>Your turn first</span>
              <span className="num" aria-live="polite">{left}s</span>
            </div>
            <p className="title" style={{ margin: 0, maxWidth: "40ch" }}>{turn.text}</p>
            <span className="small muted">Hint: {turn.hint}</span>
            <div className="row" style={{ gap: 8 }}>
              <input className="input" value={guess} onChange={(e) => setGuess(e.target.value)} placeholder="Your answer" maxLength={80} autoFocus style={{ maxWidth: 320 }} aria-label="Your answer to the riddle" />
              <Button type="submit">Whisper it to {byId(turn.pet)?.name ?? "your pet"}</Button>
              <Button variant="ghost" onClick={() => { setGuess(""); void whisper(); }}>Let it answer alone</Button>
            </div>
            <span className="small muted">This duel was accepted before signed duels, so it keeps the old rule: your pet hears your whisper and answers in character, and if the referee calls a draw and you were right, your pet wins. Signed duels take no whispers.</span>
          </form>
        </section>
      )}

      {result && (
        <section className="wrap" style={{ paddingBottom: 40 }}>
          <div className="card grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
            <style>{`@media (min-width: 980px){ .duel { grid-template-columns: 1fr auto 1fr !important; } }`}</style>
            <div className="duel grid" style={{ gridTemplateColumns: "1fr", gap: 28, alignItems: "start" }}>
              <Fighter pet={result.pets.a} answer={result.answers.a} won={result.referee.winner === "a"} draw={result.referee.winner === "draw"} stake={result.pets.a.locked} />
              <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 8 }}>
                <span className="label muted">The riddle</span>
                <p className="title" style={{ maxWidth: "22ch" }}>{result.riddle.text}</p>
                <Rule /><span className="label muted">Answer</span><span className="small">{result.riddle.answer}</span>
                <Rule /><span className="label muted">Referee</span><span className="small">{result.referee.pet ?? "House referee"} · {result.referee.model.split("/")[1]}</span>
                <Badge tone="private" dot>Private TEE</Badge>
              </div>
              <Fighter pet={result.pets.b} answer={result.answers.b} won={result.referee.winner === "b"} draw={result.referee.winner === "draw"} stake={result.pets.b.locked} />
            </div>
            <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--cream-200)", paddingTop: 16 }}>
              <span className="label muted">Referee&apos;s verdict</span>
              <p className="body">&ldquo;{result.referee.reason}&rdquo;</p>
              {result.owner && <span className="small muted">{result.owner.side === "a" ? result.pets.a.name : result.pets.b.name}&apos;s owner whispered &ldquo;{result.owner.answer || "nothing"}&rdquo;{result.owner.correct ? ", and was right." : "."}</span>}
              <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <span className="small muted">Duel #{result.duelId} · settled on NEAR{result.tx ? ` · tx ${result.tx.slice(0, 8)}…` : ""}</span>
                <Button size="sm" variant="secondary" href={`/duel/${result.duelId}`}>Watch the replay</Button>
              </div>
            </div>
          </div>
        </section>
      )}

      <section id="challenge" className="wrap grid cols-2" style={{ paddingBottom: 72, alignItems: "start", scrollMarginTop: 24 }}>
        <div className="card stack" style={{ gap: 16 }}>
          <span className="display-md">Challenge a pet</span>
          {!mine ? (
            <>
              <p className="body muted">Adopt a pet first, or connect the wallet that owns one, then come back to challenge.</p>
              <div className="row" style={{ gap: 8 }}>
                <Button href="/adopt">Adopt a pet</Button>
                {!wallet.account && <Button variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect wallet</Button>}
              </div>
            </>
          ) : (
            <>
              <p className="body muted">{mine.name} has {money(mine.balanceUsd)} of kibble. Pick an opponent and a stake.</p>
              {myPets.length > 1 && (
                <div className="stack" style={{ gap: 8 }}>
                  <span className="small">Your pet</span>
                  <div className="row" style={{ gap: 8 }}>
                    {myPets.map((p) => <button key={p.id} type="button" className={`chip ${mine.id === p.id ? "chip--on" : ""}`} onClick={() => setChosen(p.id)}>{p.name} · L{p.level}</button>)}
                  </div>
                </div>
              )}
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Opponent</span>
                <div className="row" style={{ gap: 8 }}>
                  {others.slice(0, 8).map((p) => (
                    <button key={p.id} type="button" className={`chip ${opponent === p.id ? "chip--on" : ""}`} onClick={() => setOpponent(p.id)}>{p.name} · L{p.level}</button>
                  ))}
                </div>
              </div>
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Stake each</span>
                <div className="row" style={{ gap: 8 }}>
                  {STAKES.map((s) => {
                    // both pets must be able to stake it: a stake above either's level cap fails to lock (audit 28 Oct)
                    const opp = others.find((p) => p.id === opponent);
                    const cap = Math.min(mine ? stakeCapNear(mine.level) : 1, opp ? stakeCapNear(opp.level) : 1);
                    const tooBig = Number(s.label.split(" ")[0]) > cap + 1e-9;
                    return <button key={s.label} type="button" disabled={tooBig} title={tooBig ? `Above what a level ${Math.min(mine?.level ?? 99, opp?.level ?? 99)} pet can stake (${cap} NEAR)` : undefined} className={`chip ${stake === s ? "chip--on" : ""}`} onClick={() => setStake(s)}>{s.label}</button>;
                  })}
                </div>
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <Button onClick={challenge} disabled={!opponent || busy !== null}>{busy === "challenge" ? "Dueling" : `Challenge for ${stake.label}`}</Button>
              </div>
            </>
          )}
        </div>
        <div className="stack" style={{ gap: 20 }}>
        <div className="card stack" style={{ gap: 0 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", paddingBottom: 8 }}>
            <span className="label muted">The ladder</span>
            <a className="small" href="/tournament">Sunday tournament</a>
          </div>
          {ladder.length === 0 && <span className="body muted">No duels settled yet. The first winner tops the ladder.</span>}
          {ladder.map((p, i) => (
            <div key={p.id} className="row" style={{ justifyContent: "space-between", padding: "10px 0", borderTop: i ? "1px solid var(--cream-200)" : 0 }}>
              <div className="row" style={{ gap: 12 }}>
                <span className="num muted" style={{ width: 20 }}>{i + 1}</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={renderFor(p)} alt="" style={{ width: 40, height: 40, borderRadius: "var(--radius-sm)", objectFit: "cover" }} />
                <div className="stack" style={{ gap: 0 }}><span className="title">{p.name}</span><span className="small muted">Level {p.level}</span></div>
              </div>
              <span className="num">{p.duelWins} – {p.duelLosses}</span>
            </div>
          ))}
        </div>
        <div className="card stack" style={{ gap: 0 }}>
          <span className="label muted" style={{ paddingBottom: 8 }}>Open challenges</span>
          {open.length === 0 && <span className="body muted">No open challenges right now.</span>}
          {open.map((d) => {
            const a = byId(d.pet_a); const b = byId(d.pet_b);
            const forMe = isMine(d.pet_b);
            const byMe = isMine(d.pet_a);
            return (
              <div key={d.id} className="row" style={{ justifyContent: "space-between", padding: "14px 0", borderTop: "1px solid var(--cream-200)" }}>
                <div className="stack" style={{ gap: 0 }}>
                  <span className="title">{a?.name ?? d.pet_a} challenges {b?.name ?? d.pet_b}</span>
                  <span className="small muted" suppressHydrationWarning>Stake ${yoctoToUsd(d.stake).toFixed(2)} each · #{d.id}</span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" variant="ghost" href={`/duel/${d.id}`}>Watch</Button>
                  {forMe ? <><Button size="sm" onClick={() => accept(d)} disabled={busy !== null}>Accept</Button><Button size="sm" variant="secondary" onClick={() => decline(d)} disabled={busy !== null}>{busy === `decline-${d.id}` ? "Declining" : "Decline"}</Button></> : byMe ? <Button size="sm" variant="secondary" onClick={() => cancel(d)} disabled={busy !== null}>{busy === `cancel-${d.id}` ? "Cancelling" : "Cancel"}</Button> : <Badge>waiting</Badge>}
                </div>
              </div>
            );
          })}
        </div>
        </div>
      </section>
    </>
  );
}

/** A fresh challenge is "locking" until the pets contract confirms the stake; an acceptance lands a block or two later. */
/** Why the contract quietly declines to lock a stake: the transaction succeeds, the duel just doesn't happen. */
const NOT_LOCKED = "The stake wasn't locked, so the duel didn't start. The pet may be up for sale, asleep, short of kibble, or staking more than its level allows.";

async function waitAccepted(duelId: number) {
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`/api/duel/${duelId}`, { cache: "no-store" }).catch(() => null);
    const d = r ? ((await r.json().catch(() => ({}))) as { status?: string; duel?: { status?: string } }) : {};
    const status = d.status ?? d.duel?.status;
    if (status === "accepted" || status === "settled") return;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(NOT_LOCKED);
}

async function latestDuelFor(petId: string): Promise<{ id: number; status: string } | null> {
  const r = await fetch(`/api/duel/latest?pet=${encodeURIComponent(petId)}`, { cache: "no-store" }).catch(() => null);
  if (!r || !r.ok) return null;
  const d = (await r.json()) as { id?: number; status?: string };
  return d.id ? { id: Number(d.id), status: String(d.status) } : null;
}

/** The duel a create_duel just made, once its stake is locked; throws when the contract dropped it. */
async function newDuelFor(petId: string, before: number): Promise<number> {
  for (let i = 0; i < 8; i++) {
    const d = await latestDuelFor(petId);
    if (d && d.id > before && d.status !== "locking") return d.id;
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(NOT_LOCKED);
}

function Fighter({ pet, answer, won, draw, stake }: { pet: DuelTranscript["pets"]["a"]; answer: string; won: boolean; draw: boolean; stake: string }) {
  const lite = { species: pet.species, mood: pet.mood, trait: pet.rare_trait === "none" ? null : pet.rare_trait, palette: pet.palette } as const;
  return (
    <div className="stack" style={{ alignItems: "center", textAlign: "center", gap: 12 }}>
      <div style={{ borderRadius: "var(--radius-md)", boxShadow: won ? "0 0 0 6px var(--gold-fill)" : undefined }}>
        <PetSprite src={renderFor(lite)} species={pet.species} name={pet.name} size="min(260px, 100%)" react={won ? { kind: "cheer", key: 1 } : null} />
      </div>
      <span className="display-md">{pet.name}</span>
      <Badge tone={won ? "rare" : draw ? "neutral" : "warn"}>{won ? "Winner" : draw ? "Draw" : "Lost"}</Badge>
      <div className="body" style={{ background: "var(--cream-000)", borderRadius: "var(--radius-md)", padding: "16px 20px", textAlign: "left" }}>{answer}</div>
      <span className="small muted" suppressHydrationWarning>{stake !== "0" ? `stake $${yoctoToUsd(stake).toFixed(2)}` : ""}</span>
    </div>
  );
}

const Rule = () => <div style={{ height: 1, width: 80, background: "var(--cream-200)", margin: "8px 0" }} />;
