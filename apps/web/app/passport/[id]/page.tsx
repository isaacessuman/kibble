import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Nav } from "@/components/kibble";
import { DenHeader } from "@/components/den-header";
import { livePet } from "@/lib/live";
import { renderFor, roomArt } from "@/lib/pets";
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
  // a made-up pet number never gets a cached page stored under it (read once, 1 Nov audit: it was read twice)
  const pet = await livePet(id).catch(() => null);
  if (!pet) notFound();
  const { state, stamps } = await swr(`page:passport2:${id}`, 20_000, async () => {
    const [state, stamps] = await Promise.all([pocketState(id).catch(() => null), stampsOf(id).catch(() => [])]);
    return { state, stamps };
  });
  return (
    <>
      <Nav active="My pets" />
      <main className="pp">
        <DenHeader art={roomArt(pet)} artAlt={`${pet.name}, a ${pet.species}`} mood={pet.mood} eyebrow="Passport" title={`${pet.name}'s passport`} lede={`Who ${pet.name} is, what anyone can check about it, and its pocket on Base with a stamp for every spend.`}>
          <Link className="small kb-standalone" href={`/pet/${id}`}>Back to {pet.name}</Link>
        </DenHeader>

        <section className="pp-id">
          <div className="pp-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={renderFor(pet)} alt="" width={120} height={120} />
            <dl className="pp-card__facts">
              <dt>Name</dt><dd>{pet.name}</dd>
              <dt>Kind</dt><dd>{pet.species} · {pet.personality}</dd>
              <dt>Token</dt><dd className="num">#{pet.id} on pets.kibble.near</dd>
              <dt>Owner</dt><dd className="num">{pet.owner}</dd>
              <dt>Age</dt><dd>{pet.ageDays} {pet.ageDays === 1 ? "day" : "days"} · level {pet.level}</dd>
            </dl>
          </div>
          <ul className="pp-checks">
            <li><span className="pp-tick" aria-hidden="true">✓</span><span className="stack" style={{ gap: 2 }}><b>Its brain runs in a sealed enclave</b><span className="small muted">Every reply is signed inside NEAR AI Cloud and checked before {pet.name} pays for it.</span><Link className="small" href={`/prove?pet=${id}`}>Check it yourself</Link></span></li>
            <li><span className="pp-tick" aria-hidden="true">✓</span><span className="stack" style={{ gap: 2 }}><b>Its memory is fingerprinted on NEAR</b><span className="small muted">The diary&apos;s hash is kept by the contract, so nobody can quietly rewrite it.</span><Link className="small" href={`/prove?pet=${id}`}>See the fingerprint</Link></span></li>
            <li><span className="pp-tick" aria-hidden="true">✓</span><span className="stack" style={{ gap: 2 }}><b>Its money sits in its own bowl</b><span className="small muted">Kept under its token, so a sale moves it with {pet.name}.</span><Link className="small" href={`/pet/${id}/ledger`}>Open the ledger</Link></span></li>
          </ul>
        </section>

        <section className="pp-intro">
          <h2 className="display-md">Its pocket on Base</h2>
          <p className="body muted">{pet.name} has an address on Base that nobody else can hold, derived by NEAR Chain Signatures from pets.kibble.near and the path <span className="num">{state?.path ?? "…"}</span>. The contract asks the MPC network to sign only what {pet.name}&apos;s owner asks: a USDC transfer, a plain ETH send, or cancelling a USDC allowance (never granting one). Every spend leaves a stamp below.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Badge tone="chain">NEAR Chain Signatures</Badge><Badge tone="neutral">Base · USDC</Badge></div>
        </section>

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
