import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Nav } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { validPetId } from "@/lib/ratelimit";
import { ErrandsClient } from "./errands-client";
import { sponsorLive } from "@/lib/hired";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const pet = validPetId(id) ? await livePet(id) : null;
  return { title: pet ? `${pet.name}'s errands · Kibble` : "Kibble", description: pet ? `${pet.name} does chain chores for its owner: savings, cash-outs, swaps from its Base pocket, each signed once and receipted on NEAR.` : undefined };
}

/* A pet's errands (2 Nov): the owner asks, the pet explains, one signature, a receipt in the diary. */
export default async function ErrandsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!validPetId(id)) notFound();
  const pet = await livePet(id);
  if (!pet) notFound();
  return (
    <>
      <Nav active="My pets" />
      <ErrandsClient pet={pet} sponsorLive={await sponsorLive()} />
    </>
  );
}
