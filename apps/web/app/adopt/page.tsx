"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { generateKey } from "near-kit";
import { Badge, Button, Nav, PageHero, PetSprite, Strip } from "@/components/kibble";
import { THOUGHT_NEAR, namePool } from "@/lib/pets";
import { loadSession, saveSession } from "@/lib/session";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";

/* Three ways in: a sponsored guest account (no wallet, during the hackathon), a connected wallet
   that pays the mint fee and the first bowl itself (the contract's mint fee + the food), or Telegram, where
   Stars pay for the same guest account and pet (app/tg). */
const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";
/** The contract's mint fee, read when the page opens (get_config), so the price follows the admin's
    setting; 0.3 NEAR until then. Anything above the fee goes into the bowl, so a stale value never loses money. */
const MINT_FEE_DEFAULT = 0.3;
const WALLET_FOOD = [0.2, 0.5, 1] as const;

type Rolled = { id: string; name: string; species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob"; palette: string; personality_id: string; rare_trait: string; kibble: number };

export default function Adopt() {
  const router = useRouter();
  const [MINT_FEE, setMintFee] = useState(MINT_FEE_DEFAULT);
  useEffect(() => {
    const args = btoa(JSON.stringify({}));
    fetch("https://rpc.mainnet.fastnear.com", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: "get_config", args_base64: args } }) })
      .then((r) => r.json())
      .then((j: { result?: { result?: number[] } }) => {
        if (!j.result?.result) return;
        const c = JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as { mint_fee?: string };
        if (c.mint_fee) setMintFee(Number(BigInt(c.mint_fee) / 10n ** 18n) / 1e6);
      })
      .catch(() => undefined);
  }, []);
  const [name, setName] = useState("");
  const [nick, setNick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rolled, setRolled] = useState<{ pet: Rolled; accountId: string; mintTx: string } | null>(null);
  const wallet = useWallet();
  const [mode, setMode] = useState<"sponsored" | "wallet" | "telegram">("sponsored");
  // one sponsored pet per person each month: a browser that adopted one recently starts on "My wallet"
  const [sponsoredUntil, setSponsoredUntil] = useState<number | null>(null);
  useEffect(() => {
    const s = loadSession();
    const until = s?.accountId.endsWith(".guests.kibble.near") && s.createdAt ? s.createdAt + 30 * 24 * 60 * 60 * 1000 : 0;
    if (until > Date.now()) { setSponsoredUntil(until); setMode("wallet"); }
  }, []);
  const [food, setFood] = useState<number>(WALLET_FOOD[0]);

  const adoptWithWallet = async () => {
    setBusy(true);
    setError(null);
    try {
      const account = wallet.account ?? (await wallet.connect());
      if (!account) throw new Error("Connect a wallet first");
      const before = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()) as { pets?: Array<{ id: string }> }).pets ?? [];
      const outcome = (await wallet.call(PETS, "mint", { name: name.trim() }, nearToYocto(MINT_FEE + food), "60000000000000")) as { transaction?: { hash?: string } } | undefined;
      // the new pet is the one that was not there before
      let mine: Array<Rolled & { id: string }> = [];
      for (let i = 0; i < 6 && !mine.some((p) => !before.some((b) => b.id === p.id)); i++) {
        await new Promise((r) => setTimeout(r, 1500));
        mine = (((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()) as { pets?: Array<Rolled & { id: string }> }).pets ?? []);
      }
      const pet = mine.filter((p) => !before.some((b) => b.id === p.id)).sort((a, b) => Number(b.id) - Number(a.id))[0];
      if (!pet) throw new Error("The mint went through but the pet has not shown up yet. Open My pets in a moment.");
      fetch(`/api/pet/${pet.id}/welcome`, { method: "POST" }).catch(() => undefined);
      setRolled({ pet, accountId: account, mintTx: outcome?.transaction?.hash ?? "" });
    } catch (e) {
      setError(describeTxError(e, "The adoption did not go through"));
    } finally {
      setBusy(false);
    }
  };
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
      if (!r.ok) {
        if (d.limited) { setSponsoredUntil(Date.now() + 30 * 24 * 60 * 60 * 1000); setMode("wallet"); }
        throw new Error(d.error ?? "Something went wrong");
      }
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
            A {p.palette} {p.species} with the {cap(p.personality_id)} personality{trait ? ` and a rare ${trait}` : ""}. It belongs to <span className="num">{rolled.accountId}</span> and starts with {p.kibble} of 8 kibble.
          </p>
          <div className="row" style={{ justifyContent: "center", gap: 8 }}>
            {trait && <Badge tone="rare">{cap(trait)}</Badge>}
            <Badge tone="money" dot>Live on NEAR mainnet</Badge>
          </div>
          <div className="row" style={{ justifyContent: "center" }}>
            <Button size="lg" onClick={() => router.push(`/pet/${p.id}`)}>Meet {p.name}</Button>
          </div>
          <p className="small muted" style={{ maxWidth: "48ch" }}>
            {rolled.accountId.endsWith(".guests.kibble.near")
              ? `Your pet's keys are saved in this browser. Keep this device, or link a wallet from the pet page later so you can reach ${p.name} from anywhere.`
              : `${p.name} is an NFT in your wallet. On its page, sign a message with the wallet to talk to it. Judge has a riddle duel waiting for it in the arena.`}
          </p>
        </section>
      </>
    );
  }

  return (
    <>
      <Nav />
      <PageHero eyebrow="Adopt a pet" tone="gold" art="/town/places/lawn.jpg" title="Name it, and it is yours." lede="No wallet, no sign-up. We make a game account for your pet on NEAR and put the first kibble in its bowl. You can link a real wallet later." />
      <section className="wrap grid cols-2" style={{ alignItems: "start", gap: 32, paddingTop: 24, paddingBottom: 72 }}>
        <div className="stack" style={{ gap: 24 }}>

          <form className="card stack" style={{ gap: 24 }} onSubmit={(e) => { e.preventDefault(); if (mode === "wallet") adoptWithWallet(); else adopt(); }}>
            <div className="stack" style={{ gap: 8 }}>
              <label className="small" htmlFor="petname">Pet name</label>
              <div className="row">
                <input className="input" id="petname" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} style={{ flex: 1 }} disabled={busy} placeholder="Give your pet a name" autoComplete="off" />
                <Button variant="secondary" size="sm" onClick={() => setName(namePool[Math.floor(Math.random() * namePool.length)])}>Random</Button>
              </div>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="small">Who pays the first bowl</span>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="How to adopt">
                <button type="button" role="radio" aria-checked={mode === "sponsored"} className={`chip ${mode === "sponsored" ? "chip--on" : ""}`} onClick={() => setMode("sponsored")} disabled={busy || sponsoredUntil !== null}>Sponsored · no wallet</button>
                <button type="button" role="radio" aria-checked={mode === "wallet"} className={`chip ${mode === "wallet" ? "chip--on" : ""}`} onClick={() => setMode("wallet")} disabled={busy}>My wallet</button>
                <button type="button" role="radio" aria-checked={mode === "telegram"} className={`chip kb-chip-tg ${mode === "telegram" ? "chip--on" : ""}`} onClick={() => setMode("telegram")} disabled={busy}>✈ In Telegram · Stars</button>
              </div>
              <span className="small muted">
                {sponsoredUntil
                  ? `You have had your sponsored pet this month. Adopt with your wallet now, or come back on ${new Date(sponsoredUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long" })} for another.`
                  : "One sponsored pet per person each month, and five a day for everyone. After that, adopt with your own wallet."}
              </span>
            </div>
            {mode === "sponsored" ? (
              <>
                <div className="stack" style={{ gap: 8 }}>
                  <label className="small" htmlFor="nick">Account nickname <span className="muted">(optional)</span></label>
                  <input className="input" id="nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder={slug} disabled={busy} />
                  <span className="small muted">Your pet&apos;s account will be <span className="num">{slug}.guests.kibble.near</span></span>
                </div>
                <span className="small muted">The first bowl is on us: 0.2 NEAR, about 250 conversations. One sponsored pet per person each month, while the shelter&apos;s budget lasts.</span>
              </>
            ) : mode === "telegram" ? (
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Adopt inside Telegram, paid with Telegram Stars</span>
                <span className="small muted">Open @{TG_BOT}, tap Play, and adopt there. Your Stars pay for the same thing as here: we create a NEAR account for your pet (<span className="num">yourname.guests.kibble.near</span>), mint it on NEAR and fill its first bowl. The keys to that account are made on your phone and stay there; you can link your own NEAR wallet later.</span>
              </div>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Starting kibble</span>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="Starting kibble">
                  {WALLET_FOOD.map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={food === f} className={`chip ${food === f ? "chip--on" : ""}`} onClick={() => setFood(f)} disabled={busy}>{f} NEAR · about {Math.round(f / THOUGHT_NEAR)} thoughts</button>
                  ))}
                </div>
                <span className="small muted">The pet is minted to <span className="num">{wallet.account ?? "your wallet"}</span>. One transaction: {MINT_FEE} NEAR mint fee plus {food} NEAR into the bowl, {(MINT_FEE + food).toFixed(1)} NEAR in all. The bowl is the pet&apos;s own money; retire it and the kibble comes back.</span>
              </div>
            )}
            {error && <Strip tone="warn">{error}</Strip>}
            <div className="row" style={{ justifyContent: "space-between", paddingTop: 8, borderTop: "1px solid var(--cream-200)" }}>
              <span className="small muted">{mode === "sponsored" ? "Takes about five seconds. Two transactions on NEAR." : mode === "telegram" ? "Opens Telegram. The pet is minted on NEAR once the Stars are paid." : wallet.account ? "One transaction, signed in your wallet." : "Your wallet opens to connect, then to sign."}</span>
              {mode === "telegram" ? (
                <Button size="lg" href={`https://t.me/${TG_BOT}`}>Open @{TG_BOT}</Button>
              ) : (
                <Button size="lg" type="submit" disabled={busy || name.trim().length < 2}>{busy ? (mode === "wallet" ? "Confirm in your wallet" : "Rolling your pet") : `Adopt ${name.trim() || "your pet"}`}</Button>
              )}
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
