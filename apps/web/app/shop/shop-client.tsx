"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useWallet, nearToYocto, describeTxError } from "@/lib/wallet";
import { loadSession } from "@/lib/session";
import { cachedToken, guestOwnerToken, walletOwnerToken } from "@/lib/chat-auth";
import { PETS } from "@/lib/guest-sign";
import { ownerCalls, type PetsCall } from "@/lib/owner-sign";
import { DYES, ITEM_ART, LOOKS, OUTFIT_SLOT, SCENES, SEASON_END, SPONSOR_MIN_NEAR, VOICES, cutoutFor, layersFor, lookBySku, notSold, outfitSlug, outfitsOf, type LookDef, type Worn } from "@/lib/looks";
import { LayeredPet } from "@/components/layered-pet";
import { Pet3D } from "@/components/pet3d/pet3d-lazy";
import { ArButton } from "@/components/pet3d/ar-button";
import { has3d } from "@/lib/pet3d";
import { shownItem, type Pet } from "@/lib/pets";
import type { Species } from "@/components/kibble";
import { tinted } from "@/lib/palette";
import { validPetName } from "@/lib/name-rule";

/* The fitting room (the looks shop): the pet stands centre stage in its room,
   alive and turnable; a category rail on the left; the items as products on the right; trying on is
   free and instant; whatever is tried on and not owned sits in one basket that buys for the chosen
   pet. Any species can be tried on; only your own pets can be bought for. Looks only: nothing here
   touches a riddle, a level or a market. */

type ChainLook = { price: string; until: string | null };
type ShopData = { catalogue: Record<string, ChainLook> | null; looks: { owned: string[]; worn: Worn; titles: number } | null; played: number; sunday: { week: string; at: number; sponsor: { name: string; amount: string; paid_to: string | null } | null } };
/** What the fitting room shows: a piece for the head, the neck and the face (stacked as layers), a room, a dye, a frame, a voice. */
type Fit = { head: string | null; neck: string | null; face: string | null; room: string | null; dye: string | null; frame: string | null; voice: string | null };
const OUTFIT_SLOTS = ["head", "neck", "face"] as const;
type Cat = "outfit" | "room" | "dye" | "frame" | "voice" | "portrait" | "pass" | "name" | "sponsor";
type Item = { sku: string; name: string; price: number; kind: string; slot: keyof Fit | null; finish: "holo" | "matte" | "gold"; classic?: boolean; def?: LookDef; note?: string };

