"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useWallet, nearToYocto, describeTxError } from "@/lib/wallet";
import { loadSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { PETS } from "@/lib/guest-sign";
import { DYES, LOOKS, SCENES, SEASON_END, SPONSOR_MIN_NEAR, VOICES, cutoutFor, lookBySku, outfitSlug, type LookDef, type Slot, type Worn } from "@/lib/looks";
import { shownItem, type Pet } from "@/lib/pets";

/* The looks shop, option G: a holo card collection. Every look is a card; Season 1 cards shine and
   leave the shop on 22 Nov. Try anything on for free; buy from the pet's bowl (signed in as its owner)
   or from the wallet. Looks only: nothing here touches a riddle, a level or a market. */

type ChainLook = { price: string; until: string | null };
type ShopData = { catalogue: Record<string, ChainLook> | null; looks: { owned: string[]; worn: Worn; titles: number } | null; played: number; sunday: { week: string; at: number; sponsor: { name: string; amount: string; paid_to: string | null } | null } };

const near = (yocto: string) => Number(BigInt(yocto) / 10n ** 18n) / 1e6;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "22 Nov", in UTC, the same on the server and in every browser. */
const day = (ms: number) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const fmt = (n: number) => (n >= 1 ? n.toFixed(2) : n.toFixed(3)).replace(/0+$/, "").replace(/\.$/, "");
const SAMPLE: Pet = { id: "", name: "Your pet", species: "pup", palette: "", personality: "", trait: null, balanceUsd: 0, kibble: 8, level: 1, xp: 0, xpToNext: 40, abandoned: false, mood: "content", ageDays: 0, earnedUsd: 0, jobsDone: 0, rating: 0, duelWins: 0, duelLosses: 0, fedBy: 0, owner: "", memory: "" };
const TRUST = "Looks only. No card changes a riddle answer, a level, a field or a price on Predict and Trade.";

export function ShopClient() {
  const wallet = useWallet();
  const router = useRouter();
  const params = useSearchParams();
  const [pets, setPets] = useState<Pet[]>([]);
  const [petId, setPetId] = useState<string | null>(params.get("pet"));
  const [data, setData] = useState<ShopData | null>(null);
  const [tryOn, setTryOn] = useState<Worn>({});
  const [inspect, setInspect] = useState<string>("pumpkin");
  const [pay, setPay] = useState<"bowl" | "wallet">("bowl");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [burst, setBurst] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  // whose pets: the guest account on this device and the connected wallet
  const loadPets = useCallback(async () => {
    const owners = [loadSession()?.accountId, wallet.account].filter((x): x is string => !!x);
    const lists = await Promise.all([...new Set(owners)].map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])));
    const all = lists.flat();
    setPets(all);
    setPetId((cur) => (cur && all.some((p) => p.id === cur) ? cur : all[0]?.id ?? null));
  }, [wallet.account]);
  useEffect(() => { void loadPets(); }, [loadPets]);

  const pet = pets.find((p) => p.id === petId) ?? null;
  const loadShop = useCallback(async () => {
    const d = (await fetch(`/api/shop${petId ? `?pet=${petId}` : ""}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)) as ShopData | null;
    if (d && "sunday" in d) setData(d);
  }, [petId]);
  useEffect(() => { void loadShop(); setTryOn({}); }, [loadShop]);

  const owned = useMemo(() => new Set(data?.looks?.owned ?? []), [data]);
  const worn: Worn = { ...(pet?.looks ?? {}), ...(data?.looks?.worn ?? {}) };
  const view: Pet = pet ?? SAMPLE;
  const preview: Worn = { ...worn, ...tryOn };
  const live = data?.catalogue != null;
  const priceOf = (l: LookDef) => (data?.catalogue?.[l.sku] ? near(data.catalogue[l.sku].price) : Number(l.price));
  const onSale = (l: LookDef) => (!l.until || Date.now() < l.until) && (!data?.catalogue || l.sku in data.catalogue);
  const isWalletOwner = !!pet && !!wallet.account && pet.owner === wallet.account;

  const token = async (): Promise<string> => {
    if (!pet) throw new Error("Pick one of your pets first");
    const c = cachedToken(pet.id);
    if (c?.kind === "owner") return c.token;
    const g = await guestOwnerToken(pet.id).catch(() => null);
    if (g) return g;
    if (isWalletOwner) return walletOwnerToken(pet.id, wallet.signMessage);
    throw new Error("Sign in as this pet's owner to shop for it");
  };

  const done = async (text: string, sku?: string) => {
    setNote({ tone: "ok", text });
    if (sku) { setBurst(sku); window.setTimeout(() => setBurst(null), 2600); }
    await Promise.all([loadShop(), loadPets()]);
    router.refresh();
  };

  const buy = async (l: LookDef) => {
    if (!pet) return setNote({ tone: "bad", text: "Adopt or connect a pet to shop for it." });
    if (l.kind === "rename" && !/^[A-Za-z0-9 '-]{2,24}$/.test(newName.trim())) return setNote({ tone: "bad", text: "A name is 2 to 24 letters, digits, spaces, apostrophes or dashes." });
    setBusy(true); setNote(null);
    try {
      const arg = l.kind === "rename" ? newName.trim() : undefined;
      if (pay === "wallet") {
        if (!isWalletOwner) throw new Error("Connect the wallet that owns this pet to pay from it");
        await wallet.call(PETS, "buy_look", { pet_id: pet.id, sku: l.sku, arg: arg ?? null }, nearToYocto(priceOf(l)), "100000000000000");
      } else {
        const r = await fetch("/api/shop/buy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pet: pet.id, sku: l.sku, arg, token: await token() }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "Could not buy that");
      }
      setTryOn((t) => { const n = { ...t }; if (l.slot) delete n[l.slot]; return n; });
      await done(l.kind === "rename" ? `${pet.name} is now ${arg}.` : `${l.name} is in ${pet.name}'s binder.`, l.sku);
    } catch (e) {
      setNote({ tone: "bad", text: describeTxError(e, e instanceof Error ? e.message : "Could not buy that") });
    } finally { setBusy(false); }
  };

  const wearLook = async (slot: Slot, sku: string | null) => {
    if (!pet) return;
    setBusy(true); setNote(null);
    try {
      const r = await fetch("/api/shop/wear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pet: pet.id, slot, sku, token: await token() }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not change that");
      setTryOn((t) => { const n = { ...t }; delete n[slot]; return n; });
      await done(sku ? `${pet.name} is wearing ${lookBySku(sku)?.name.toLowerCase()}.` : `Took it off.`);
    } catch (e) {
      setNote({ tone: "bad", text: e instanceof Error ? e.message : "Could not change that" });
    } finally { setBusy(false); }
  };

  const season = LOOKS.filter((l) => l.until || l.champions || l.kind === "portrait" || l.kind === "pass");
  const everyday = LOOKS.filter((l) => !season.includes(l) && l.kind !== "reward");
  const rewards = LOOKS.filter((l) => l.kind === "reward");
  const ins = lookBySku(inspect) ?? LOOKS[0];
  const collected = LOOKS.filter((l) => l.kind !== "rename" && owned.has(l.sku)).length;
  const collectable = LOOKS.filter((l) => l.kind !== "rename").length;
  const fan = ["frost", "crown", "pumpkin", "portrait-arena", "frame-holo"].map((s) => lookBySku(s)!);

  return (
    <div className="sh">
      <section className="sh-hero">
        <span className="sh-star" style={{ left: "6%", top: "14%" }} aria-hidden="true" /><span className="sh-star" style={{ left: "44%", top: "8%", animationDelay: "-1s" }} aria-hidden="true" /><span className="sh-star" style={{ left: "92%", top: "20%", animationDelay: "-2s" }} aria-hidden="true" /><span className="sh-star" style={{ left: "70%", top: "88%", animationDelay: "-.6s" }} aria-hidden="true" />
        <div className="sh-hero__copy">
          <span className="sh-lbl sh-lbl--accent">The Kibble shop · Season 1</span>
          <h1 className="sh-h1">Collect every look.</h1>
          <p className="sh-lede">Outfits, rooms, dyes, frames, voices and portraits are cards in your pet&rsquo;s binder. Season 1 cards shine, and leave the shop on {day(SEASON_END)}.</p>
          <PetPicker pets={pets} petId={petId} onPick={setPetId} wallet={wallet} />
          <div className="sh-trust"><Shield /><span>{TRUST} No mystery packs: you always pick the card you buy.</span></div>
        </div>
        <div className="sh-fan" aria-hidden="true">
          {fan.map((l, i) => <div key={l.sku} className={`sh-fan__card sh-fan__card--${i}`}><Card look={l} pet={view} price={priceOf(l)} small /></div>)}
        </div>
      </section>

      {!live && <div className="sh-banner">The shop opens on chain with the next pets contract upgrade. Browse and try things on now.</div>}
      {note && <div className={`sh-note sh-note--${note.tone}`} role="status">{note.text}</div>}

      <section className="sh-sec">
        <div className="sh-sec__head"><div><span className="sh-lbl sh-lbl--accent">The Season 1 set · holo</span><h2 className="sh-h2">Shines until 22 Nov</h2></div></div>
        <div className="sh-row">
          {season.map((l) => <Card key={l.sku} look={l} pet={view} price={priceOf(l)} owned={owned.has(l.sku)} wearing={!!l.slot && worn[l.slot] === l.sku} locked={l.champions && !(data?.looks?.titles ?? 0)} gone={!onSale(l) && !owned.has(l.sku)} active={inspect === l.sku} onPick={() => setInspect(l.sku)} />)}
        </div>
        <span className="sh-lbl" style={{ marginTop: 18 }}>Everyday · matte</span>
        <div className="sh-row">
          {everyday.map((l) => <Card key={l.sku} look={l} pet={view} price={priceOf(l)} owned={owned.has(l.sku)} wearing={!!l.slot && worn[l.slot] === l.sku} active={inspect === l.sku} onPick={() => setInspect(l.sku)} />)}
        </div>
        <p className="sh-small">The classic beanie, scarf, bow and specs live in the wardrobe on {pet ? <Link href={`/pet/${pet.id}`}>{pet.name}&rsquo;s page</Link> : "your pet's page"}.</p>
      </section>

      <section className="sh-inspect" aria-label="Inspect a card">
        <div className="sh-inspect__card"><div className="sh-spin"><Card look={ins} pet={view} price={priceOf(ins)} big /></div></div>
        <div className="sh-panel">
          <span className="sh-lbl sh-lbl--accent">Inspect · {ins.kind === "pass" ? "season pass" : ins.kind}</span>
          <h2 className="sh-h2">{ins.name}</h2>
          <p className="sh-body">{ins.blurb}</p>
          <div className="sh-facts">
            <div><span className="sh-lbl">Slot</span><b>{ins.slot ?? (ins.kind === "portrait" ? "binder" : ins.kind === "pass" ? "4 rewards" : "name")}</b></div>
            <div><span className="sh-lbl">Finish</span><b>{ins.finish}</b></div>
            <div><span className="sh-lbl">On sale</span><b>{ins.until ? `until ${day(ins.until)}` : ins.kind === "reward" ? "with the pass" : "always"}</b></div>
          </div>
          <div className="sh-change">
            <div className="sh-change__yes"><span className="sh-lbl">Changes</span><span>How {view.name} looks{ins.kind === "voice" ? " and sounds" : ""} on its page, card and passport</span></div>
            <div className="sh-change__no"><span className="sh-lbl">Never changes</span><span>Riddle answers, level, fields, prices on Predict and Trade</span></div>
          </div>
          <div className="sh-stage-wrap"><Stage pet={view} looks={ins.slot ? { ...preview, [ins.slot]: ins.sku } : preview} name={ins.kind === "rename" && newName.trim() ? newName.trim() : view.name} /></div>
          {ins.kind === "voice" && <button type="button" className="sh-btn sh-btn--sm" onClick={() => speak(ins.sku, view.name)}>Hear it</button>}
          {ins.kind === "rename" && <label className="sh-field"><span className="sh-lbl">New name</span><input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={24} placeholder={view.name} /></label>}
          {(ins.kind === "portrait" || ins.sku === "portrait-s1") && owned.has(ins.sku) && pet && <Link className="sh-btn sh-btn--sm" href={`/portrait/${pet.id}/${ins.sku}`}>Open the portrait</Link>}
          {ins.kind === "pass" && <PassTrack rewards={rewards} owned={owned} played={data?.played ?? 0} pet={view} />}
          <Actions look={ins} price={priceOf(ins)} owned={owned.has(ins.sku)} wearing={!!ins.slot && worn[ins.slot] === ins.sku} trying={!!ins.slot && tryOn[ins.slot] === ins.sku} canBuy={!!pet && onSale(ins) && !(ins.champions && !(data?.looks?.titles ?? 0))} busy={busy} pay={pay} setPay={setPay} walletOk={isWalletOwner}
            onTry={() => ins.slot && setTryOn((t) => (t[ins.slot!] === ins.sku ? (({ [ins.slot!]: _, ...rest }) => rest)(t) : { ...t, [ins.slot!]: ins.sku }))}
            onBuy={() => void buy(ins)} onWear={() => ins.slot && void wearLook(ins.slot, ins.sku)} onOff={() => ins.slot && void wearLook(ins.slot, null)} />
          {!pet && <p className="sh-small">Browsing with a sample pup. <Link href="/adopt">Adopt a pet</Link> or connect the wallet that owns one to shop for it.</p>}
        </div>
      </section>

      <section className="sh-grid2">
        <div className="sh-panel">
          <div className="sh-sec__head"><div><span className="sh-lbl sh-lbl--accent">{view.name}&rsquo;s binder</span><h2 className="sh-h2">Season 1 · {collected} of {collectable}</h2></div>
            <div className="sh-ring" style={{ "--p": Math.round((collected / collectable) * 100) } as CSSProperties}><div><b>{collected}</b><span>of {collectable}</span></div></div></div>
          <div className="sh-binder">
            {LOOKS.filter((l) => l.kind !== "rename").map((l) => owned.has(l.sku)
              ? <button key={l.sku} type="button" className="sh-slot sh-slot--on" onClick={() => setInspect(l.sku)} title={l.name}><Art look={l} pet={view} /></button>
              : <button key={l.sku} type="button" className="sh-slot" onClick={() => setInspect(l.sku)} aria-label={`${l.name}, not collected yet`}>?</button>)}
          </div>
        </div>
        <div className="sh-panel sh-burst-wrap">
          <span className="sh-lbl sh-lbl--accent">{burst ? "Just added" : "What you'll see"}</span>
          <div className="sh-burst">
            {burst && ["#ffb3e6", "#9fe8ff", "#fff3a8", "#c9c2ff", "#ffb3e6"].map((c, i) => <span key={i} className="sh-bit" style={{ background: c, "--x": `${[-120, 130, -100, 120, 0][i]}px`, "--y": `${[-90, -70, 110, 100, -130][i]}px`, animationDelay: `${-i * 0.15}s` } as CSSProperties} aria-hidden="true" />)}
            <Card look={lookBySku(burst) ?? ins} pet={view} price={priceOf(lookBySku(burst) ?? ins)} />
          </div>
          <span className="sh-h3">{burst ? `${lookBySku(burst)?.name} is in the binder.` : "Every card you buy flies into the binder."}</span>
          {pet && <Link className="sh-btn sh-btn--sm" href={`/pet/${pet.id}`}>See {pet.name}</Link>}
        </div>
      </section>

      <Sponsor data={data} wallet={wallet} onDone={(t) => void done(t)} />

      <section className="sh-sec sh-rules">
        <div><span className="sh-lbl sh-lbl--accent">Not in any set</span><span className="sh-h3">Cards are looks. That&rsquo;s all.</span></div>
        <ul><li>No XP, levels or bigger brains</li><li>No duel wins or seeding</li><li>No personality or species changes</li><li>No riddle hints or whispers</li><li>No bigger caps or stakes</li><li>No mystery packs, ever</li></ul>
      </section>
    </div>
  );
}

function speak(sku: string, name: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const v = VOICES[sku] ?? VOICES[""];
  const u = new SpeechSynthesisUtterance(`Hello, I'm ${name}. This is how I'll read you my diary.`);
  u.pitch = v.pitch; u.rate = v.rate;
  window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
}

function Shield() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>;
}

