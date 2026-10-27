"use client";

import { useEffect, useState } from "react";
import { Button, PageHero } from "@/components/kibble";
import { receivePets } from "@/lib/move";
import { allSessions } from "@/lib/session";

/* playkibble.com/move: opened by the old address (playkibble.netlify.app) to receive its guest pets
   (lib/move.ts). Only that address, in the tab that opened this one, can hand pets over. */
export function MoveClient() {
  const [res, setRes] = useState<{ added: string[]; total: number } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    // a reload of this page after the move has nothing to receive: the pets are already here
    receivePets().then(setRes).catch(() => { const here = allSessions(); if (here.length) setRes({ added: [], total: here.length }); else setErr(true); });
  }, []);
  return (
    <main>
      <PageHero compact tone="mint" art="/town/places/lawn.jpg" eyebrow="Moving house" title="Your pets, at their new address." lede="Kibble moved from playkibble.netlify.app to playkibble.com. Guest pets are kept in your browser, so they come across from the old address." />
      <section className="wrap" style={{ paddingBlock: 32, display: "grid", gap: 14, maxWidth: 640 }}>
        {!res && !err && <p className="body">Bringing your pets over…</p>}
        {res && (res.added.length
          ? <><p className="body"><b>{res.added.join(", ")}</b> {res.added.length === 1 ? "is" : "are"} here now. Everything else (their bowls, savings and memories) was always on NEAR, so nothing else needs moving.</p><Button href="/my">See my pets</Button></>
          : <><p className="body">{res.total ? "Your pets were already here." : "There were no guest pets to bring."}</p><Button href="/my">My pets</Button></>)}
        {err && <><p className="body">Open this from the old address: go to playkibble.netlify.app and tap <b>Move my pets</b> in the bar at the top. If you signed in with a wallet, just connect it here; nothing needs moving.</p><Button variant="secondary" href="/">Go to Kibble</Button></>}
      </section>
    </main>
  );
}
