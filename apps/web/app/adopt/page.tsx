"use client";

import { useNameFree } from "@/lib/use-name-free";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { generateKey } from "near-kit";
import { Badge, Button, Nav, PetSprite, Strip } from "@/components/kibble";
import { THOUGHT_NEAR, namePool } from "@/lib/pets";
import { saveSession } from "@/lib/session";
import { describeTxError, nearToYocto, useWallet } from "@/lib/wallet";
import { PETS } from "@/lib/guest-sign";
import { tinted } from "@/lib/palette";
import { loadSdk } from "../tg/tg-client";
import { StarsSheet, type StarsItem } from "../tg/stars-sheet";
import "../tg/tg.css";
import "./adopt.css";

/* Three ways in: a connected wallet that pays the mint fee and the first bowl itself (the contract's
   mint fee + the food), Telegram Stars in the Mini App (the shelter makes a NEAR account and mints),
   or a single-use adoption code, which makes a sponsored guest account with no wallet (option C:
   a quiet "Have an adoption code?" link; a ?code= link opens it filled in). */
const TG_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "PlayKibbleBot";
/** The contract's mint fee, read when the page opens (get_config), so the price follows the admin's
    setting; 0.3 NEAR until then. Anything above the fee goes into the bowl, so a stale value never loses money. */
const MINT_FEE_DEFAULT = 0.3;
const WALLET_FOOD = [0.2, 0.5, 1] as const;

type Rolled = { id: string; name: string; species: "cat" | "pup" | "frog" | "owl" | "bot" | "blob"; palette: string; personality_id: string; rare_trait: string; kibble: number };

