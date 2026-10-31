import { preload } from "react-dom";
import { has3d } from "@/lib/pet3d";
import { notFound } from "next/navigation";
import { Badge, Button, Nav, PageHero, StatTile, LeafBadge } from "@/components/kibble";
import { money, renderFor, selfSustaining, thoughtNear, tierFor } from "@/lib/pets";
import { livePet, livePets } from "@/lib/live";
import { pendingChallenge } from "@/lib/arena";
import { ratingOf } from "@/lib/elo";
import { PetHome } from "./pet-home";
import { Diary } from "./diary";
import { Family } from "./family";
import { loadMemory } from "@/lib/store";
import { careRecord, settleForm, snapshot } from "@/lib/care";
import { CareCalendar } from "./care-calendar";
import { StreakCard } from "./streak-card";
import { CircleCard } from "./circle-card";
import { RivalryCard } from "./rivalry-card";
import { CompeteCard } from "./compete-card";
import { publicTurns } from "@/lib/chat-privacy";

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
  if (has3d(pet.species)) preload(`/pets/3d/${pet.species}.glb`, { as: "fetch", crossOrigin: "anonymous" });
  const live = true;
  // the pet remembers the conversation; show the recent part so coming back feels like coming back
  const [memory, all, challenge, skill] = await Promise.all([loadMemory(pet.id), livePets("oldest"), pendingChallenge(pet.id), ratingOf(pet.id).catch(() => null)]);
  const others = all.filter((p) => p.id !== pet.id);
  // the care log: note today's hunger, grow up at level 5, and read the record for the calendar
  await snapshot(pet.id, pet.mood).catch(() => undefined);
  const form = pet.form ?? (await settleForm(pet, memory).catch(() => null));
  const record = await careRecord(pet, memory).catch(() => null);
  const lastReply = memory?.messages.slice().reverse().find((m) => m.role === "assistant" && m.chatId);
  const lastReceipt = lastReply?.chatId
    ? { model: lastReply.model ?? "Qwen/Qwen3.8-27B", chatId: lastReply.chatId, signing_address: lastReply.signing_address, signature: lastReply.signature, kind: lastReply.kind, text: lastReply.text, verified: lastReply.verified, reason: lastReply.reason, tokens: lastReply.tokens ?? { prompt: 0, completion: 0 } }
    : null;
  // chats are private: visitors see the town's lines; the owner's page loads the rest (/api/pet/ID/history)
  const history = publicTurns(memory.messages.slice(-12))
        .filter((m) => !m.content.startsWith("[asleep]"))
        .map((m) => ({ from: m.role === "user" ? ("you" as const) : ("pet" as const), text: m.content, cost: m.role === "assistant" ? `-${thoughtNear(pet.level)} NEAR` : undefined, chatId: m.role === "assistant" ? m.chatId : undefined }));
  return (
    <>
      <Nav active="My pets">
        <Badge tone="money" dot className="kb-nav__owner">live on NEAR · {pet.owner}</Badge>
      </Nav>
      <PageHero
        compact
        eyebrow={`Live on NEAR · pet #${pet.id}`}
        tone={pet.mood === "content" ? "mint" : pet.mood === "hungry" ? "gold" : pet.mood === "sad" ? "lilac" : "sky"}
        art={renderFor({ ...pet, form: form ?? undefined })}
        artAlt={`${pet.name} the ${pet.species}`}
        title={`${pet.name} is ${({ content: "happy and well fed.", hungry: "a little hungry.", sad: "missing you.", asleep: "fast asleep." } as Record<string, string>)[pet.mood] ?? "doing fine."}`}
        lede={`A ${pet.species} with the ${pet.personality} personality, level ${pet.level}. It pays for every thought from its own bowl and writes to its owner every morning.`}
      >
        {/* the money and duel chips open the pet's ledger (the duel one filtered to duels) */}
        <a className="kb-badge-link" href={`/pet/${pet.id}/ledger`} aria-label={`${pet.name}'s ledger: ${money(pet.balanceUsd)} in the bowl`}><Badge tone="money">{money(pet.balanceUsd)} in the bowl ›</Badge></a>
        {selfSustaining(pet) && <LeafBadge />}
        <Badge tone="neutral">Level {pet.level}</Badge>
        <a className="kb-badge-link" href={`/pet/${pet.id}/ledger?show=duels`} aria-label={`${pet.name}'s duels in its ledger: ${pet.duelWins} won, ${pet.duelLosses} lost${skill?.games ? `, rated ${skill.rating}${skill.form ? `, form ${skill.form}` : ""}` : ""}`}><Badge tone="neutral">{pet.duelWins} – {pet.duelLosses} in duels{skill?.games ? ` · rated ${skill.rating}${skill.form ? ` · ${skill.form}` : ""}` : ""} ›</Badge></a>
      </PageHero>
      <div style={{ height: 24 }} />
      <PetHome pet={form ? { ...pet, form } : pet} live={live} history={history} lastReceipt={lastReceipt} others={others} challenge={challenge ? { id: challenge.id, from: all.find((p) => p.id === challenge.pet_a)?.name ?? `pet #${challenge.pet_a}`, stake: challenge.stake } : null} />
      {live && (
        <section className="wrap" style={{ paddingBottom: 24 }}>
          <StreakCard petId={pet.id} petName={pet.name} owner={false} />
          <div className="kb-social">
            <CircleCard petId={pet.id} petName={pet.name} species={pet.species} />
            <RivalryCard petId={pet.id} />
          </div>
          <CompeteCard petId={pet.id} petName={pet.name} />
          {record && <CareCalendar pet={pet} record={record} form={form} />}
          <Diary petId={pet.id} petName={pet.name} />
          <Family petId={pet.id} petName={pet.name} />
        </section>
      )}
      <section className="wrap" style={{ paddingBottom: 64 }}>
        <div className="grid cols-4">
          <StatTile label="Earned" value={money(pet.earnedUsd)} />
          <StatTile label="Duels" value={`${pet.duelWins} – ${pet.duelLosses}`} />
          <StatTile label="Jobs done" value={String(pet.jobsDone)} delta={pet.rating ? `${pet.rating} rating` : undefined} />
          <StatTile label="Fed by" value={`${pet.fedBy} ${pet.fedBy === 1 ? "person" : "people"}`} />
        </div>
      </section>
      <section className="wrap" id="attestation" style={{ paddingBottom: 64 }}>
        <div className="card grid cols-2" style={{ gap: 32 }}>
          <div className="stack">
            <span className="label" style={{ color: "var(--lilac)" }}>Attestation for the last reply</span>
            <h2 className="display-md">Proof the thought was private.</h2>
            <p className="body muted">The model runs inside Intel TDX with NVIDIA confidential GPUs on NEAR AI Cloud, and signs each reply with a key that never leaves the enclave. The app hashes the exact bytes it sent and received, recovers the signer from the signature, and checks that address is in the model&apos;s attestation report before it charges the pet. The charge carries the hash of that signed text as its receipt. A reply it can&apos;t verify is free and marked unproven. The prompt and the model for each brain size are stored on the contract, and every charged thought commits the hash of its exact request. It also publishes a diary snapshot to NEARFS in a NEAR transaction (the summary, diary events and tricks, with the conversation only as a hash), and the memory root on chain is that snapshot&apos;s sha256.</p>
            <div className="row"><Button href={`/prove?pet=${pet.id}`} variant="secondary" size="sm">Check every link for {pet.name}</Button></div>
          </div>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "10px 20px", alignContent: "start" }}>
            <span className="muted">Model</span><span className="num">{tierFor(pet.level).model} (level {pet.level})</span>
            <span className="muted">Tier</span><span className="num">Private TEE on NEAR AI Cloud</span>
            <span className="muted">Enclave</span><span className="num">Intel TDX + NVIDIA confidential GPU</span>
            <span className="muted">Per reply</span><span className="num">-{thoughtNear(pet.level)} NEAR, charged by brain.kibble.near</span>
            <span className="muted">Contract</span><span className="num">pets.kibble.near</span>
          </div>
        </div>
      </section>
    </>
  );
}