/** The art on a card: the pet itself wearing, sitting in, tinted by or framed with the look. */
function Art({ look, pet }: { look: LookDef; pet: Pet }) {
  const base = outfitSlug(pet.looks ?? {}, shownItem(pet.outfit));
  const cut = (outfit: string | null) => cutoutFor(pet.species, outfit);
  // eslint-disable-next-line @next/next/no-img-element
  const img = (src: string, style?: CSSProperties, cls?: string) => <img className={cls} src={src} alt="" style={style} />;
  if (look.kind === "outfit") return img(cut(look.sku));
  if (look.kind === "room" || look.kind === "portrait" || (look.kind === "reward" && SCENES[look.sku])) return <div className="sh-art-scene" style={{ backgroundImage: `url(${SCENES[look.sku]})` }}>{img(cut(base))}</div>;
  if (look.kind === "dye" || look.sku === "dye-aurora") return img(cut(base), look.sku === "dye-aurora" ? undefined : { filter: DYES[look.sku] }, look.sku === "dye-aurora" ? "pl-aurora" : undefined);
  if (look.kind === "frame" || look.sku === "frame-night") return <div className={`sh-art-frame sh-art-frame--${look.sku}`}>{img(cut(base))}</div>;
  if (look.kind === "voice") return <div className="sh-art-voice">{img(cut(base))}<div className="sh-eq" aria-hidden="true">{Array.from({ length: 7 }).map((_, i) => <span key={i} style={{ animationDelay: `${-i * 0.17}s` }} />)}</div></div>;
  if (look.kind === "pass") return <div className="sh-art-pass">{["room-frost", "frame-night", "dye-aurora", "portrait-s1"].map((s) => <div key={s}><Art look={lookBySku(s)!} pet={pet} /></div>)}</div>;
  return <div className="sh-art-name"><span>{pet.name}</span></div>;
}