export default function Adopt() {
  const router = useRouter();
  const [MINT_FEE, setMintFee] = useState(MINT_FEE_DEFAULT);
  // exact yocto from the contract (the deposit is summed in yocto, never in floats), and its least food
  // inside the Telegram Mini App the Stars option pays right here (Telegram's own sheet), not via a link to the bot
  const [inTelegram, setInTelegram] = useState(false);
  const [stars, setStars] = useState<{ items: StarsItem[]; gifts: boolean } | null>(null);
  const [starsOpen, setStarsOpen] = useState(false);
  useEffect(() => {
    loadSdk().then((wa) => {
      if (!wa?.initData) return;
      setInTelegram(true);
      setMode((m) => (m === "wallet" ? "telegram" : m));
      fetch("/api/stars/catalogue").then((r) => r.json()).then((j: { items: StarsItem[]; gifts: boolean }) => setStars(j)).catch(() => undefined);
    }).catch(() => undefined);
  }, []);
  const [mintYocto, setMintYocto] = useState<bigint>(BigInt(Math.round(MINT_FEE_DEFAULT * 1e6)) * 10n ** 18n);
  const [minFood, setMinFood] = useState(0.2);
  useEffect(() => {
    const args = btoa(JSON.stringify({}));
    fetch("https://rpc.mainnet.fastnear.com", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: PETS, method_name: "get_config", args_base64: args } }) })
      .then((r) => r.json())
      .then((j: { result?: { result?: number[] } }) => {
        if (!j.result?.result) return;
        const c = JSON.parse(new TextDecoder().decode(new Uint8Array(j.result.result))) as { mint_fee?: string; min_food?: string };
        if (c.mint_fee) { setMintFee(Number(BigInt(c.mint_fee) / 10n ** 18n) / 1e6); setMintYocto(BigInt(c.mint_fee)); }
        if (c.min_food) setMinFood(Number(BigInt(c.min_food) / 10n ** 18n) / 1e6);
      })
      .catch(() => undefined);
  }, []);
  const [name, setName] = useState("");
  const [nick, setNick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rolled, setRolled] = useState<{ pet: Rolled; accountId: string; mintTx: string } | null>(null);
  const wallet = useWallet();
  // wallet or Telegram Stars; a free pet only with an adoption code (option C, Isaac 26 Oct): a quiet
  // "Have an adoption code?" link opens the code field, and a ?code= link opens it filled in
  const [mode, setMode] = useState<"wallet" | "telegram" | "code">("wallet");
  const [code, setCode] = useState("");
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("code");
    if (c) { setCode(c.toUpperCase()); setMode("code"); }
  }, []);
  const [foodPick, setFood] = useState<number>(WALLET_FOOD[0]);
  // never below the contract's least starting food
  const food = Math.max(foodPick, minFood);
  // the contract's rule for names (ASCII letters, digits, spaces, apostrophes, dashes; 2 to 24)
  const nameFree = useNameFree(name);
  const nameOk = /^[A-Za-z0-9 '-]{2,24}$/.test(name.trim()) && nameFree !== false;

  const adoptWithWallet = async () => {
    setBusy(true);
    setError(null);
    try {
      const account = wallet.account ?? (await wallet.connect());
      if (!account) throw new Error("Connect a wallet first");
      const before = ((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()) as { pets?: Array<{ id: string }> }).pets ?? [];
      const outcome = (await wallet.call(PETS, "mint", { name: name.trim() }, (mintYocto + BigInt(nearToYocto(food))).toString(), "60000000000000")) as { transaction?: { hash?: string } } | undefined;
      // the new pet is the one that was not there before
      let mine: Array<Partial<Rolled> & { id: string; name: string; species: Rolled["species"]; palette: string; kibble: number }> = [];
      for (let i = 0; i < 6 && !mine.some((p) => !before.some((b) => b.id === p.id)); i++) {
        await new Promise((r) => setTimeout(r, 1500));
        mine = (((await (await fetch(`/api/pets/of?account=${encodeURIComponent(account)}`)).json()) as { pets?: typeof mine }).pets ?? []);
      }
      const found = mine.filter((p) => !before.some((b) => b.id === p.id)).sort((a, b) => Number(b.id) - Number(a.id))[0];
      if (!found) throw new Error("The mint went through but the pet has not shown up yet. Open My pets in a moment.");
      // /api/pets/of gives the app's shape (personality, trait); the born screen reads the contract's
      // (personality_id, rare_trait), as the code and Stars paths return it
      const raw = found as unknown as { personality?: string; trait?: string | null };
      const pet: Rolled = { id: found.id, name: found.name, species: found.species, palette: found.palette, personality_id: found.personality_id ?? raw.personality ?? "", rare_trait: found.rare_trait ?? raw.trait ?? "none", kibble: found.kibble };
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
        body: JSON.stringify({ nick: slug, name, petsKey: String(petsPair.publicKey), arenaKey: String(arenaPair.publicKey), code: code.trim() }),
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
          <div className="ad-born">
            <span className="ad-born__rug" aria-hidden="true" />
            <PetSprite src={tinted(`/pets/${p.species}-${trait ?? "fed"}.webp`, p.species, p.palette)} species={p.species} name={p.name} size="min(320px, 100%)" onClick={() => {}} />
          </div>
          <h1 className="display-xl">{p.name}</h1>
          <p className="body-lg muted" style={{ maxWidth: "40ch" }}>
            A {p.species} with the {cap(p.personality_id)} personality{trait ? ` and a rare ${trait}` : ""}. It belongs to <span className="num">{rolled.accountId}</span> and starts with {p.kibble} of 8 kibble.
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
              : `${p.name} is an NFT in your wallet. To talk to it, sign in on its page: one signed message, no transaction, and it opens all your pets for 30 days. Judge has a riddle duel waiting for it in the arena.`}
          </p>
        </section>
      </>
    );
  }

  return (
    <>
      <Nav />
      <section className="wrap ad-nursery" aria-label="Adopt a pet">
        <div className="ad-nursery__text">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Adopt a pet</span>
          <h1 className="display-xl">Name it, and it is yours.</h1>
          <p className="body-lg muted">Mint it with your NEAR wallet, or pay with Telegram Stars and we make a NEAR account for it. Have an adoption code? Your first pet is on us.</p>
          <ol className="ad-steps">
            <li><b>1</b>Name it</li>
            <li><b>2</b>Choose how</li>
            <li><b>3</b>Meet it</li>
          </ol>
        </div>
        <div className="ad-nursery__room" role="img" aria-label="Six kinds of pet. Which one you get is rolled when it is born.">
          {(["cat", "pup", "frog", "owl", "bot", "blob"] as const).map((sp, k) => (
            <span key={sp} className="ad-cushion" style={{ animationDelay: `${k * 0.25}s` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/pets/${sp}-fed.webp`} alt="" width={96} height={96} />
            </span>
          ))}
          <span className="ad-nursery__note">Which one is yours is rolled at birth</span>
        </div>
      </section>
      <section className="wrap grid cols-2" style={{ alignItems: "start", gap: 32, paddingTop: 24, paddingBottom: 72 }}>
        <div className="stack" style={{ gap: 24 }}>

          <form className="card stack" style={{ gap: 24 }} onSubmit={(e) => { e.preventDefault(); if (mode === "wallet") adoptWithWallet(); else adopt(); }}>
            <div className="stack" style={{ gap: 8 }}>
              <label className="small" htmlFor="petname">Pet name</label>
              <div className="row">
                <input className="input" id="petname" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} style={{ flex: 1 }} disabled={busy} placeholder="Give your pet a name" autoComplete="off" />
                <Button variant="secondary" size="sm" onClick={() => setName(namePool[Math.floor(Math.random() * namePool.length)])}>Random</Button>
              </div>
              {name.trim().length > 0 && !nameOk && <span className="small muted">{nameFree === false ? "Another pet already has that name. Every pet's name is its own, so pick a different one." : "Use 2 to 24 plain letters, digits, spaces, apostrophes or dashes."}</span>}
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="small">How you adopt</span>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="How to adopt">
                <button type="button" role="radio" aria-checked={mode === "wallet"} className={`chip ${mode === "wallet" ? "chip--on" : ""}`} onClick={() => setMode("wallet")} disabled={busy}>My wallet</button>
                <button type="button" role="radio" aria-checked={mode === "telegram"} className={`chip kb-chip-tg ${mode === "telegram" ? "chip--on" : ""}`} onClick={() => setMode("telegram")} disabled={busy}>✈ In Telegram · Stars</button>
              </div>
            </div>
            {mode === "code" ? (
              <>
                <div className="stack" style={{ gap: 8 }}>
                  <label className="small" htmlFor="code">Adoption code</label>
                  <input className="input num" id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={40} placeholder="KIBBLE-XXXX-XXXX" disabled={busy} autoComplete="off" spellCheck={false} />
                </div>
                <div className="stack" style={{ gap: 8 }}>
                  <label className="small" htmlFor="nick">Account nickname <span className="muted">(optional)</span></label>
                  <input className="input" id="nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={24} placeholder={slug} disabled={busy} />
                  <span className="small muted">Your pet&apos;s account will be <span className="num">{slug}.guests.kibble.near</span></span>
                </div>
                <span className="small muted">With a code, the pet and its first bowl are on us: no wallet needed. Each code adopts one pet.</span>
              </>
            ) : mode === "telegram" ? (
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Adopt inside Telegram, paid with Telegram Stars</span>
                <span className="small muted">{inTelegram ? `Pay with Telegram Stars right here${stars ? ` (${stars.items.find((i) => i.id === "adopt")?.stars ?? "?"} Stars)` : ""}.` : <>Open @{TG_BOT}, tap Play, and adopt there.</>} Your Stars pay for the same thing as here: we create a NEAR account for your pet (<span className="num">yourname.guests.kibble.near</span>), mint it on NEAR and fill its first bowl. The keys to that account are made on your phone and stay there; you can link your own NEAR wallet later.</span>
              </div>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                <span className="small">Starting kibble</span>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="Starting kibble">
                  {WALLET_FOOD.filter((f) => f >= minFood).map((f) => (
                    <button key={f} type="button" role="radio" aria-checked={food === f} className={`chip ${food === f ? "chip--on" : ""}`} onClick={() => setFood(f)} disabled={busy}>{f} NEAR · about {Math.round(f / THOUGHT_NEAR)} thoughts</button>
                  ))}
                </div>
                <span className="small muted">The pet is minted to <span className="num">{wallet.account ?? "your wallet"}</span>. One transaction: {MINT_FEE} NEAR mint fee plus {food} NEAR into the bowl, {+(MINT_FEE + food).toFixed(4)} NEAR in all. The bowl is the pet&apos;s own money; retire it and the kibble comes back.</span>
              </div>
            )}
            {error && <Strip tone="warn">{error}</Strip>}
            <div className="row" style={{ justifyContent: "space-between", paddingTop: 8, borderTop: "1px solid var(--cream-200)" }}>
              <span className="small muted">{mode === "code" ? "Takes about five seconds. Two transactions on NEAR." : mode === "telegram" ? (inTelegram ? "Telegram's payment sheet opens. The pet is minted on NEAR once the Stars are paid." : "Opens Telegram. The pet is minted on NEAR once the Stars are paid.") : wallet.account ? "One transaction, signed in your wallet." : "Your wallet opens to connect, then to sign."}</span>
              {mode === "telegram" && inTelegram ? (
                <Button size="lg" onClick={() => setStarsOpen(true)} disabled={!stars}>{stars ? `Adopt with ${stars.items.find((i) => i.id === "adopt")?.stars ?? ""} Stars` : "Loading Stars prices…"}</Button>
              ) : mode === "telegram" ? (
                <Button size="lg" href={`https://t.me/${TG_BOT}`}>Open @{TG_BOT}</Button>
              ) : (
                <Button size="lg" type="submit" disabled={busy || !nameOk || (mode === "code" && code.trim().length < 6)}>{busy ? (mode === "wallet" ? "Confirm in your wallet" : "Rolling your pet") : mode === "code" ? `Adopt ${name.trim() || "your pet"} with the code` : `Adopt ${name.trim() || "your pet"}`}</Button>
              )}
            </div>
            <button type="button" className="kb-adopt-codelink" aria-expanded={mode === "code"} onClick={() => setMode(mode === "code" ? "wallet" : "code")} disabled={busy}>
              {mode === "code" ? "Adopt with my wallet instead" : "Have an adoption code?"}
            </button>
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
            <p className="body muted" style={{ maxWidth: "34ch" }}>Species, colour, personality and any rare trait come from the block that mints your pet. You find out the moment you adopt.</p>
            <div className="row" style={{ justifyContent: "center", gap: 8 }}>
              <Badge>6 species</Badge><Badge>8 personalities</Badge><Badge tone="rare">1 in 5 has a trait</Badge>
            </div>
          </div>
          <div className="card stack" style={{ gap: 8, padding: "20px 24px" }}>
            <span className="title">What your pet can and cannot do with its money</span>
            <span className="body muted">On its own it can only pay for its thoughts, at a price the contract sets by brain size. A duel stake, a look or a savings jar needs your signature, and it can&apos;t send money anywhere else. You can retire it any time and the kibble comes back to you.</span>
            <Badge tone="money" dot>Rules enforced on NEAR</Badge>
          </div>
        </div>
      </section>
      {starsOpen && stars && (
        <StarsSheet
          mode="adopt"
          items={stars.items}
          gifts={stars.gifts}
          onClose={() => setStarsOpen(false)}
          onAdopted={(s) => { setStarsOpen(false); router.push(`/pet/${s.petId}`); }}
        />
      )}
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
