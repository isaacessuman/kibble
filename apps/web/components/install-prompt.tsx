"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { atOld } from "@/lib/move";

/* "Install Kibble" (Isaac, 27 Oct): on a phone, a gentle offer to put Kibble on the home screen, where
   it opens full screen from its own icon, no store needed. Android installs it in one tap (the browser's
   own install dialog); iPhone and iPad can't be installed from a page, so it shows the two taps in the
   Share menu. It waits for a second page or half a minute, never shows inside the installed app, and a
   "not now" keeps it away for two weeks. Preview any time with ?install=1 (?install=ios for the iPhone steps). Shown as a slim bar across the top. */

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const KEY = "kibble.install.later";
const QUIET = 14 * 24 * 3600 * 1000;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

const Share = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></svg>;
const Plus = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8v8M8 12h8" /></svg>;

export function InstallPrompt() {
  const [kind, setKind] = useState<"android" | "ios" | null>(null);
  const [show, setShow] = useState(false);
  const [steps, setSteps] = useState(false);
  const [bip, setBip] = useState<BIP | null>(null);
  const [chrome, setChrome] = useState(false);

  useEffect(() => {
    if (atOld()) return; // the old address shows the moving bar instead
    const q = new URLSearchParams(location.search).get("install");
    const forced = q !== null;
    const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone && !forced) return;
    const ua = navigator.userAgent;
    const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    setChrome(/CriOS/.test(ua));
    const later = Number(read(KEY) ?? 0);
    if (!forced && Date.now() - later < QUIET) return;
    // after a second page in this visit, or half a minute on the first
    let pages = 1;
    try { pages = Number(sessionStorage.getItem("kibble.pages") ?? 0) + 1; sessionStorage.setItem("kibble.pages", String(pages)); } catch { /* fine */ }
    const ready = (fn: () => void) => { if (forced || pages >= 2) fn(); else { const t = setTimeout(fn, 30_000); return () => clearTimeout(t); } };
    if (apple || (forced && (!/Android/.test(ua) || q === "ios"))) { setKind("ios"); return ready(() => setShow(true)); }
    if (forced) { setKind("android"); setShow(true); } // a preview, before the browser offers installing
    const onBip = (e: Event) => { e.preventDefault(); setBip(e as BIP); setKind("android"); ready(() => setShow(true)); };
    addEventListener("beforeinstallprompt", onBip);
    const onInstalled = () => setShow(false);
    addEventListener("appinstalled", onInstalled);
    return () => { removeEventListener("beforeinstallprompt", onBip); removeEventListener("appinstalled", onInstalled); };
  }, []);

  if (!show || !kind) return null;
  const later = () => { write(KEY, String(Date.now())); setShow(false); setSteps(false); };
  const install = async () => {
    if (kind === "ios") { setSteps(true); return; }
    if (!bip) return;
    await bip.prompt();
    const r = await bip.userChoice.catch(() => null);
    if (r?.outcome === "accepted") setShow(false); else later();
  };

  const sheet = steps && (
    <div className="kb-inst__scrim" onClick={() => setSteps(false)}>
      <div className="kb-inst__sheet" role="dialog" aria-modal="true" aria-label="Add Kibble to your home screen" onClick={(e) => e.stopPropagation()}>
        <img src="/app/icon-192.png" alt="" width={64} height={64} />
        <b>Add Kibble to your home screen</b>
        <ol>
          <li><span className="kb-inst__ico"><Share /></span><span>{chrome ? "Tap Share, at the top right in the address bar." : "Tap Share in Safari's toolbar."}</span></li>
          <li><span className="kb-inst__ico"><Plus /></span><span>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</span></li>
        </ol>
        <p>Kibble then opens full screen from its own icon, like any app.</p>
        <button type="button" className="kb-inst__go" onClick={() => { setSteps(false); setShow(false); write(KEY, String(Date.now())); }}>Got it</button>
      </div>
    </div>
  );

  // a slim bar across the top of the screen (Isaac's pick, 27 Oct)
  const body = (
    <div className="kb-inst kb-inst--bar" role="region" aria-label="Install Kibble">
      <img src="/app/icon-192.png" alt="" width={28} height={28} />
      <span className="kb-inst__txt"><b>Add Kibble to your home screen</b> · no app store</span>
      <button type="button" className="kb-inst__go" onClick={install}>{kind === "ios" ? "Add" : "Install"}</button>
      <button type="button" className="kb-inst__x" aria-label="Not now" onClick={later}>×</button>
    </div>
  );
  return createPortal(<>{body}{sheet}</>, document.body);
}