function Card({ look, pet, price, owned, wearing, locked, gone, active, onPick, small, big }: { look: LookDef; pet: Pet; price: number; owned?: boolean; wearing?: boolean; locked?: boolean; gone?: boolean; active?: boolean; onPick?: () => void; small?: boolean; big?: boolean }) {
  const body: ReactNode = (
    <>
      {look.finish !== "matte" && <span className="sh-sheen" aria-hidden="true" />}
      {owned ? <span className="sh-tag sh-tag--owned">{wearing ? "Wearing" : "Owned"}</span> : locked ? <span className="sh-tag sh-tag--lock">Winners only</span> : gone ? <span className="sh-tag">Left the shop</span> : null}
      <div className="sh-card__art"><Art look={look} pet={pet} /></div>
      <div className="sh-card__foot"><span className="sh-card__name">{look.name}</span><span className="sh-card__meta"><span>{look.kind === "reward" ? "pass reward" : look.slot ?? look.kind}</span><span className="sh-mono">{look.kind === "reward" ? "free" : `${fmt(price)} NEAR`}</span></span></div>
    </>
  );
  const cls = `sh-card sh-card--${look.finish}${small ? " sh-card--small" : ""}${big ? " sh-card--big" : ""}${active ? " is-active" : ""}`;
  return onPick ? <button type="button" className={cls} onClick={onPick} aria-pressed={active}>{body}</button> : <div className={cls}>{body}</div>;
}

