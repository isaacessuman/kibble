import { Suspense } from "react";
import { preload } from "react-dom";
import { has3d } from "@/lib/pet3d";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { Badge, Button, Nav, StatTile, LeafBadge } from "@/components/kibble";
import { money, selfSustaining, thoughtNear, tierFor } from "@/lib/pets";
import "./den.css";
import { livePet, livePets } from "@/lib/live";
import { pendingChallenge } from "@/lib/arena";
import { ratingOf } from "@/lib/elo";
import { PetHome } from "./pet-home";
import { BirthReveal } from "./birth-reveal";
import { HomeReveal } from "./home-reveal";
import { getDoc } from "@/lib/db";
import { codePetKey } from "@/lib/guest";
import { Family } from "./family";
import { loadMemory } from "@/lib/store";
import { careRecord, settleForm, snapshot } from "@/lib/care";
import { CareCalendar } from "./care-calendar";
import { publicTurns } from "@/lib/chat-privacy";
import { swr } from "@/lib/swr";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pet = await livePet(id);
  if (!pet) return { title: "Kibble" };
  const title = `${pet.name} on Kibble`;
  const description = `A ${pet.species}, level ${pet.level}, with ${money(pet.balanceUsd)} of kibble. It pays for its own thoughts. Feed it with NEAR, or with USDC and other tokens from chains like Base and Solana.`;
  return { title, description, openGraph: { title, description, type: "website" }, twitter: { card: "summary_large_image", title, description, site: "@playkibble" } };
}

