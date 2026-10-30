"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Strip } from "@/components/kibble";
import { ITEM_NAMES, ITEM_SLOTS, shownItem, type Pet } from "@/lib/pets";
import { tinted } from "@/lib/palette";
import { useWallet } from "@/lib/wallet";
import { ownerCalls } from "@/lib/owner-sign";

/* The wardrobe: four things on a rack, one per slot. Pick what the pet wears; anything it does
   not own yet is bought from its bowl in one call the owner signs (wallet, or the guest's own key),
   and the NFT's picture changes on chain. The server only notes it in the diary. */

type Item = { slug: string; slot: string; price: string };
const near = (yocto: string) => (Number(BigInt(yocto) / 1_000_000_000_000_000_000n) / 1_000_000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");

export function Wardrobe({ pet, token, onDressed }: { pet: Pet; token: string; onDressed: (pet: { outfit?: string[]; wardrobe?: string[]; balance: string; level: number; xp: number; xp_to_next: number }) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [owned, setOwned] = useState<string[]>(pet.wardrobe ?? []);
  const [worn, setWorn] = useState<string[]>(pet.outfit ?? []);
  const [picked, setPicked] = useState<string[]>(pet.outfit ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const wallet = useWallet();
  useEffect(() => {
    fetch(`/api/pet/${pet.id}/outfit`).then((r) => r.json()).then((d) => { if (Array.isArray(d.items)) setItems(d.items); if (Array.isArray(d.outfit)) { setWorn(d.outfit); setPicked(d.outfit); } if (Array.isArray(d.wardrobe)) setOwned(d.wardrobe); }).catch(() => undefined);
  }, [pet.id]);
  const toggle = (slug: string) => {
    setError(null);
    setPicked((p) => (p.includes(slug) ? p.filter((x) => x !== slug) : [...p.filter((x) => ITEM_SLOTS[x] !== ITEM_SLOTS[slug]), slug]));
  };
  const buying = picked.filter((s) => !owned.includes(s));
  const cost = buying.reduce((n, s) => n + Number(near(items.find((i) => i.slug === s)?.price ?? "0")), 0);
  const changed = picked.length !== worn.length || picked.some((s) => !worn.includes(s));
  const preview = shownItem(picked);
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await ownerCalls(pet.owner, wallet, [{ method: "set_outfit", args: { pet_id: pet.id, worn: picked } }]);
      const r = await fetch(`/api/pet/${pet.id}/outfit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, worn: picked }) });
      const d = (await r.json().catch(() => ({}))) as { pet?: Parameters<typeof onDressed>[0] };
      setWorn(d.pet?.outfit ?? picked);
      setOwned(d.pet?.wardrobe ?? owned);
      if (d.pet) onDressed(d.pet);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not dress the pet");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack" style={{ gap: 12 }} aria-label="Wardrobe">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>Wardrobe{worn.length ? ` · wearing ${worn.map((w) => ITEM_NAMES[w] ?? w).join(" and ")}` : ""}</span>
        <button type="button" className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)" }} onClick={() => setOpen((v) => !v)}>{open ? "Close" : worn.length ? "Change" : "Dress up"}</button>
      </div>
      {open && (
        <>
          <div className="row" style={{ gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={tinted(preview ? `/pets/${pet.species}-fed-${preview}.webp` : `/pets/${pet.species}-${pet.trait ?? "fed"}.webp`, pet.species, pet.palette)} alt={`${pet.name} ${preview ? `wearing ${ITEM_NAMES[preview]}` : "as is"}`} width={120} height={120} style={{ borderRadius: "var(--radius-md)", background: "var(--cream-100)", flex: "none" }} />
            <div className="row" style={{ gap: 8, flexWrap: "wrap", flex: 1, minWidth: 200 }} role="group" aria-label="Things to wear">
              {(items.length ? items : (["beanie", "scarf", "bow", "specs"] as const).map((slug) => ({ slug, slot: ITEM_SLOTS[slug], price: "0" }))).map((it) => {
                const on = picked.includes(it.slug);
                const have = owned.includes(it.slug);
                return (
                  <button key={it.slug} type="button" aria-pressed={on} onClick={() => toggle(it.slug)} className="stack" style={{ gap: 4, alignItems: "center", padding: 8, width: 92, borderRadius: "var(--radius-md)", border: `3px solid ${on ? "var(--kibble)" : "transparent"}`, background: "var(--cream-100)", cursor: "pointer", color: "var(--ink)" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/pets/wear/${it.slug}.webp`} alt="" width={56} height={56} style={{ borderRadius: 10 }} />
                    <span className="small" style={{ fontWeight: 800 }}>{ITEM_NAMES[it.slug] ?? it.slug}</span>
                    <span className="small muted">{have ? "owned" : it.price === "0" ? it.slot : `${near(it.price)} NEAR`}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <span className="small muted">One thing per slot: head, neck, face. Bought things stay in {pet.name}&apos;s wardrobe for good and are written on the NFT; the picture it shows in wallets changes with them. Clothes are paid from the bowl into the treasury, and only your own signature can buy or change them: Kibble&apos;s server can&apos;t spend the bowl on clothes.</span>
          {error && <Strip tone="warn">{error}</Strip>}
          <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Button size="sm" onClick={apply} disabled={busy || !changed || items.length === 0}>{busy ? "Dressing" : buying.length ? `Buy and wear · ${cost.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")} NEAR` : picked.length ? "Wear these" : "Take everything off"}</Button>
            {buying.length > 0 && <Badge tone="money">from the bowl</Badge>}
          </div>
        </>
      )}
    </div>
  );
}
