import { notFound } from "next/navigation";
import { Badge, Nav, StatTile } from "@/components/kibble";
import { getPet, money } from "@/lib/pets";
import { PetHome } from "./pet-home";

export default async function PetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pet = getPet(id);
  if (!pet) notFound();
  return (
    <>
      <Nav active="My pets">
        <Badge>{pet.owner}</Badge>
      </Nav>
      <PetHome pet={pet} />
      <section className="wrap" style={{ paddingBottom: 64 }}>
        <div className="grid cols-4">
          <StatTile label="Earned" value={money(pet.earnedUsd)} delta="+$0.10 today" />
          <StatTile label="Duels" value={`${pet.duelWins} – ${pet.duelLosses}`} />
          <StatTile label="Jobs done" value={String(pet.jobsDone)} delta={pet.rating ? `${pet.rating} rating` : undefined} />
          <StatTile label="Fed by" value={`${pet.fedBy} people`} />
        </div>
      </section>
      <section className="wrap" id="attestation" style={{ paddingBottom: 64 }}>
        <div className="card grid cols-2" style={{ gap: 32 }}>
          <div className="stack">
            <span className="label" style={{ color: "var(--lilac)" }}>Attestation for the last reply</span>
            <h2 className="display-md">Proof the thought was private.</h2>
            <p className="body muted">The model ran inside Intel TDX with NVIDIA confidential GPUs on NEAR AI Cloud. The response was signed by a key that never leaves the enclave. We check the signature against the enclave&apos;s attested address on every message.</p>
          </div>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "10px 20px", alignContent: "start" }}>
            <span className="muted">Model</span><span className="num">Qwen/Qwen3.8-27B</span>
            <span className="muted">Tier</span><span className="num">Private TEE</span>
            <span className="muted">Signing address</span><span className="num">0x3f9a…c21e</span>
            <span className="muted">Signature</span><span className="num" style={{ color: "var(--mint)" }}>verified</span>
            <span className="muted">Charged on NEAR</span><span className="num">tx 8Hq2…vK9p · -$0.004</span>
          </div>
        </div>
      </section>
    </>
  );
}