const CLASSIC: Item[] = [
  { sku: "beanie", name: "Beanie", price: 0.02, kind: "outfit", slot: null, finish: "matte", classic: true },
  { sku: "scarf", name: "Scarf", price: 0.02, kind: "outfit", slot: null, finish: "matte", classic: true },
  { sku: "bow", name: "Bow", price: 0.015, kind: "outfit", slot: null, finish: "matte", classic: true },
  { sku: "specs", name: "Specs", price: 0.03, kind: "outfit", slot: null, finish: "matte", classic: true },
];
for (const c of CLASSIC) c.slot = OUTFIT_SLOT[c.sku];
const CLASSIC_SKUS = CLASSIC.map((c) => c.sku);
const SPECIES: Species[] = ["pup", "cat", "bot", "blob", "owl", "frog"];
const CATS: Array<{ id: Cat; label: string; icon: string }> = [
  { id: "outfit", label: "Outfits", icon: "M4 14c0-4 4-8 8-8s8 4 8 8v2H4z M3 17h18" },
  { id: "room", label: "Rooms", icon: "M3 11l9-7 9 7v9H3z M9 20v-6h6v6" },
  { id: "dye", label: "Colours", icon: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z" },
  { id: "frame", label: "Frames", icon: "M4 4h16v16H4z M8 8h8v8H8z" },
  { id: "voice", label: "Voices", icon: "M4 9v6h4l5 4V5L8 9z M17 8a5 5 0 0 1 0 8" },
  { id: "portrait", label: "Portraits", icon: "M4 5h16v14H4z M4 15l5-5 4 4 3-3 4 4" },
  { id: "pass", label: "Season pass", icon: "M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z" },
  { id: "name", label: "Name", icon: "M4 7h16M4 12h10M4 17h7" },
  { id: "sponsor", label: "Sponsor", icon: "M12 3l2.5 5 5.5.8-4 3.9.9 5.6L12 15.7 7.1 18.3l.9-5.6-4-3.9 5.5-.8z" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (ms: number) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const near = (yocto: string) => Number(BigInt(yocto) / 10n ** 18n) / 1e6;
const fmt = (n: number) => (n >= 1 ? n.toFixed(2) : n.toFixed(3)).replace(/0+$/, "").replace(/\.$/, "");
const EMPTY: Fit = { head: null, neck: null, face: null, room: null, dye: null, frame: null, voice: null };
const sampleOf = (species: Species): Pet => ({ id: "", name: species[0].toUpperCase() + species.slice(1), species, palette: "", personality: "", trait: null, balanceUsd: 0, kibble: 8, level: 1, xp: 0, xpToNext: 40, abandoned: false, mood: "content", ageDays: 0, earnedUsd: 0, jobsDone: 0, rating: 0, duelWins: 0, duelLosses: 0, fedBy: 0, owner: "", memory: "" });
const slotOfLook = (l: LookDef): keyof Fit | null => (l.slot ? (l.slot as keyof Fit) : null);

/** Season 1's Sundays still to come (10:00 UTC, the last on SEASON_END's day): a pass bought late can't earn the
    rewards of Sundays already played (5 Nov scan). */
const sundaysLeft = () => { let n = 0; for (let t = Date.UTC(2026, 10, 1, 10); t <= SEASON_END; t += 7 * 86_400_000) if (t > Date.now()) n++; return n; };

export function ShopClient() {
  const wallet = useWallet();
  const router = useRouter();
  const params = useSearchParams();
  const [pets, setPets] = useState<Pet[]>([]);
  const [who, setWho] = useState<string>(params.get("pet") ?? "");
  const [data, setData] = useState<ShopData | null>(null);
  const [cat, setCat] = useState<Cat>("outfit");
  const [fit, setFit] = useState<Fit>(EMPTY);
  const [history, setHistory] = useState<Fit[]>([]);
  const [extras, setExtras] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [compare, setCompare] = useState(false);
  const [bump, setBump] = useState(0);
  const [pay, setPay] = useState<"bowl" | "wallet">("bowl");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [bagOpen, setBagOpen] = useState(false);

  const loadPets = useCallback(async () => {
    const owners = [loadSession()?.accountId, wallet.account].filter((x): x is string => !!x);
    const lists = await Promise.all([...new Set(owners)].map((a) => fetch(`/api/pets/of?account=${encodeURIComponent(a)}`, { cache: "no-store" }).then((r) => r.json()).then((d: { pets?: Pet[] }) => d.pets ?? []).catch(() => [] as Pet[])));
    const all = lists.flat();
    setPets(all);
    setWho((cur) => (cur && (all.some((p) => p.id === cur) || SPECIES.includes(cur as Species)) ? cur : all[0]?.id ?? "pup"));
  }, [wallet.account]);
  useEffect(() => { void loadPets(); }, [loadPets]);

  const mine = pets.find((p) => p.id === who) ?? null;
  const pet: Pet = mine ?? sampleOf((SPECIES.includes(who as Species) ? who : "pup") as Species);
  const loadShop = useCallback(async () => {
    const d = (await fetch(`/api/shop${mine ? `?pet=${mine.id}` : ""}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)) as ShopData | null;
    if (d && "sunday" in d) setData(d);
    // the shop is on chain: a missing catalogue is a slow read, so try again shortly
    if (!d?.catalogue) setTimeout(() => void fetch(`/api/shop${mine ? `?pet=${mine.id}` : ""}`, { cache: "no-store" }).then((r) => r.json()).then((x: ShopData) => x && "sunday" in x && setData(x)).catch(() => undefined), 2500);
  }, [mine]);
  useEffect(() => { void loadShop(); }, [loadShop]);

  // what the pet wears now, as the fitting room sees it
  const worn: Worn = useMemo(() => ({ ...(mine?.looks ?? {}), ...(mine ? data?.looks?.worn ?? {} : {}) }), [mine, data]);
  const equipped: Fit = useMemo(() => {
    if (!mine) return EMPTY;
    const o = outfitsOf(worn, mine.outfit);
    return { head: o.head ?? null, neck: o.neck ?? null, face: o.face ?? null, room: worn.room ?? null, dye: worn.dye ?? null, frame: worn.frame ?? null, voice: worn.voice ?? null };
  }, [mine, worn]);
  useEffect(() => { setFit(equipped); setHistory([]); setExtras([]); }, [equipped]);
  // on a phone the preview starts full size, then folds to a slim strip once you scroll down to the outfits (12 Nov)
  const stageCol = useRef<HTMLElement | null>(null);
  const [mini, setMini] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const phone = window.matchMedia("(max-width: 980px)");
    let top = 0, raf = 0;
    const measure = () => { const el = stageCol.current; if (el) top = el.getBoundingClientRect().top + window.scrollY; };
    const check = () => {
      raf = 0;
      if (!phone.matches) { setMini(false); return; }
      const y = window.scrollY - top;
      // two thresholds so the strip doesn't flicker at the edge while the page reflows
      setMini((m) => (m ? y > 40 : y > 220));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(check); };
    measure(); check();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", measure); if (raf) cancelAnimationFrame(raf); };
  }, []);
  const owned = useMemo(() => new Set([...(mine ? data?.looks?.owned ?? [] : []), ...(mine?.wardrobe ?? [])]), [mine, data]);
  const titles = mine ? data?.looks?.titles ?? 0 : 0;

  const priceOf = (l: LookDef) => (data?.catalogue?.[l.sku] ? near(data.catalogue[l.sku].price) : Number(l.price));
  const items = (c: Cat): Item[] => {
    const fromLooks = (pred: (l: LookDef) => boolean) => LOOKS.filter(pred).map((l) => ({ sku: l.sku, name: l.name, price: notSold(l) ? 0 : priceOf(l), kind: l.kind, slot: slotOfLook(l), finish: l.finish, def: l, note: l.kind === "reward" ? `Season pass · Sunday ${l.sundays}` : l.kind === "earned" ? `Earned: ${l.earnedBy}` : l.champions ? "Sunday winners only" : l.until ? `Until ${day(l.until)}` : undefined }));
    if (c === "outfit") return [...CLASSIC, ...fromLooks((l) => l.kind === "outfit" || (l.kind === "earned" && ["head", "neck", "face"].includes(l.slot ?? "")))];
    if (c === "room" || c === "dye" || c === "frame" || c === "voice") return fromLooks((l) => l.slot === c);
    if (c === "portrait") return fromLooks((l) => l.kind === "portrait" || l.sku === "portrait-s1");
    if (c === "pass") return fromLooks((l) => l.kind === "pass");
    if (c === "name") return fromLooks((l) => l.kind === "rename");
    return [];
  };
  const itemBy = (sku: string) => [...CLASSIC, ...(["outfit", "room", "dye", "frame", "voice", "portrait", "pass", "name"] as Cat[]).flatMap(items)].find((x) => x.sku === sku) ?? null;
  const onSale = (it: Item) => !it.def || ((!it.def.until || Date.now() < it.def.until) && (!data?.catalogue || it.sku in data.catalogue));

  // try something on: one per slot, picking it again takes it off
  const tryOn = (it: Item) => {
    setNote(null);
    if (it.kind === "voice") speak(it.sku, pet.name, setSaid);
    if (!it.slot) {
      if (it.kind === "rename") return;
      if (!notSold(it.def)) setExtras((x) => (x.includes(it.sku) ? x.filter((s) => s !== it.sku) : [...x, it.sku]));
      return;
    }
    setHistory((h) => [...h.slice(-30), fit]);
    setFit((f) => ({ ...f, [it.slot!]: f[it.slot!] === it.sku ? null : it.sku }));
    setBump((b) => b + 1);
  };
  const undo = () => setHistory((h) => { if (!h.length) return h; setFit(h[h.length - 1]); return h.slice(0, -1); });
  const reset = () => { setHistory((h) => [...h, fit]); setFit(equipped); setExtras([]); };
  const randomise = () => {
    const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
    const ok = (c: Cat) => items(c).filter((i) => i.price > 0 || owned.has(i.sku)).filter((i) => !(i.def?.champions && !titles)).map((i) => i.sku);
    setHistory((h) => [...h, fit]);
    const outfit = (slot: string) => pick([null, null, ...items("outfit").filter((i) => i.slot === slot && ok("outfit").includes(i.sku)).map((i) => i.sku)]);
    setFit({ head: outfit("head"), neck: outfit("neck"), face: outfit("face"), room: pick([null, ...ok("room")]), dye: Math.random() < 0.4 ? pick(ok("dye")) : null, frame: pick([null, ...ok("frame")]), voice: fit.voice });
    setBump((b) => b + 1);
  };

  // the basket: what's tried on and not owned, plus portraits, the pass and a new name
  const buys: Item[] = [
    ...(Object.keys(fit) as Array<keyof Fit>).map((k) => fit[k]).filter((s): s is string => !!s && !owned.has(s)).map((s) => itemBy(s)).filter((x): x is Item => !!x && !notSold(x.def)),
    ...extras.filter((s) => !owned.has(s)).map((s) => itemBy(s)).filter((x): x is Item => !!x),
    ...(newName.trim() && newName.trim() !== pet.name ? [itemBy("rename")!] : []),
  ];
  const wears = (Object.keys(fit) as Array<keyof Fit>).filter((k) => fit[k] !== equipped[k] && (fit[k] === null || owned.has(fit[k]!)));
  const total = buys.reduce((n, b) => n + b.price, 0);
  const isWalletOwner = !!mine && !!wallet.account && mine.owner === wallet.account;
  const blocked = buys.find((b) => b.def?.champions && !titles) ?? buys.find((b) => !onSale(b));

  const token = async (): Promise<string> => {
    if (!mine) throw new Error("Choose one of your pets to buy for");
    const c = cachedToken(mine.id);
    if (c?.kind === "owner") return c.token;
    const g = await guestOwnerToken(mine.id).catch(() => null);
    if (g) return g;
    if (isWalletOwner) return walletOwnerToken(wallet.account, wallet.signMessage);
    throw new Error("Sign in as this pet's owner: connect the wallet that owns it");
  };
  const post = async (url: string, body: Record<string, unknown>) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error ?? "That did not go through");
    return d;
  };
  /** Put the fitting room's outfit on for real, signed by the owner: classic pieces through the classic
      wardrobe (set_outfit, which buys any it doesn't own, from the bowl), shop pieces slot by slot
      (equip_look). Returns the classic outfit when it changed, for the diary. */
  const outfitCalls = (): { calls: PetsCall[]; classic: string[] | null } => {
    const calls: PetsCall[] = [];
    const classic = OUTFIT_SLOTS.map((s) => fit[s]).filter((x): x is string => !!x && CLASSIC_SKUS.includes(x));
    const before = [...(mine!.outfit ?? [])].sort().join(",");
    const changed = classic.slice().sort().join(",") !== before;
    if (changed) calls.push({ method: "set_outfit", args: { pet_id: mine!.id, worn: classic } });
    for (const s of OUTFIT_SLOTS) {
      const want = fit[s] && !CLASSIC_SKUS.includes(fit[s]!) ? fit[s] : null;
      // a classic piece put on just now already took this slot back from any shop look
      if (want !== (classic.some((c) => OUTFIT_SLOT[c] === s) ? null : worn[s] ?? null)) calls.push({ method: "equip_look", args: { pet_id: mine!.id, slot: s, sku: want } });
    }
    return { calls, classic: changed ? classic : null };
  };

  const checkout = async () => {
    if (!mine) return setNote({ tone: "bad", text: "Pick one of your pets above to buy for it. Trying on is free for everyone." });
    if (blocked) return setNote({ tone: "bad", text: blocked.def?.champions ? `${blocked.name} is only for Sunday champions.` : `${blocked.name} has left the shop.` });
    if (newName.trim() && !validPetName(newName.trim())) return setNote({ tone: "bad", text: "A name is 2 to 24 letters, digits, spaces, apostrophes or dashes." });
    setBusy(true); setNote(null);
    try {
      // the owner's sign-in is asked for only when something comes from the bowl or changes what the
      // pet wears; a wallet payment needs only the wallet's own approval (buy_look wears what it buys)
      let signedIn: string | null = null;
      const tk = async () => (signedIn ??= await token());
      const shopBuys = buys.filter((b) => !b.classic);
      const classicBuy = buys.find((b) => b.classic);
      if (pay === "wallet" && shopBuys.length) {
        if (!isWalletOwner) throw new Error("Connect the wallet that owns this pet to pay from it");
        // a transaction carries at most 300 Tgas: nine 30 Tgas buys per transaction, sent one after another,
        // each at the chain catalogue's exact yocto price (a float round-trip can come out a yocto short)
        const calls = shopBuys.map((b) => ({ methodName: "buy_look", args: { pet_id: mine.id, sku: b.sku, arg: b.kind === "rename" ? newName.trim() : null }, deposit: data?.catalogue?.[b.sku]?.price ?? nearToYocto(b.price), gas: "30000000000000" }));
        for (let i = 0; i < calls.length; i += 9) {
          try {
            await wallet.callMany(PETS, calls.slice(i, i + 9));
          } catch (e) {
            if (i === 0) throw e;
            await loadShop().catch(() => undefined);
            throw new Error(`${shopBuys.slice(0, i).map((b) => b.name).join(", ")} went through; the rest did not: ${describeTxError(e)}`);
          }
        }
      }
      // from the bowl, everything is signed by the owner (wallet or guest key): the server can't spend a bowl
      // the price the owner saw goes with the buy: a look repriced since is refused, never paid from the bowl
      // (pets 7 Nov; an older contract ignores the extra argument)
      const calls: PetsCall[] = pay === "wallet" ? [] : shopBuys.map((b) => ({ method: "buy_look", args: { pet_id: mine.id, sku: b.sku, arg: b.kind === "rename" ? newName.trim() : null, ...(data?.catalogue?.[b.sku]?.price ? { expected_price: data.catalogue[b.sku].price } : {}) } }));
      // classic pieces always come from the bowl (the classic wardrobe), and putting one on buys it
      const outfits = classicBuy || wears.some((w) => (OUTFIT_SLOTS as readonly string[]).includes(w)) ? outfitCalls() : { calls: [], classic: null };
      calls.push(...outfits.calls);
      for (const k of wears.filter((w) => !(OUTFIT_SLOTS as readonly string[]).includes(w))) calls.push({ method: "equip_look", args: { pet_id: mine.id, slot: k, sku: fit[k] } });
      if (calls.length) await ownerCalls(mine.owner, wallet, calls);
      // the diary notes what landed (the server reads it back from chain); a missed note costs nothing
      const tok = await tk().catch(() => null);
      if (tok) {
        for (const b of shopBuys) await post("/api/shop/buy", { pet: mine.id, sku: b.sku, arg: b.kind === "rename" ? newName.trim() : undefined, token: tok }).catch(() => undefined);
        if (outfits.classic?.length) await post(`/api/pet/${mine.id}/outfit`, { token: tok, worn: outfits.classic }).catch(() => undefined);
      }
      setExtras([]); setNewName("");
      setNote({ tone: "ok", text: buys.length ? `Done: ${buys.map((b) => b.name).join(", ")} for ${mine.name}.` : `${mine.name} is wearing the new look.` });
      setBump((b) => b + 1);
      await Promise.all([loadShop(), loadPets()]);
      router.refresh();
    } catch (e) {
      setNote({ tone: "bad", text: describeTxError(e, e instanceof Error ? e.message : "That did not go through") });
    } finally { setBusy(false); }
  };

  const shown = compare ? equipped : fit;
  const shownName = !compare && newName.trim() ? newName.trim() : pet.name;
  const list = items(cat);

  return (
    <div className="ft">
      <header className="ft-top">
        <div><span className="ft-lbl ft-lbl--accent">The fitting room · Season 1 until {day(SEASON_END)}</span><h1 className="ft-h1">Dress {mine ? mine.name : "a pet"} up.</h1></div>
        <p className="ft-trust"><Shield /> Looks only: nothing here changes a riddle answer, a level, a field or a price on Kibble Odds. Try anything on for free.</p>
      </header>

      <div className="ft-grid">
        <nav className="ft-rail" aria-label="Categories">
          {CATS.map((c) => (
            <button key={c.id} type="button" className={`ft-cat${cat === c.id ? " is-on" : ""}`} aria-pressed={cat === c.id} onClick={() => { setCat(c.id); setSheet(true); }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={c.icon} /></svg>
              <span>{c.label}</span>
            </button>
          ))}
        </nav>

        <section ref={stageCol} className={`ft-stagecol${mini ? " is-mini" : ""}`} aria-label="Your pet">
          <div className="ft-who" role="radiogroup" aria-label="Try things on">
            {pets.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={who === p.id} className={`ft-chip${who === p.id ? " is-on" : ""}`} onClick={() => setWho(p.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={tinted(cutoutFor(p.species, outfitSlug(p.looks ?? {}, shownItem(p.outfit))), p.species, p.palette)} alt="" width={28} height={28} />{p.name}
              </button>
            ))}
            <span className="ft-who__sep">{pets.length ? "or try on a" : "Try on a"}</span>
            {SPECIES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={who === s} className={`ft-chip ft-chip--species${who === s ? " is-on" : ""}`} onClick={() => setWho(s)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cutoutFor(s, null)} alt="" width={28} height={28} />{s}
              </button>
            ))}
          </div>
          <Stage species={pet.species} palette={pet.palette} fit={shown} name={shownName} bump={bump} said={said} />
          <div className="ft-tools">
            {has3d(pet.species) && <ArButton species={pet.species} palette={pet.palette} wear={[shown.head, shown.neck, shown.face].filter((x): x is string => !!x)} dye={shown.dye && shown.dye !== "dye-aurora" ? shown.dye : null} name={shownName} className="ft-tool ft-tool--ar" />}
            <button type="button" className="ft-tool" onClick={undo} disabled={!history.length}>Undo</button>
            <button type="button" className="ft-tool" onClick={reset}>Reset</button>
            <button type="button" className="ft-tool" onClick={randomise}>Surprise me</button>
            <button type="button" className="ft-tool" onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)} onKeyDown={(e) => e.key === " " && setCompare(true)} onKeyUp={() => setCompare(false)} disabled={!mine}>Hold to compare</button>
          </div>
          <p className="ft-hint">{has3d(pet.species) ? `Drag ${pet.name} to turn it all the way round, pinch to zoom, tap it to make it hop.` : `Drag ${pet.name} to turn it.`} Pick anything on the right to try it on.</p>
        </section>

        <section className={`ft-shelf${sheet ? " is-open" : ""}`} aria-label={CATS.find((c) => c.id === cat)?.label}>
          <div className="ft-shelf__head"><h2 className="ft-h2">{CATS.find((c) => c.id === cat)?.label}</h2><span className="ft-small">{cat === "outfit" ? "Head, neck and face: one piece each, all worn together." : cat === "pass" ? (mine ? `${pet.name} has played ${data?.played ?? 0} of 4 Sundays; ${sundaysLeft()} left to play, so up to ${Math.min(4, (data?.played ?? 0) + sundaysLeft())} rewards.` : `A pass rewards each of 4 Sundays your pet plays; ${sundaysLeft()} left this season.`) : ""}</span></div>
          {cat === "sponsor" ? <Sponsor data={data} wallet={wallet} onDone={(t) => { setNote({ tone: "ok", text: t }); void loadShop(); }} /> : cat === "name" ? (
            <div className="ft-name">
              <label className="ft-field"><span className="ft-lbl">New name for {mine ? mine.name : "your pet"}</span><input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={24} placeholder={pet.name} /></label>
              <span className="ft-small">{fmt(priceOf(lookBySku("rename")!))} NEAR. Shown everywhere; riddles are answered the same whatever the name.</span>
            </div>
          ) : (
            <div className="ft-items">
              {list.map((it) => {
                const has = owned.has(it.sku);
                const on = it.slot ? fit[it.slot] === it.sku : extras.includes(it.sku);
                const wearing = it.slot ? equipped[it.slot] === it.sku : false;
                const locked = it.def?.champions && !titles;
                return (
                  <button key={it.sku} type="button" className={`ft-item ft-item--${it.finish}${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => tryOn(it)} disabled={notSold(it.def) && !has}>
                    {it.finish !== "matte" && <span className="ft-sheen" aria-hidden="true" />}
                    <span className="ft-item__art"><Art item={it} species={pet.species} /></span>
                    <span className="ft-item__name">{it.name}</span>
                    <span className="ft-item__meta">{wearing ? <b className="ft-tag ft-tag--wear">Wearing</b> : has ? <b className="ft-tag ft-tag--own">Owned</b> : it.def?.kind === "reward" ? <b className="ft-tag">Pass reward</b> : it.def?.kind === "earned" ? <b className="ft-tag">Earned</b> : locked ? <b className="ft-tag ft-tag--lock">Winners</b> : <span className="ft-mono">{fmt(it.price)} NEAR</span>}{it.note && !has ? <i>{it.note}</i> : null}</span>
                  </button>
                );
              })}
            </div>
          )}
          {(cat === "portrait" || cat === "pass") && mine && [...owned].filter((s) => s.startsWith("portrait")).length > 0 && (
            <div className="ft-owned">{[...owned].filter((s) => s.startsWith("portrait")).map((s) => <Link key={s} className="ft-tool" href={`/portrait/${mine.id}/${s}`}>Open {lookBySku(s)?.name.toLowerCase()}</Link>)}</div>
          )}
        </section>

        <aside className={`ft-basket${buys.length || wears.length ? " is-full" : ""}${bagOpen ? " is-open" : ""}`} aria-label="Basket">
          <button type="button" className="ft-basket__head" aria-expanded={bagOpen} onClick={() => setBagOpen((v) => !v)}><span className="ft-lbl">Basket · {mine ? `for ${mine.name}` : "trying on"}{buys.length ? ` · ${buys.length}` : ""}</span><span className="ft-mono ft-total">{fmt(total)} NEAR</span></button>
          {buys.length || wears.length ? (
            <ul className="ft-lines">
              {buys.map((b) => <li key={b.sku}><span>{b.kind === "rename" ? `New name: ${newName.trim()}` : b.name}</span><span className="ft-mono">{fmt(b.price)}</span><button type="button" aria-label={`Remove ${b.name}`} onClick={() => (b.slot ? setFit((f) => ({ ...f, [b.slot!]: equipped[b.slot!] })) : b.kind === "rename" ? setNewName("") : setExtras((x) => x.filter((s) => s !== b.sku)))}>×</button></li>)}
              {wears.filter((k) => !buys.some((b) => b.slot === k)).map((k) => <li key={k}><span>{fit[k] ? `Wear ${itemBy(fit[k]!)?.name.toLowerCase()}` : `Take off the ${k}`}</span><span className="ft-mono">free</span><button type="button" aria-label="Undo this change" onClick={() => setFit((f) => ({ ...f, [k]: equipped[k] }))}>×</button></li>)}
            </ul>
          ) : <p className="ft-small">Pick things to try on. Anything new you keep on lands here.</p>}
          {mine ? (
            <>
              {buys.length > 0 && <div className="ft-pay" role="radiogroup" aria-label="Pay from"><label><input type="radio" checked={pay === "bowl"} onChange={() => setPay("bowl")} /> {mine.name}&rsquo;s bowl</label><label><input type="radio" checked={pay === "wallet"} onChange={() => setPay("wallet")} disabled={!isWalletOwner} /> My wallet</label></div>}
              <button type="button" className="ft-btn ft-btn--holo" disabled={busy || (!buys.length && !wears.length) || !data?.catalogue} onClick={() => void checkout()}>{busy ? "One moment…" : buys.length ? `Buy for ${mine.name} · ${fmt(total)} NEAR` : `Save ${mine.name}'s look`}</button>
              <p className="ft-small">You sign it yourself: Kibble&rsquo;s server can&rsquo;t spend a bowl on looks. Classic pieces always come from the bowl.</p>
            </>
          ) : <p className="ft-small">{pets.length ? "Pick one of your pets above to buy for it." : <><Link href="/adopt">Adopt a pet</Link> or <button type="button" className="ft-link" onClick={() => wallet.connect().catch(() => undefined)}>connect your wallet</button> to buy.</>}</p>}
          {note && <div className={`ft-note ft-note--${note.tone}`} role="status">{note.text}</div>}
        </aside>
      </div>
    </div>
  );
}