/** The pet as it will look: its room, dye and frame, and whatever is being tried on. */
function Stage({ pet, looks, name }: { pet: Pet; looks: Worn; name: string }) {
  const content = { ...pet, mood: "content" as const, looks };
  const outfit = outfitSlug(looks, shownItem(pet.outfit));
  const room = looks.room ? SCENES[looks.room] : null;
  const dye = looks.dye;
  return (
    <div className={`pl-stage sh-stage pl-frame-${looks.frame ?? "none"}`} style={room ? { backgroundImage: `url(${room})` } : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cutoutFor(content.species, outfit)} alt={`${name} with this look`} className={dye === "dye-aurora" ? "pl-aurora" : undefined} style={dye && dye !== "dye-aurora" ? { filter: DYES[dye] } : undefined} />
      <span className="sh-plate">{name}</span>
    </div>
  );
}

function Actions(p: { look: LookDef; price: number; owned: boolean; wearing: boolean; trying: boolean; canBuy: boolean; busy: boolean; pay: "bowl" | "wallet"; setPay: (v: "bowl" | "wallet") => void; walletOk: boolean; onTry: () => void; onBuy: () => void; onWear: () => void; onOff: () => void }) {
  const { look } = p;
  if (look.kind === "reward") return <p className="sh-small">Comes with the Season 1 pass after {look.sundays} Sunday{look.sundays === 1 ? "" : "s"} played.</p>;
  return (
    <div className="sh-actions">
      {look.slot && !p.owned && <button type="button" className="sh-btn" onClick={p.onTry}>{p.trying ? "Take it off the preview" : "Try it on"}</button>}
      {p.owned && look.slot && (p.wearing ? <button type="button" className="sh-btn" disabled={p.busy} onClick={p.onOff}>Take it off</button> : <button type="button" className="sh-btn sh-btn--holo" disabled={p.busy} onClick={p.onWear}>Wear it</button>)}
      {(!p.owned || look.kind === "rename") && (
        <>
          <div className="sh-pay" role="radiogroup" aria-label="Pay from">
            <label><input type="radio" checked={p.pay === "bowl"} onChange={() => p.setPay("bowl")} /> The bowl</label>
            <label><input type="radio" checked={p.pay === "wallet"} onChange={() => p.setPay("wallet")} disabled={!p.walletOk} /> My wallet</label>
          </div>
          <button type="button" className="sh-btn sh-btn--holo" disabled={!p.canBuy || p.busy} onClick={p.onBuy}>{p.busy ? "One moment…" : `${look.kind === "rename" ? "Rename" : "Add to the binder"} · ${fmt(p.price)} NEAR`}</button>
        </>
      )}
      <p className="sh-small">You approve every purchase. From the bowl it counts toward the pet&rsquo;s daily cap and leaves less for its thoughts.</p>
    </div>
  );
}

