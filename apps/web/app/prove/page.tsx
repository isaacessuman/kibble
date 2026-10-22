import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { ProveClient } from "./prove-client";
import "./prove.css";

export const metadata: Metadata = { title: "The prover · Kibble", description: "Paste a pet's number and watch every link checked live: the words on chain, the prompt hash, the diary hash, the enclave's signature and its attestation." };

/* The prover: anyone can check, link by link, that a pet's thoughts are what Kibble says they
   are. Nothing here needs a wallet or a session. */
export default async function Prove({ searchParams }: { searchParams: Promise<{ pet?: string }> }) {
  const { pet } = await searchParams;
  return (
    <>
      <Nav active="Prover" />
      <ProveClient initialId={typeof pet === "string" && /^\d{1,10}$/.test(pet) ? pet : ""} />
    </>
  );
}