function speak(sku: string, name: string, say: (t: string | null) => void) {
  const text = `Hi, I'm ${name}. This is how I'll sound when I answer you.`;
  say(text);
  window.setTimeout(() => say(null), 3600);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const v = VOICES[sku] ?? VOICES[""];
  const u = new SpeechSynthesisUtterance(text);
  u.pitch = v.pitch; u.rate = v.rate;
  window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
}

function Shield() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>;
}

/** The live pet: it breathes and bobs, turns when dragged (a paper-cutout turn, flipping at the side),
    hops with a sparkle when something new goes on, and says hello in a new voice. */
function Stage({ species, palette, fit, name, bump, said }: { species: Species; palette?: string; fit: Fit; name: string; bump: number; said: string | null }) {
  const [angle, setAngle] = useState(0);
  const drag = useRef<{ x: number; a: number } | null>(null);
  const [held, setHeld] = useState(false);
  const down = (e: RPointerEvent<HTMLDivElement>) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, a: angle }; setHeld(true); };
  const move = (e: RPointerEvent<HTMLDivElement>) => { if (drag.current) setAngle(drag.current.a + (e.clientX - drag.current.x) * 0.9); };
  const up = () => { drag.current = null; setHeld(false); setAngle((a) => Math.round(a / 180) * 180); };
  const back = Math.cos((angle * Math.PI) / 180) < 0;
  const room = fit.room ? SCENES[fit.room] : null;
  const dye = fit.dye && fit.dye !== "dye-aurora" ? DYES[fit.dye] : undefined;
  const flat = !has3d(species); // the paper-cutout turn, for a species with no 3D model yet
  return (
    <div className={`ft-stage pl-frame-${fit.frame ?? "none"}`} style={room ? { backgroundImage: `url(${room})` } : undefined}
      onPointerDown={flat ? down : undefined} onPointerMove={flat ? move : undefined} onPointerUp={flat ? up : undefined} onPointerCancel={flat ? up : undefined}
      onKeyDown={(e) => { if (!flat) return; if (e.key === "ArrowLeft") setAngle((a) => a - 30); if (e.key === "ArrowRight") setAngle((a) => a + 30); }}
      tabIndex={0} role="img" aria-label={`${name}${[fit.head, fit.neck, fit.face].some(Boolean) ? `, wearing ${[fit.head, fit.neck, fit.face].filter((x): x is string => !!x).map(itemName).join(", ")}` : ""}${fit.room ? `, in ${itemName(fit.room)}` : ""}. Drag or use the arrow keys to turn.`}>
      {!room && <span className="ft-stage__floor" aria-hidden="true" />}
      {has3d(species) ? (
        // the pet in real 3D (Isaac, 27 Oct): drag to turn it all the way round, pinch to zoom, tap to hop
        <Pet3D species={species} palette={palette} wear={[fit.head, fit.neck, fit.face].filter((x): x is string => !!x)} dye={fit.dye ?? null} autoRotate={false} className="ft-3d" label={`${name} in 3D${[fit.head, fit.neck, fit.face].some(Boolean) ? `, wearing ${[fit.head, fit.neck, fit.face].filter((x): x is string => !!x).map(itemName).join(", ")}` : ""}: drag to turn, tap to make it hop`} />
      ) : (<>
      <div className={`ft-turn${held ? " is-held" : ""}`} style={{ transform: `rotateY(${angle}deg)` }}>
        <div key={bump} className="ft-hop">
          <div className="ft-idle">
            <LayeredPet layers={layersFor(species, { head: fit.head ?? undefined, neck: fit.neck ?? undefined, face: fit.face ?? undefined })} aurora={fit.dye === "dye-aurora"} dye={[dye, back ? "brightness(.86) saturate(.9)" : ""].filter(Boolean).join(" ") || null} flip={back} alt="" />
          </div>
          {bump > 0 && <span className="ft-sparkles" aria-hidden="true">{Array.from({ length: 8 }).map((_, i) => <i key={i} style={{ "--a": `${i * 45}deg` } as CSSProperties} />)}</span>}
        </div>
      </div>
      </>)}
      {said && <span className="ft-say">{said}</span>}
      <span className="ft-plate">{name}</span>
    </div>
  );
}
const itemName = (sku: string) => lookBySku(sku)?.name.toLowerCase() ?? CLASSIC.find((c) => c.sku === sku)?.name.toLowerCase() ?? sku;