function PassTrack({ rewards, owned, played, pet }: { rewards: LookDef[]; owned: Set<string>; played: number; pet: Pet }) {
  return (
    <div className="sh-pass">
      {rewards.map((r) => (
        <div key={r.sku} className={`sh-pass__step${owned.has(r.sku) ? " is-on" : played >= (r.sundays ?? 9) ? " is-due" : ""}`}>
          <div className="sh-pass__art"><Art look={r} pet={pet} /></div>
          <b>{r.name}</b><span>Sunday {r.sundays}{owned.has(r.sku) ? " · unlocked" : ""}</span>
        </div>
      ))}
      <span className="sh-small">{pet.name} has played {played} of 4 Sundays this season.</span>
    </div>
  );
}

function PetPicker({ pets, petId, onPick, wallet }: { pets: Pet[]; petId: string | null; onPick: (id: string) => void; wallet: ReturnType<typeof useWallet> }) {
  if (!pets.length) return (
    <div className="sh-picker">{wallet.account ? <span className="sh-small">{wallet.account} has no pets yet.</span> : <button type="button" className="sh-btn" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet</button>}<Link className="sh-btn sh-btn--holo" href="/adopt">Adopt a pet</Link></div>
  );
  return (
    <div className="sh-picker" role="radiogroup" aria-label="Shopping for">
      <span className="sh-lbl">Shopping for</span>
      {pets.map((p) => (
        <button key={p.id} type="button" role="radio" aria-checked={p.id === petId} className={`sh-chip${p.id === petId ? " is-on" : ""}`} onClick={() => onPick(p.id)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cutoutFor(p.species, outfitSlug(p.looks ?? {}, shownItem(p.outfit)))} alt="" width={30} height={30} />{p.name}
        </button>
      ))}
    </div>
  );
}

