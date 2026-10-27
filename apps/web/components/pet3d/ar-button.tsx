"use client";

import { useEffect, useRef, useState } from "react";

/* "See it in my room" (Isaac, 27 Oct): on a phone, the camera opens and the pet sits on a real table
   or floor, toy-sized, wearing what it wears. It uses the phone's own AR viewer, nothing to install:
   - Android: Google's Scene Viewer, opened straight from the tap with the pet as one model built by
     /api/pet3d (a viewer can't be opened later, after the tap, so nothing waits in between);
   - iPhone and iPad: Quick Look, with the pet built in the browser (components/pet3d/usdz.ts) ahead of
     the tap.
   Anything else gets a clear note saying where it works. Every outcome shows a message, never nothing. */

type Mode = "android" | "ios" | "other";

export function ArButton({ species, wear = [], dye = null, name, className }: { species: string; wear?: string[]; dye?: string | null; name: string; className?: string }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usdz = useRef<{ key: string; url: string } | null>(null);
  const items = wear.slice().sort().join(",");
  const path = `/api/pet3d?species=${encodeURIComponent(species)}${items ? `&wear=${encodeURIComponent(items)}` : ""}${dye ? `&dye=${encodeURIComponent(dye)}` : ""}`;

  useEffect(() => {
    const ql = document.createElement("a").relList?.supports?.("ar") ?? false;
    setMode(ql ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : "other");
    // back from an Android phone without Google's AR viewer
    const u = new URL(location.href);
    if (u.searchParams.get("ar") === "unavailable") {
      setNote("This phone couldn't open Google's AR viewer. It needs the Google app and Google Play Services for AR, both free on the Play Store.");
      u.searchParams.delete("ar");
      history.replaceState(history.state, "", u.href);
    }
  }, []);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 9000);
    return () => clearTimeout(t);
  }, [note]);

  // iPhone: build the AR file in the background, so the tap opens it at once
  useEffect(() => {
    if (mode !== "ios") return;
    let live = true;
    const t = setTimeout(() => {
      import("./usdz").then((m) => m.buildUsdz(species, items ? items.split(",") : [], dye)).then((url) => {
        if (!live) { URL.revokeObjectURL(url); return; }
        if (usdz.current) URL.revokeObjectURL(usdz.current.url);
        usdz.current = { key: path, url };
      }).catch(() => undefined);
    }, 600);
    return () => { live = false; clearTimeout(t); };
  }, [mode, path, species, items, dye]);

  // Quick Look opens from a link marked rel="ar" with an image inside; a file built in the page needs
  // a download name too, and the link must be in the page when it is clicked
  const quickLook = (url: string) => {
    const a = document.createElement("a");
    a.rel = "ar";
    a.href = `${url}#allowsContentScaling=1`;
    a.download = `${name}.usdz`;
    a.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
    a.appendChild(document.createElement("img"));
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 4000);
    // still on the page after a few seconds: Quick Look did not open
    setTimeout(() => { if (document.visibilityState === "visible" && document.hasFocus()) setNote(`If ${name} didn't open, check Safari isn't in a private window and that Settings › Screen Time allows AR Quick Look.`); }, 3500);
  };

  const open = () => {
    setNote(null);
    if (mode === "android") {
      const file = new URL(path, location.href).href;
      const back = new URL(location.href);
      back.searchParams.set("ar", "unavailable");
      // still here after a few seconds: Google's viewer did not take over
      setTimeout(() => { if (document.visibilityState === "visible") setNote(`Google's AR viewer didn't open. It needs the Google app (and Google Play Services for AR for the camera view), both free on the Play Store.`); }, 3500);
      location.href = `intent://arvr.google.com/scene-viewer/1.0?file=${encodeURIComponent(file)}&mode=ar_preferred&resizable=true&title=${encodeURIComponent(name)}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(back.href)};end;`;
      setNote(`Opening your camera… point it at the floor or a table to place ${name}.`);
      return;
    }
    if (mode === "ios") {
      if (usdz.current?.key === path) { quickLook(usdz.current.url); return; }
      setBusy(true);
      setNote(`Getting ${name} ready…`);
      import("./usdz").then((m) => m.buildUsdz(species, items ? items.split(",") : [], dye)).then((url) => {
        usdz.current = { key: path, url };
        setNote(null);
        quickLook(url);
      }).catch(() => setNote("Your phone couldn't build the AR view. Try again in a moment.")).finally(() => setBusy(false));
      return;
    }
    setNote(`Open this page on your phone to put ${name} in your room: Chrome on Android, or Safari on iPhone.`);
  };

  return (
    <>
      <button type="button" className={className} onClick={open} disabled={busy} aria-label={`See ${name} in your room`}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2l8 4.5v9L12 20l-8-4.5v-9z" /><path d="M12 11l8-4.5M12 11v9M12 11L4 6.5" /></svg>
        {busy ? "Getting ready…" : "See it in my room"}
      </button>
      {note && (
        <span role="status" style={{ position: "fixed", left: "50%", bottom: "calc(96px + env(safe-area-inset-bottom, 0px))", transform: "translateX(-50%)", zIndex: 1000, width: "min(420px, calc(100vw - 32px))", padding: "12px 16px", borderRadius: 16, background: "var(--ink, #1f1a2e)", color: "var(--cream-000, #fff)", fontSize: 14, lineHeight: 1.45, boxShadow: "0 8px 28px rgba(31,26,46,.25)", textAlign: "center" }} onClick={() => setNote(null)}>
          {note}
        </span>
      )}
    </>
  );
}