/** A product as the shop shows it: the item itself, the room, the colour, the frame. */
function Art({ item, species }: { item: Item; species: Species }) {
  // eslint-disable-next-line @next/next/no-img-element
  const img = (src: string, style?: CSSProperties, cls?: string) => <img src={src} alt="" style={style} className={cls} draggable={false} />;
  // earned looks have their own drawings too (12 Nov: they showed "Aa")
  if (item.kind === "outfit" || (item.kind === "earned" && ITEM_ART[item.sku])) return img(ITEM_ART[item.sku] ?? cutoutFor(species, item.sku), undefined, "ft-art-product");
  if (item.sku === "dye-aurora" || item.kind === "dye") return <span className="ft-art-dye">{img(cutoutFor(species, null), item.sku === "dye-aurora" ? undefined : { filter: DYES[item.sku] }, item.sku === "dye-aurora" ? "pl-aurora" : undefined)}</span>;
  if (SCENES[item.sku] && (item.kind === "room" || item.sku === "room-frost")) return <span className="ft-art-scene" style={{ backgroundImage: `url(${SCENES[item.sku]})` }} />;
  if (SCENES[item.sku]) return <span className="ft-art-scene ft-art-scene--portrait" style={{ backgroundImage: `url(${SCENES[item.sku]})` }}>{img(cutoutFor(species, null))}</span>;
  if (item.slot === "frame") return <span className={`ft-art-frame ft-art-frame--${item.sku}`}>{img(cutoutFor(species, null))}</span>;
  if (item.kind === "voice") return <span className="ft-art-voice"><span className="ft-eq" aria-hidden="true">{Array.from({ length: 9 }).map((_, i) => <i key={i} style={{ animationDelay: `${-i * 0.13}s` }} />)}</span></span>;
  if (item.kind === "pass") return <span className="ft-art-pass">{["room-frost", "frame-night", "dye-aurora", "portrait-s1"].map((s) => <span key={s} className="ft-art-pass__cell"><Art item={{ sku: s, name: s, price: 0, kind: lookBySku(s)!.kind === "reward" ? (s.startsWith("room") ? "room" : s.startsWith("frame") ? "frame" : s.startsWith("dye") ? "dye" : "portrait") : "x", slot: s.startsWith("frame") ? "frame" : null, finish: "holo" }} species={species} /></span>)}</span>;
  return <span className="ft-art-name">Aa</span>;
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
          <div className="sh-sponsor__card"><span className="sh-h3">{when} · presented by {s?.sponsor ? s.sponsor.name : name.trim() || "[your name]"}</span><span className="sh-mono">champion&rsquo;s prize 40 XP + {s?.sponsor ? fmt(near(s.sponsor.amount) * 0.95) : fmt((Number(amount) || SPONSOR_MIN_NEAR) * 0.95)} NEAR</span></div>
        </div>
        <p className="sh-small">95% goes to the champion, the winner of that week&rsquo;s resolved Kibble Odds market, and 5% to Kibble. You get your name on the bracket, never a say in it. Unpaid a week after that Sunday, the contract lets you reclaim it; no button yet.</p>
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
            <span className="sh-small">Paid from your wallet. The contract holds it apart from the treasury until it goes to the champion or back to you.</span>
          </form>
        )}
      </div>
    </section>
  );
}
