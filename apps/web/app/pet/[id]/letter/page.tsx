import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Nav, PageHero } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { validPetId } from "@/lib/ratelimit";
import { telegramConfigured } from "@/lib/telegram";
import { LetterClient } from "./letter-client";
import "./letter.css";

export const dynamic = "force-dynamic";

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const pet = validPetId(id) ? await livePet(id) : null;
  return { title: pet ? `A letter from ${pet.name} · Kibble` : "Kibble", description: pet ? `${pet.name} writes to its owner every morning: what happened, how it feels, one small ask.` : undefined };
}

/* The daily letter page: a stable link per pet. Letters are private (30 Oct): the page is public, the
   letters load for the signed-in owner (letter-client.tsx, /api/pet/ID/letter). */
export default async function LetterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) notFound();
  const pet = await livePet(id);
  if (!pet) notFound();
  return (
    <>
      <Nav />
      <PageHero compact eyebrow="The daily letter" tone="sky" art={renderFor(pet)} artAlt={pet.name} title={`${pet.name} writes every morning.`} lede="What happened, how it feels, one small ask. Written from its diary inside the enclave after the town's daily round, and not charged to the pet: letters are a gift, for its owner only." />
      <main className="lt">
        <LetterClient pet={{ id: pet.id, name: pet.name, owner: pet.owner ?? "" }} telegram={telegramConfigured() && !!BOT} />
      </main>
    </>
  );
}
