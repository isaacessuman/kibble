"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";

/* The birth, "Nursery Garden" (Isaac, 1 Nov): a pup bred on /breed lands here with ?born=1 and is shown
   in the nursery, out of its egg, with what it got from whom. Its family story is asked for here too
   (POST /born runs once per pet), so a wallet that redirected after signing still gets one. */
export function BirthReveal({ pet, parents }: { pet: Pet; parents: { id: string; name: string; species: string }[] | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("born") !== "1" || !parents) return;
    // only a pup born today: an old link (or one shared on) opens the pet's page as usual
    if (pet.ageDays === 0) setOpen(true);
    void fetch(`/api/pet/${pet.id}/born`, { method: "POST" }).catch(() => undefined);
    url.searchParams.delete("born");
    try { window.history.replaceState(null, "", url.pathname + url.search + url.hash); } catch { /* ignore */ }
  }, [pet.id, pet.ageDays, parents]);
  useEffect(() => { if (open) ref.current?.showModal(); }, [open]);
  if (!open || !parents) return null;
  const from = (s: string) => parents.filter((p) => p.species === s).map((p) => p.name);
  const like = from(pet.species);
  return (
    <dialog ref={ref} className="born" onClose={() => setOpen(false)} aria-labelledby="born-title">
      <div className="born__room">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={roomArt({ ...pet, mood: "content" })} alt={`${pet.name}, a ${pet.species}`} className="born__pup" />
        <span className="born__shell born__shell--l" aria-hidden="true" />
        <span className="born__shell born__shell--r" aria-hidden="true" />
      </div>
      <div className="born__card">
        <h2 id="born-title" className="display-md">{pet.name} is born!</h2>
        <p className="body muted" style={{ margin: 0 }}>
          A {pet.species} with the {pet.personality} personality, child of {parents.map((p) => p.name).join(" and ")}, minted on NEAR{pet.owner ? ` to ${pet.owner}` : ""}.
        </p>
        <div className="born__chips">
          <span>Level {pet.level}</span>
          <span>{like.length === 2 ? `A ${pet.species} like both parents` : like.length === 1 ? `A ${pet.species} like ${like[0]}` : `A ${pet.species}`}</span>
          <span>{pet.trait ? (pet.trait === "comet" ? "Born with a comet mark" : `Rare: ${pet.trait}`) : "No rare trait"}</span>
        </div>
        <div className="born__parents">
          {parents.map((p) => <span key={p.id}><b>{p.name}</b> +20 XP, rests two days</span>)}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
          <Button onClick={() => ref.current?.close()}>Meet {pet.name}</Button>
          <Button variant="secondary" href={`https://x.com/intent/post?text=${encodeURIComponent(`${pet.name} was just born on Kibble, a pet that pays for its own thoughts on @NEARProtocol:`)}&url=${encodeURIComponent(`https://playkibble.com/pet/${pet.id}`)}`}>Share the birth</Button>
        </div>
      </div>
    </dialog>
  );
}
