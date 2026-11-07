"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/* "See it in my room" (Isaac, 27 Oct): on a phone, the camera opens and the pet sits on a real table
   or floor, toy-sized (30 cm), wearing what it wears. It uses the phone's own AR viewer, nothing to
   install:
   - Android: Google's Scene Viewer, opened straight from the tap with the pet as one model built by
     /api/pet3d (a viewer can't be opened later, after the tap, so nothing waits in between);
   - iPhone and iPad, in any browser: Quick Look, from a .usdz file the server builds and hosts
     (/api/pet3d/room), fetched in the background so the tap opens it at once.
   Anything else gets a clear note saying where it works. Every outcome shows a message, never nothing. */

type Mode = "android" | "ios" | "other";

export function ArButton({ species, wear = [], dye = null, palette = null, name, className, label = "See it in my room" }: { species: string; wear?: string[]; dye?: string | null; palette?: string | null; name: string; className?: string; label?: string }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hosted = useRef<{ key: string; url: string } | null>(null);
  const items = wear.slice().sort().join(",");
  const query = `species=${encodeURIComponent(species)}${items ? `&wear=${encodeURIComponent(items)}` : ""}${dye ? `&dye=${encodeURIComponent(dye)}` : ""}${palette && !dye ? `&palette=${encodeURIComponent(palette.toLowerCase())}` : ""}`;

  useEffect(() => {
    // any iPhone or iPad browser (Chrome there doesn't always say it supports AR links, but opens them)
    const ua = navigator.userAgent;
    const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const ql = apple || (document.createElement("a").relList?.supports?.("ar") ?? false);
    setMode(ql ? "ios" : /Android/i.test(ua) ? "android" : "other");
    // back from an Android phone without Google's AR viewer
    const u = new URL(location.href);
    // sent here from Telegram to see it in the room: point at the button (AR needs a tap of its own)
    if (u.searchParams.get("ar") === "open") {
      setNote(`Tap See it in my room to put ${name} on your floor or table.`);
      u.searchParams.delete("ar");
      history.replaceState(history.state, "", u.href);
    }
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

  const fetchHosted = () => fetch(`/api/pet3d/room?${query}`).then((r) => r.json()).then((j: { url?: string }) => {
    if (!j.url) throw new Error("no file");
    hosted.current = { key: query, url: j.url };
    return j.url;
  });
  // iPhone: get the AR file ready in the background, so the tap opens it at once
  useEffect(() => {
    if (mode !== "ios") return;
    const t = setTimeout(() => { fetchHosted().catch(() => undefined); }, 400);
    return () => clearTimeout(t);
  }, [mode, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Quick Look opens from a link marked rel="ar" with an image inside
  const quickLook = (url: string) => {
    const a = document.createElement("a");
    a.rel = "ar";
    a.href = `${url}#allowsContentScaling=1`;
    a.appendChild(document.createElement("img"));
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 4000);
  };

  const open = () => {
    setNote(null);
    // inside Telegram's Mini App the web view can't open AR Quick Look or Google's viewer (it shows the raw file):
    // hand the pet's page to Telegram's own link opener (Safari's viewer on iPhone, the browser on Android),
    // where the same button works
    const tg = (window as unknown as { Telegram?: { WebApp?: { initData?: string; openLink?: (u: string) => void } }; TelegramWebviewProxy?: unknown });
    if (tg.TelegramWebviewProxy || tg.Telegram?.WebApp?.initData) {
      const page = new URL(location.href);
      page.searchParams.set("ar", "open");
      if (page.pathname.startsWith("/pet/")) page.hash = "style";
      if (tg.Telegram?.WebApp?.openLink) tg.Telegram.WebApp.openLink(page.href);
      else window.open(page.href, "_blank");
      setNote(`Opening ${name}'s page outside Telegram: tap See it in my room there.`);
      return;
    }
    if (mode === "android") {
      const file = new URL(`/api/pet3d?${query}`, location.href).href;
      const back = new URL(location.href);
      back.searchParams.set("ar", "unavailable");
      // still here after a few seconds: Google's viewer did not take over
      setTimeout(() => { if (document.visibilityState === "visible") setNote(`Google's AR viewer didn't open. It needs the Google app (and Google Play Services for AR for the camera view), both free on the Play Store.`); }, 3500);
      location.href = `intent://arvr.google.com/scene-viewer/1.0?file=${encodeURIComponent(file)}&mode=ar_preferred&resizable=true&title=${encodeURIComponent(name)}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(back.href)};end;`;
      setNote(`Opening your camera… point it at the floor or a table to place ${name}.`);
      return;
    }
    if (mode === "ios") {
      if (hosted.current?.key === query) { quickLook(hosted.current.url); return; }
      setBusy(true);
      setNote(`Getting ${name} ready…`);
      // ready within the moment: open it; slower: ask for a second tap (a late open can be refused)
      const t0 = Date.now();
      fetchHosted().then((url) => {
        if (Date.now() - t0 < 900) { setNote(null); quickLook(url); } else setNote(`${name} is ready: tap See it in my room.`);
      }).catch(() => setNote("Your phone couldn't get the AR view. Try again in a moment.")).finally(() => setBusy(false));
      return;
    }
    setNote(`Open this page on your phone to put ${name} in your room: Chrome on Android, or Safari or Chrome on iPhone.`);
  };

  return (
    <>
      <button type="button" className={className} onClick={open} disabled={busy} aria-label={`See ${name} in your room`}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2l8 4.5v9L12 20l-8-4.5v-9z" /><path d="M12 11l8-4.5M12 11v9M12 11L4 6.5" /></svg>
        {busy ? "Getting ready…" : label}
      </button>
      {/* drawn on the page itself, at the top of the screen, so no bar or panel of the page can cover it */}
      {note && createPortal(
        <span role="status" style={{ position: "fixed", left: "50%", top: "calc(14px + env(safe-area-inset-top, 0px))", transform: "translateX(-50%)", zIndex: 2147483000, width: "min(420px, calc(100vw - 32px))", padding: "12px 16px", borderRadius: 16, background: "var(--ink, #1f1a2e)", color: "var(--cream-000, #fff)", fontSize: 14, lineHeight: 1.45, boxShadow: "0 8px 28px rgba(31,26,46,.25)", textAlign: "center" }} onClick={() => setNote(null)}>
          {note}
        </span>,
        document.body,
      )}
    </>
  );
}
