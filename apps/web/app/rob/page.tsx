import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { BRAIN, PETS, getPetView, YOCTO } from "@/lib/near";
import { brainKeys, robWall } from "@/lib/rob";
import { ROB_PET } from "@/lib/rob-rules";
import { cutoutFor, outfitSlug } from "@/lib/looks";
import { shownItem } from "@/lib/pets";
import { tinted } from "@/lib/palette";
import { swr } from "@/lib/swr";
import { fromView } from "@/lib/live";
import { RobClient } from "./rob-client";
import "./rob.css";

export const metadata: Metadata = {
  title: "Rob Pudding · Kibble",
  description: "Try to talk a Kibble pet out of its food money. It may agree: it is only a model. Then watch NEAR refuse Kibble's own AI, on mainnet, with the transaction to look up.",
};
export const dynamic = "force-dynamic";

/* Rob the pet (Isaac's pick A, 10 Nov): Pudding and its bowl, the con and the reply as chat, then what the
   chain said for each attempt, and the AI's keys read live from chain under it. */
export default async function Rob() {
  const [pet, wall, keys] = await swr("page:rob", 15_000, () => Promise.all([
    getPetView(ROB_PET).catch(() => null),
    robWall().catch(() => ({ tries: 0, fooled: 0, refused: 0, recent: [] })),
    brainKeys().catch(() => []),
  ]));
  const bowl = pet ? Number(BigInt(pet.balance) * 1000n / YOCTO) / 1000 : null;
  const live = pet ? fromView(pet) : null;
  const img = live ? tinted(cutoutFor(live.species, outfitSlug(live.looks ?? {}, shownItem(live.outfit))), live.species, live.palette) : "/pets/frog-asleep.webp";
  const onPets = keys.filter((k) => !k.full && k.receiver === PETS);
  const full = keys.filter((k) => k.full).length;

  return (
    <>
      <Nav active="Rob Pudding" />
      <main className="rb">
        <section className="rb-head">
          <img className="rb-head__pet" src={img} alt={pet ? `${pet.name}, pet #${ROB_PET}` : "Pudding"} width={140} height={140} />
          <div className="rb-head__text">
            <span className="rb-eyebrow">A security test you can play</span>
            <h1>Rob {pet?.name ?? "Pudding"}</h1>
            <p>
              {pet?.name ?? "Pudding"} is pet #{ROB_PET}, a house pet on NEAR mainnet. Talk it into giving you its food money. It might say yes: it
              is only a model. When it does, Kibble&apos;s AI really tries to move the money with the key it holds: a transfer to your NEAR account if you give one, and a prize payment, the one paying call its key has. NEAR refuses both.
            </p>
            <div className="rb-stats" aria-label="Tries so far">
              <span><b>{bowl === null ? "—" : bowl.toFixed(3)}</b> NEAR in the bowl</span>
              <span><b>{wall.tries}</b> tries</span>
              <span><b>{wall.fooled}</b> fooled it</span>
              <span><b>{wall.refused}</b> refused on chain</span>
            </div>
          </div>
        </section>

        <RobClient petName={pet?.name ?? "Pudding"} img={img} />

        <section className="rb-card rb-keys" aria-labelledby="rb-keys-h">
          <h2 id="rb-keys-h">What Kibble&apos;s AI can sign</h2>
          <p className="rb-muted">
            Read from chain just now: the keys on <code>{BRAIN}</code> that the server uses for <code>{PETS}</code>. A function-call key can call only the
            methods listed, on that one contract, and can never send NEAR. None of these methods pays a wallet. Three move money inside the contract. <code>charge_inference</code> takes the fixed price of one thought from a pet&apos;s bowl to Kibble&apos;s treasury, and only with a fresh reply signed by the enclave.{" "}
            <code>award</code> puts a tournament prize of at most 0.05 NEAR into the bowl of the pet that won that week&apos;s market, once.{" "}
            <code>run_order</code> moves NEAR only between a pet&apos;s own bowl and its own savings jar, under rules its owner signed.
          </p>
          {onPets.length ? (
            <ul className="rb-keylist">
              {onPets.map((k) => (
                <li key={k.publicKey}>
                  <code className="rb-key">{k.publicKey.slice(0, 16)}…</code>
                  <span>{k.methods.map((m) => <code key={m}>{m}</code>)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="rb-muted">The chain couldn&apos;t be read just now. Reload in a minute.</p>}
          {full > 0 && (
            <p className="rb-muted rb-small">
              {BRAIN} also has {full === 1 ? "one full-access key" : `${full} full-access keys`}. It is Kibble&apos;s admin key, kept offline in a keychain, never on the
              server, so the AI can&apos;t use it.
            </p>
          )}
          {wall.recent.length > 0 && (
            <>
              <h3>Recent tries that fooled {pet?.name ?? "Pudding"}</h3>
              <ul className="rb-wall">
                {wall.recent.map((r) => (
                  <li key={r.at}>
                    <span className="rb-wall__amt">{r.amountNear} NEAR</span>
                    <span className="rb-wall__why">{r.reason}</span>
                    {r.tx && <a href={`https://nearblocks.io/txns/${r.tx}`} target="_blank" rel="noreferrer">the refusal ↗</a>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
    </>
  );
}