export default async function PetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pet = await livePet(id);
  if (!pet) notFound();
  // its 3D model, fetched while the page is still starting up (components/pet3d)
  if (has3d(pet.species)) preload(`/pets/3d/lite/${pet.species}.glb`, { as: "fetch", crossOrigin: "anonymous" });
  const live = true;
  // a crawler's visit writes nothing (1 Nov audit: every page view saved a care snapshot)
  const bot = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless/i.test((await headers()).get("user-agent") ?? "");
  // the pet remembers the conversation; show the recent part so coming back feels like coming back
  const [memory, all, challenge, skill, codePet] = await Promise.all([
    // a store outage leaves the chat empty; the pet itself is read from the chain and still shows
    loadMemory(pet.id).catch(() => ({ summary: "", messages: [], events: [], tricks: [] }) as Awaited<ReturnType<typeof loadMemory>>),
    // the other pets (Play's friends, a challenger's or parent's name): the leaderboard plus one owner read per
    // pet made every visit wait on the chain (12 Nov), so the last saved list is served and refreshed after
    swr("pet-page:others", 30_000, () => livePets("oldest").then((l) => { if (!l.length) throw new Error("NEAR did not answer"); return l; })).catch(() => [] as Awaited<ReturnType<typeof livePets>>),
    pendingChallenge(pet.id), ratingOf(pet.id).catch(() => null), getDoc(codePetKey(pet.id)).then((d) => !!d, () => false),
    // the care log: note today's hunger (alongside the reads above: careRecord below reads it back)
    bot ? undefined : snapshot(pet.id, pet.mood).catch(() => undefined)]);
  const others = all.filter((p) => p.id !== pet.id);
  // grow up at level 5, and read the record for the calendar
  const form = pet.form ?? (bot ? null : await settleForm(pet, memory).catch(() => null));
  const record = await careRecord(pet, memory).catch(() => null);
  const lastReply = memory?.messages.slice().reverse().find((m) => m.role === "assistant" && m.chatId);
  const lastReceipt = lastReply?.chatId
    ? { model: lastReply.model ?? "Qwen/Qwen3.8-27B", chatId: lastReply.chatId, signing_address: lastReply.signing_address, signature: lastReply.signature, kind: lastReply.kind, text: lastReply.text, verified: lastReply.verified, reason: lastReply.reason, tokens: lastReply.tokens ?? { prompt: 0, completion: 0 } }
    : null;
  // chats are private: visitors see the town's lines; the owner's page loads the rest (/api/pet/ID/history)
  const history = publicTurns(memory.messages.slice(-12))
        .filter((m) => !m.content.startsWith("[asleep]"))
        // past replies carry no price: the stored figure isn't what the contract charged by brain size, and
        // today's price would be wrong for a pet that has levelled up since (1 Nov audit). New replies show theirs
        .map((m) => ({ from: m.role === "user" ? ("you" as const) : ("pet" as const), text: m.content, cost: m.role === "assistant" && m.verified === false ? "free, unproven" : undefined, chatId: m.role === "assistant" ? m.chatId : undefined }));
  const life = (
    <>
      {record && <CareCalendar pet={pet} record={record} form={form} />}
      {/* its own chain reads (family_of, then each relative): streamed in later, so the page above never waits on them */}
      <Suspense fallback={null}><Family petId={pet.id} petName={pet.name} studFee={pet.studFee ?? null} /></Suspense>
      <div className="grid cols-4">
        <StatTile label="Earned" value={money(pet.earnedUsd)} />
        <StatTile label="Stakes won – lost" value={`${pet.duelWins} – ${pet.duelLosses}`} delta="duels with a stake, as the pets contract counts them" />
        <StatTile label="Jobs done" value={String(pet.jobsDone)} delta={pet.rating ? `${pet.rating} rating` : undefined} />
        <StatTile label="Fed by" value={`${pet.fedBy} ${pet.fedBy === 1 ? "person" : "people"}`} />
      </div>
    </>
  );
  const proof = (
    <div className="grid cols-2 den__attest" id="attestation">
      <div className="stack">
        <p className="body muted">The model runs inside Intel TDX with NVIDIA confidential GPUs on NEAR AI Cloud, and signs each reply with a key that never leaves the enclave. The app checks that signature against the model&apos;s attestation report before it charges the pet, and the charge carries the hash of the signed text as its receipt. A reply it can&apos;t verify is free and marked unproven. Each brain size&apos;s prompt and model are stored on the contract, and {pet.name}&apos;s diary is published to NEARFS with its fingerprint (the memory root) kept on chain.</p>
        <div className="row"><Button href={`/prove?pet=${pet.id}`} variant="secondary" size="sm">Check every link for {pet.name}</Button></div>
      </div>
      <div className="small den__facts">
        <span className="muted">Model</span><span className="num">{tierFor(pet.level).model} (level {pet.level})</span>
        <span className="muted">Tier</span><span className="num">Private TEE on NEAR AI Cloud</span>
        <span className="muted">Enclave</span><span className="num">Intel TDX + NVIDIA confidential GPU</span>
        <span className="muted">Per reply</span><span className="num">-{thoughtNear(pet.level)} NEAR, charged by brain.kibble.near</span>
        <span className="muted">Contract</span><span className="num">pets.kibble.near</span>
      </div>
    </div>
  );
  return (
    <>
      <Nav active="My pets">
        <Badge tone="money" dot className="kb-nav__owner">live on NEAR · {pet.owner}</Badge>
      </Nav>
      {selfSustaining(pet) && <div className="wrap" style={{ paddingTop: 12 }}><LeafBadge /></div>}
      <PetHome refillable={codePet && pet.owner.endsWith(".guests.kibble.near")} pet={form ? { ...pet, form } : pet} live={live} history={history} lastReceipt={lastReceipt} others={others} skill={skill ? { rating: skill.rating, games: skill.games, form: skill.form, wins: skill.wins, losses: skill.losses, draws: skill.draws } : null} life={life} proof={proof} challenge={challenge ? { id: challenge.id, from: all.find((p) => p.id === challenge.pet_a)?.name ?? `pet #${challenge.pet_a}`, stake: challenge.stake } : null} />
      {/* a pet taken home from the shelter opens here with ?home=1 */}
      <HomeReveal pet={pet} />
      {/* a pup bred on /breed opens here with ?born=1 */}
      <BirthReveal pet={pet} parents={pet.parents ? pet.parents.map((id) => { const p = all.find((x) => x.id === id); return { id, name: p?.name ?? `#${id}`, species: p?.species ?? "" }; }) : null} />
    </>
  );
}
