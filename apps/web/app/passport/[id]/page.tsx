import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Nav, PageHero } from "@/components/kibble";
import { livePet } from "@/lib/live";
import { renderFor } from "@/lib/pets";
import { EXPLORER, pocketState, stampsOf } from "@/lib/pocket";
import "./passport.css";
import { swr } from "@/lib/swr";

export const metadata: Metadata = { title: "Passport · Kibble", description: "A pet's pocket on Base and the stamp for every spend, signed through NEAR Chain Signatures." };
export const dynamic = "force-dynamic";

/* The passport: the pet's pocket address on Base, what is in it, and one stamp per spend, each
   with the Basescan link. Anyone can read it; only the owner can add to it, by spending. */
export default async function Passport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,10}$/.test(id)) notFound();
  // a made-up pet number never gets a cached page stored under it
  if (!(await livePet(id).catch(() => null))) notFound();
  const { pet, state, stamps } = await swr(`page:passport:${id}`, 20_000, async () => {
    const pet = await livePet(id);
    if (!pet) return { pet: null, state: null, stamps: [] as Awaited<ReturnType<typeof stampsOf>> };
    const [state, stamps] = await Promise.all([pocketState(id).catch(() => null), stampsOf(id).catch(() => [])]);
    return { pet, state, stamps };
  });
  if (!pet) notFound();
  return (
    <>
      <Nav active="My pets" />
      <main className="pp">
        <PageHero
          eyebrow="Passport"
          tone="sky"
          art={renderFor(pet)}
          artAlt={`${pet.name}, a ${pet.species}`}
          title={pet.name}
          lede={<>{pet.name} has a pocket on Base that nobody else can hold: an address derived by NEAR Chain Signatures from pets.kibble.near and the path <span className="num">pet-{id}</span>. The MPC network signs only what the contract passes it, and the contract passes only what {pet.name}&apos;s owner asks: a USDC transfer, a plain ETH send, or cancelling a USDC allowance (never granting one). Every spend leaves a stamp here.</>}
        >
          <Badge tone="chain">NEAR Chain Signatures</Badge>
          <Badge tone="neutral">Base · USDC</Badge>
          <Link className="small" href={`/pet/${id}`}>Back to {pet.name}</Link>
        </PageHero>

        <section className="card pp-pocket">
          {state ? (
            <>
              <div className="stack" style={{ gap: 4 }}>
                <span className="label muted">In the pocket</span>
                <span className="display-lg">{Number(state.usdc).toFixed(2)} USDC</span>
                <span className="small muted">{Number(state.eth).toFixed(5)} ETH for gas</span>
              </div>
              <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                <span className="label muted">Address on Base</span>
                <a className="num small" href={state.explorer} target="_blank" rel="noreferrer" style={{ wordBreak: "break-all" }}>{state.address}</a>
                <span className="small muted">Send USDC and a little ETH here to fill it.</span>
              </div>
            </>
          ) : (
            <span className="body muted">The pocket could not be read right now.</span>
          )}
        </section>

        <section className="stack" style={{ gap: 12, paddingBottom: 64 }}>
          <h2 className="display-md">Stamps</h2>
          {stamps.length === 0 && <p className="body muted">No spends yet. The first stamp lands when {pet.name}&apos;s owner spends from the pocket.</p>}
          <ol className="pp-stamps">
            {stamps.map((s) => (
              <li key={s.txHash} className="card pp-stamp">
                <span className="pp-stamp__seal" aria-hidden="true">BASE</span>
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <span className="title">{s.amount} USDC · {s.what}</span>
                  <span className="small muted">to <span className="num">{s.to.slice(0, 10)}…{s.to.slice(-6)}</span> · {new Date(s.at).toUTCString().slice(5, 22)}</span>
                  <a className="small" href={`${EXPLORER}/tx/${s.txHash}`} target="_blank" rel="noreferrer">Basescan</a>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>
    </>
  );
}
