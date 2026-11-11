"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { NEW, atOld, moved, sendPets } from "@/lib/move";
import { allSessions } from "@/lib/session";

/* At the old address (playkibble.netlify.app): anyone without a guest pet goes straight to
   playkibble.com; anyone with one gets a bar to bring their pets over first (lib/move.ts). Telegram's
   in-app view is left alone: it carries pets over through Telegram's storage instead. */
export function MoveBar() {
  const [pets, setPets] = useState<string[] | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "done" | "blocked">("idle");

  useEffect(() => {
    if (!atOld()) return;
    const q = new URLSearchParams(location.search);
    const telegram = location.pathname.startsWith("/tg") || /tgWebApp/.test(location.hash) || /Telegram/i.test(navigator.userAgent);
    if (q.get("stay") === "1" || telegram) return;
    const list = allSessions();
    if (!list.length || moved()) { location.replace(NEW + location.pathname + location.search + location.hash); return; }
    setPets(list.map((s) => s.petName));
  }, []);

  if (!pets) return null;
  const go = async () => {
    setState("busy");
    try { await sendPets(); setState("done"); } catch { setState("blocked"); }
  };
  const names = pets.length === 1 ? pets[0] : `your ${pets.length} pets`;
  return createPortal(
    <div className="kb-inst kb-inst--bar kb-move" role="region" aria-label="Kibble has moved">
      <img src="/app/icon-192.png" alt="" width={28} height={28} />
      {state === "done" ? (
        <span className="kb-inst__txt"><b>{names} moved.</b> They&apos;re waiting at playkibble.com, in the tab that just opened.</span>
      ) : (
        <span className="kb-inst__txt"><b>Kibble lives at playkibble.com now.</b> {state === "blocked" ? "The new tab didn't answer. If your browser blocked it, allow pop-ups for this site, then tap again." : `Bring ${names} along: one tap, nothing to sign.`}</span>
      )}
      {state === "done"
        ? <a className="kb-inst__go" href={NEW}>Open</a>
        : <button type="button" className="kb-inst__go" onClick={go} disabled={state === "busy"}>{state === "busy" ? "Moving…" : "Move my pets"}</button>}
    </div>,
    document.body,
  );
}
