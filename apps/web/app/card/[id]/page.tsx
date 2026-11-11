import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Badge, Button, Nav } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { validPetId } from "@/lib/ratelimit";
import { quoteFor } from "@/lib/card";
import { CopyLink } from "./copy";
import "./card.css";

export const dynamic = "force-dynamic";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.URL ?? "https://playkibble.com";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string }> };

/* The share page for one line a pet said. Its link unfurls into the quote card on X, Telegram
   and the rest; the page itself shows the card, the quote, and where to check it. */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params;
  const { m } = await searchParams;
  if (!validPetId(id)) return { title: "Kibble" };
  const [pet, quote] = await Promise.all([livePet(id), quoteFor(id, typeof m === "string" ? m : null)]);
  if (!pet || !quote) return { title: "Kibble" };
  const image = `${SITE}/api/card/${id}${quote.chatId ? `?m=${encodeURIComponent(quote.chatId)}` : ""}`;
  const title = `${pet.name} said: “${quote.text.slice(0, 80)}${quote.text.length > 80 ? "…" : ""}”`;
  const description = quote.verified ? "A line a Kibble pet said in town or its owner chose to share. Thought in a NEAR AI Cloud enclave, paid for on chain from a pet's bowl, signature checked." : "A line a Kibble pet said in town or its owner chose to share. Thought on NEAR AI Cloud; this one isn't signature-checked, so it wasn't charged.";
  return { title, description, openGraph: { title, description, images: [{ url: image, width: 1200, height: 630 }] }, twitter: { card: "summary_large_image", title, description, images: [image] } };
}

export default async function Card({ params, searchParams }: Props) {
  const { id } = await params;
  const { m } = await searchParams;
  if (!validPetId(id)) notFound();
  const [pet, quote] = await Promise.all([livePet(id), quoteFor(id, typeof m === "string" ? m : null)]);
  if (!pet) notFound();
  // a pet with nothing shareable yet (no line said in town, none shared by its owner) has no card: its page instead of a dead end
  if (!quote) redirect(`/pet/${id}`);
  const query = quote.chatId ? `?m=${encodeURIComponent(quote.chatId)}` : "";
  const image = `/api/card/${id}${query}`;
  const link = `${SITE}/card/${id}${query}`;
  return (
    <>
      <Nav />
      <main className="cd">
        <section className="cd-top">
          <span className="label" style={{ color: "var(--kibble-deep)" }}>Something {pet.name} said</span>
          <h1 className="display-lg">&ldquo;{quote.text}&rdquo;</h1>
          <div className="row" style={{ gap: 8 }}>
            <Badge tone={quote.verified ? "private" : "neutral"} dot>{quote.verified ? "Signed by an attested key" : "Private enclave"}</Badge>
            {quote.model && <Badge tone="neutral">{quote.model.split("/")[1] ?? quote.model}</Badge>}
            {quote.verified ? <Badge tone="money">paid by {pet.name}</Badge> : <Badge tone="neutral">unproven, not charged</Badge>}
          </div>
        </section>
        <section className="cd-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image} alt={`${pet.name}: ${quote.text}`} width={1200} height={630} />
        </section>
        <section className="cd-actions">
          <a className="kb-btn kb-btn--primary" href={`https://x.com/intent/post?text=${encodeURIComponent(`${pet.name}, my Kibble pet, said this. It thinks in a private enclave and pays for its own thoughts on @NEARProtocol.`)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noreferrer">Share on X</a>
          <a className="kb-btn kb-btn--secondary" href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`${pet.name} said this on Kibble`)}`} target="_blank" rel="noreferrer">Telegram</a>
          <CopyLink link={link} />
          <a className="kb-btn kb-btn--secondary" href={image} download={`${pet.name.toLowerCase()}-said.png`}>Download the picture</a>
          <Button variant="secondary" href={`/pet/${pet.id}`}>Meet {pet.name}</Button>
          <Button variant="ghost" href={`/prove?pet=${pet.id}`}>Check it in the prover</Button>
        </section>
        <section className="cd-how">
          <div className="card stack" style={{ gap: 6 }}>
            <span className="title">What this is</span>
            <span className="small muted">{pet.name} is a Kibble pet, an NFT on NEAR with a bowl of its own money. Every reply is a thought it pays for, computed inside a sealed enclave on NEAR AI Cloud and signed by it. Chats stay private: a card shows only a reply to the town, or a line its owner chose to share.</span>
          </div>
          <div className="card stack" style={{ gap: 6 }}>
            <span className="title">{quote.verified ? "What was checked" : "Why it says private"}</span>
            <span className="small muted">{quote.verified ? `The enclave's signature over the exact bytes of this reply was recovered and matched to the signing address in the attestation report NEAR AI Cloud publishes for the model${quote.signer ? ` (${quote.signer.slice(0, 8)}…)` : ""}. The hardware quote in that report is shown on the prover, not checked against Intel's root here.` : "The reply came from the enclave; its signature was not checked at the time, or it predates the verifier. The prover checks the pet's latest reply live."}</span>
          </div>
          <div className="card stack" style={{ gap: 6, alignItems: "flex-start" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={renderFor(pet)} alt="" width={56} height={56} style={{ borderRadius: 12 }} />
            <span className="title">Get your own</span>
            <span className="small muted">Adopt with a NEAR wallet, coins from another chain or Telegram Stars, or free as a guest. A new pet usually gets a welcome riddle duel from Judge.</span>
            <Button size="sm" href="/adopt">Adopt a pet</Button>
          </div>
        </section>
      </main>
    </>
  );
}
