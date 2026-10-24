import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { looksOf } from "@/lib/shop";
import { SCENES, cutoutFor, lookBySku, outfitSlug } from "@/lib/looks";
import { shownItem } from "@/lib/pets";
import { validPetId } from "@/lib/ratelimit";
import "../../../shop/shop.css";

/* A portrait from the looks shop: a full-art card of the pet in its scene, wearing what it wears,
   in its frame. Anyone can open the link; only a pet that owns the portrait has one. */

export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string; sku: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { id, sku } = await params;
  const look = lookBySku(sku);
  return { title: `${look?.name ?? "Portrait"} · Kibble`, openGraph: { images: SCENES[sku] ? [SCENES[sku]] : [] } };
}

export default async function Portrait({ params }: P) {
  const { id, sku } = await params;
  const look = lookBySku(sku);
  if (!validPetId(id) || !look || !(look.kind === "portrait" || sku === "portrait-s1")) notFound();
  const [pet, looks] = await Promise.all([livePet(id).catch(() => null), looksOf(id).catch(() => null)]);
  if (!pet || !looks?.owned.includes(sku)) notFound();
  const outfit = outfitSlug(looks.worn, shownItem(pet.outfit));
  return (
    <>
      <Nav active="Shop" />
      <main className="sh-page">
        <div className="sh" style={{ alignItems: "center" }}>
          <div className={`sh-card sh-card--holo pl-frame-${looks.worn.frame ?? "none"}`} style={{ width: "min(560px, 100%)", cursor: "default" }}>
            <span className="sh-sheen" aria-hidden="true" />
            <div className="sh-card__art" style={{ aspectRatio: "4 / 5" }}>
              <div className="sh-art-scene" style={{ backgroundImage: `url(${SCENES[sku]})` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cutoutFor(pet.species, outfit)} alt={`${pet.name}, ${look.name.toLowerCase()}`} style={{ width: "74%" }} />
              </div>
            </div>
            <div className="sh-card__foot"><span className="sh-card__name" style={{ fontSize: 30 }}>{pet.name}</span><span className="sh-card__meta"><span>{look.name}</span><span className="sh-mono">Kibble · Season 1</span></span></div>
          </div>
          <div className="sh-picker"><Link className="sh-btn" href={`/pet/${pet.id}`}>Visit {pet.name}</Link><Link className="sh-btn sh-btn--holo" href={`/shop?pet=${pet.id}`}>The shop</Link></div>
        </div>
      </main>
    </>
  );
}
