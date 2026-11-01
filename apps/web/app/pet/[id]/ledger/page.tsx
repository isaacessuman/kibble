import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { DenHeader } from "@/components/den-header";
import { ledgerOf } from "@/lib/ledger";
import { livePet } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { validPetId } from "@/lib/ratelimit";
import { LedgerClient } from "./ledger-client";
import "./ledger.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const pet = validPetId(id) ? await livePet(id) : null;
  return { title: pet ? `${pet.name}'s ledger · Kibble` : "Kibble", description: pet ? `What ${pet.name} was fed, won and spent, and everyone who has owned it, read from NEAR.` : undefined };
}

/* A pet's ledger (30 Oct): a one-line summary and bars on top, then every entry from the chain with filters
   (lib/ledger.ts, built from the pets contract's events and the arena's calls; refreshed hourly). Public:
   all of it is on chain already. */
export default async function LedgerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string }> }) {
  const { id } = await params;
  const { show } = await searchParams;
  if (!validPetId(id)) notFound();
  const [pet, ledger] = await Promise.all([livePet(id), ledgerOf(id).catch(() => null)]);
  if (!pet) notFound();
  return (
    <>
      <Nav />
      <DenHeader narrow art={renderFor(pet)} artAlt={pet.name} mood={pet.mood} eyebrow="The ledger" title={`${pet.name}'s money and owners`} lede={`Everything ${pet.name} was fed, won and spent, and everyone who has owned it, read from NEAR. Each line links to its transaction.`} />
      <main className="lg">
        <LedgerClient pet={{ id: pet.id, name: pet.name }} ledger={ledger} initial={show} />
      </main>
    </>
  );
}
