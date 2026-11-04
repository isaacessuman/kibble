"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/kibble";
import { roomArt, type Pet } from "@/lib/pets";
import { useWallet } from "@/lib/wallet";

/* The wake-up, "Rescue Home" (Isaac, 2 Nov): a pet taken home from the shelter lands here with ?home=1 and
   is shown awake in its room, blanket off, bowl full. Only for the wallet that just took it (its owner now)
   and only while it's awake and fed; an old link opens the page as usual. */
export function HomeReveal({ pet }: { pet: Pet }) {
  const wallet = useWallet();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("home") === "1") setAsked(true); }, []);
  useEffect(() => {
    if (!asked || !wallet.ready) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("home");
    try { window.history.replaceState(null, "", url.pathname + url.search + url.hash); } catch { /* ignore */ }
    if (wallet.account && pet.owner === wallet.account && pet.mood !== "asleep") setOpen(true);
  }, [asked, pet.owner, pet.mood, wallet.ready, wallet.account]);
  useEffect(() => { if (open) ref.current?.showModal(); }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className="born" onClose={() => setOpen(false)} aria-labelledby="home-title">
      <div className="born__room born__room--den">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={roomArt({ ...pet, mood: "content" })} alt={`${pet.name}, awake`} className="born__pup" />
      </div>
      <div className="born__card">
        <h2 id="home-title" className="display-md">{pet.name} woke up</h2>
        <p className="body muted" style={{ margin: 0 }}>It&apos;s yours now. It keeps its diary, its level, its friends and its looks; what its old owner told it stays private to them, so you start a fresh page together.</p>
        <div className="born__chips">
          <span>Level {pet.level} kept</span>
          <span>{pet.kibble} of 8 kibble</span>
          {pet.trait && <span>{pet.trait}</span>}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
          <Button onClick={() => ref.current?.close()}>Say hello to {pet.name}</Button>
          <Button variant="secondary" onClick={() => { ref.current?.close(); window.location.hash = "life"; }}>Read its diary</Button>
        </div>
      </div>
    </dialog>
  );
}
