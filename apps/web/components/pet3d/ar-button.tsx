"use client";

import { createElement, useEffect, useRef, useState } from "react";

/* "See it in my room" (Isaac, 27 Oct): on a phone, the camera opens and the pet sits on a real table
   or floor, wearing what it wears. It uses the phone's own AR viewer (Android Scene Viewer, iPhone
   Quick Look, or WebXR in Chrome as a last resort) through Google's model-viewer, given the pet as one model built by
   /api/pet3d. Nothing to install. On a computer it says to open the page on a phone. */

type MV = HTMLElement & { canActivateAR?: boolean; activateAR?: () => Promise<void> };

export function ArButton({ species, wear = [], dye = null, name, className }: { species: string; wear?: string[]; dye?: string | null; name: string; className?: string }) {
  const mv = useRef<MV | null>(null);
  const [ready, setReady] = useState(false);
  const [can, setCan] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const src = `/api/pet3d?species=${encodeURIComponent(species)}${wear.length ? `&wear=${encodeURIComponent(wear.slice().sort().join(","))}` : ""}${dye ? `&dye=${encodeURIComponent(dye)}` : ""}`;

  // model-viewer is loaded only on a device that can show AR, so a computer never downloads it
  useEffect(() => {
    const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
    if (!phone) { setCan(false); return; }
    let live = true;
    import("@google/model-viewer").then(() => { if (live) setReady(true); }).catch(() => live && setCan(false));
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const el = mv.current;
    if (!ready || !el) return;
    const check = () => setCan(Boolean(el.canActivateAR));
    el.addEventListener("load", check);
    const t = setTimeout(check, 4000);
    return () => { el.removeEventListener("load", check); clearTimeout(t); };
  }, [ready, src]);

  const open = async () => {
    setNote(null);
    if (!can || !mv.current?.activateAR) {
      setNote(`Open this page on your phone to put ${name} in your room: it works in Safari on iPhone and Chrome on Android.`);
      return;
    }
    try { await mv.current.activateAR(); } catch { setNote("Your phone didn't open its AR view. Try again, or update the browser."); }
  };

  return (
    <>
      <button type="button" className={className} onClick={() => void open()} aria-label={`See ${name} in your room`}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2l8 4.5v9L12 20l-8-4.5v-9z" /><path d="M12 11l8-4.5M12 11v9M12 11L4 6.5" /></svg>
        See it in my room
      </button>
      {note && <span role="status" style={{ fontSize: 13, lineHeight: 1.45 }}>{note}</span>}
      {ready && createElement("model-viewer", {
        ref: mv, src: new URL(src, location.href).href, ar: "",
        // the phone's own viewers first: Scene Viewer downloads the model itself and Quick Look (Safari)
        // decodes textures as images, both inside the site's security policy; in-page WebXR last
        "ar-modes": "scene-viewer quick-look webxr", "ar-scale": "auto", "ar-placement": "floor",
        alt: `${name} in 3D`, loading: "eager", reveal: "manual",
        style: { position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" },
      })}
    </>
  );
}
