"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, PetSprite, Strip } from "@/components/kibble";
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
      <section className="wrap stack" style={{ gap: 8, paddingTop: 40, paddingBottom: 24 }}>
        <span className="label" style={{ color: "var(--kibble-deep)" }}>The shelter</span>
        <h1 className="display-lg">Pets whose owners vanished.</h1>
        <p className="body muted" style={{ maxWidth: "60ch" }}>A pet asleep and untouched for two weeks ends up here. Anyone who brings {FOOD_NEAR} NEAR of food can take it home. The NFT moves to you; its memory, record and diary come along, so it will remember being left and being found.</p>
      </section>
      {msg && <section className="wrap" style={{ paddingBottom: 16 }}><Strip tone={msg.tone} busy={busy !== null && msg.tone === "chain"}>{msg.text}</Strip></section>}
      <section className="wrap grid cols-4" style={{ paddingBottom: 72, gap: 20 }}>
        {pets.length === 0 && (
          <div className="card stack" style={{ gridColumn: "1 / -1", gap: 8 }}>
            <span className="display-md">The shelter is empty.</span>
            <span className="body muted">Every pet on Kibble is being looked after right now. Check back; or make sure yours never ends up here by keeping its bowl full.</span>
            <div className="row"><Button href="/town" variant="secondary">Back to the town</Button></div>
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
