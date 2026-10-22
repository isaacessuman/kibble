"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, PetSprite, Strip, PageHero } from "@/components/kibble";
import { renderFor, type Pet } from "@/lib/pets";
import { PETS } from "@/lib/guest-sign";
import { nearToYocto, useWallet, describeTxError } from "@/lib/wallet";

const FOOD_NEAR = 0.2;

export function ShelterClient({ pets }: { pets: Pet[] }) {
  const router = useRouter();
  const wallet = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "warn" | "money" | "chain"; text: string } | null>(null);

  const adopt = async (p: Pet) => {
    setBusy(p.id);
    setMsg({ tone: "chain", text: `Confirm ${FOOD_NEAR} NEAR of food in your wallet. ${p.name} wakes up in your care with its memory intact.` });
    try {
      await wallet.call(PETS, "adopt_abandoned", { pet_id: p.id }, nearToYocto(FOOD_NEAR), "60000000000000");
      setMsg({ tone: "money", text: `${p.name} is yours. It remembers everything that happened before.` });
      setTimeout(() => router.push(`/pet/${p.id}`), 1500);
    } catch (e) {
      setMsg({ tone: "warn", text: describeTxError(e, "The adoption did not go through") });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHero eyebrow="The shelter" tone="sky" art="/town/places/shelter.jpg" artAlt="The shelter, a small house with a heart on its door" title="Pets whose owners vanished." lede={`A pet asleep and untouched for two weeks ends up here. Anyone who brings ${FOOD_NEAR} NEAR of food can take it home. The NFT moves to you; its memory, record and diary come along, so it will remember being left and being found.`}>
        <Badge tone="chain">{pets.length === 0 ? "nobody here tonight" : `${pets.length} waiting`}</Badge>
        <Button href="/town" variant="secondary" size="sm">See the town</Button>
      </PageHero>
      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}
      <section className="wrap grid cols-4" style={{ paddingBottom: 72, gap: 20 }}>
        {pets.length === 0 && (
          <div className="card row" style={{ gridColumn: "1 / -1", gap: 24, alignItems: "center", flexWrap: "wrap", background: "var(--sky-soft)" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/pets/pup-asleep.webp" alt="" width={120} height={120} style={{ borderRadius: "var(--radius-md)", opacity: .7, filter: "grayscale(.4)" }} />
            <div className="stack" style={{ gap: 6, flex: 1, minWidth: 240 }}>
              <span className="display-md">The lights are off. Nobody is here.</span>
              <span className="body muted">Every pet on Kibble is being looked after right now. A pet comes here after two weeks asleep with an empty bowl; a ghost on the town lawn is the week before that, and one feed brings it back.</span>
              <div className="row"><Button href="/town" variant="secondary" size="sm">Back to the town</Button><Button href="/adopt" size="sm">Adopt a new one</Button></div>
            </div>
          </div>
        )}
        {pets.map((p) => (
          <div key={p.id} className="card stack" style={{ padding: 16, gap: 12 }}>
            <PetSprite src={renderFor(p)} species={p.species} mood="asleep" name={p.name} level={p.level} size="100%" />
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="display-md">{p.name}</span><span className="label muted">{p.species}</span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {p.trait && <Badge tone="rare">{p.trait}</Badge>}<Badge>Level {p.level}</Badge><Badge>{p.ageDays} days</Badge><Badge tone="warn" dot>Asleep</Badge>
            </div>
            <span className="small muted">Left by {p.owner || "a guest"}. {p.jobsDone} jobs done, {p.duelWins} duels won.</span>
            {wallet.account ? (
              <Button onClick={() => adopt(p)} disabled={busy !== null}>{busy === p.id ? "Adopting" : `Adopt for ${FOOD_NEAR} NEAR of food`}</Button>
            ) : (
              <Button variant="secondary" onClick={() => wallet.connect().catch(() => undefined)}>Connect a wallet to adopt</Button>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