function Sponsor({ data, wallet, onDone }: { data: ShopData | null; wallet: ReturnType<typeof useWallet>; onDone: (text: string) => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState(String(SPONSOR_MIN_NEAR));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = data?.sunday;
  const when = s ? `Sunday ${day(s.at)}` : "Sunday";
  const go = async () => {
    setErr(null);
    if (!/^[A-Za-z0-9 '\-.&]{2,32}$/.test(name.trim())) return setErr("A name is 2 to 32 letters, digits, spaces and ' - . &");
    if (!(Number(amount) >= SPONSOR_MIN_NEAR)) return setErr(`At least ${SPONSOR_MIN_NEAR} NEAR`);
    if (!s) return;
    setBusy(true);
    try {
      if (!wallet.account) await wallet.connect();
      await wallet.call(PETS, "sponsor_sunday", { week: s.week, name: name.trim(), sunday_at: String(BigInt(s.at) * 1_000_000n) }, nearToYocto(amount), "60000000000000");
      onDone(`Thank you: ${when} is presented by ${name.trim()}.`);
    } catch (e) {
      setErr(describeTxError(e, "The sponsorship did not go through"));
    } finally { setBusy(false); }
  };
  return (
    <section className="sh-grid2">
      <div className="sh-panel sh-sponsor">
        <span className="sh-lbl sh-lbl--gold">Sponsor card · from {SPONSOR_MIN_NEAR} NEAR</span>
        <h2 className="sh-h2">Present a Sunday</h2>
        <div className="sh-card sh-card--gold sh-card--wide"><span className="sh-sheen" aria-hidden="true" />
          <div className="sh-sponsor__card"><span className="sh-h3">{when} · presented by {s?.sponsor ? s.sponsor.name : name.trim() || "[your name]"}</span><span className="sh-mono">champion&rsquo;s prize 0.05 + {s?.sponsor ? fmt(near(s.sponsor.amount)) : fmt(Number(amount) || SPONSOR_MIN_NEAR)} NEAR</span></div>
        </div>
        <p className="sh-small">Every coin goes to the champion, whoever wins. You get your name on the bracket, never a say in it. If the Sunday isn&rsquo;t played, you can take it back a week later.</p>
      </div>
      <div className="sh-panel">
        {s?.sponsor ? (
          <><span className="sh-lbl">This Sunday is taken</span><span className="sh-h3">{s.sponsor.name} presents {when}.</span><p className="sh-small">Sponsorships open a week at a time; come back after Sunday for the next one.</p></>
        ) : (
          <form className="sh-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
            <label className="sh-field"><span className="sh-lbl">Shown as</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="NEAR Lagos" /></label>
            <label className="sh-field"><span className="sh-lbl">Added to the prize (NEAR)</span><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
            {err && <span className="sh-err">{err}</span>}
            <button type="submit" className="sh-btn sh-btn--holo" disabled={busy}>{busy ? "One moment…" : `Sponsor ${when}`}</button>
            <span className="sh-small">Paid from your wallet; the contract holds it apart from the treasury until Sunday.</span>
          </form>
        )}
      </div>
    </section>
  );
}
