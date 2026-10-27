"use client";

import { allSessions, importSessions } from "./session";

/* Kibble moved from playkibble.netlify.app to playkibble.com (Isaac, 27 Oct). A guest pet's keys live
   only in the browser, at the address it was adopted on, so they are carried over:
   - in a browser: the old address opens playkibble.com/move in a new tab and hands the keys over
     window to window (postMessage, checked both ways by origin; never in a URL or on our server);
   - inside Telegram: the old address leaves them in Telegram's own storage for this bot and user
     (CloudStorage, the same whatever the app's address), and playkibble.com picks them up and clears it.
   Anyone at the old address with no guest pet is simply sent to playkibble.com. */

const dev = typeof location !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export const OLD = dev ? "http://127.0.0.1:3000" : "https://playkibble.netlify.app";
export const NEW = dev ? "http://localhost:3000" : "https://playkibble.com";
export const atOld = () => location.origin === OLD;
const MOVED = "kibble.moved";

/** Old address, a browser tab: hand every guest pet to the new address. Resolves when it confirms. */
export function sendPets(): Promise<number> {
  const sessions = allSessions();
  return new Promise((done, fail) => {
    const w = window.open(`${NEW}/move`, "_blank");
    if (!w) { fail(new Error("blocked")); return; }
    const t = setTimeout(() => { removeEventListener("message", on); fail(new Error("timeout")); }, 60_000);
    const on = (e: MessageEvent) => {
      if (e.origin !== NEW || e.source !== w) return;
      if (e.data?.type === "kibble-move-ready") w.postMessage({ type: "kibble-move", sessions }, NEW);
      if (e.data?.type === "kibble-move-done") {
        clearTimeout(t); removeEventListener("message", on);
        try { localStorage.setItem(MOVED, String(Date.now())); } catch { /* fine */ }
        done(sessions.length);
      }
    };
    addEventListener("message", on);
  });
}
export const moved = () => { try { return !!localStorage.getItem(MOVED); } catch { return false; } };

/** New address, /move: ask the old tab that opened it for its pets, keep them (once per page). */
let receiving: Promise<{ added: string[]; total: number }> | null = null;
export function receivePets(): Promise<{ added: string[]; total: number }> {
  receiving ??= receiveOnce();
  return receiving;
}
function receiveOnce(): Promise<{ added: string[]; total: number }> {
  return new Promise((done, fail) => {
    const opener = window.opener as Window | null;
    if (!opener) { fail(new Error("no opener")); return; }
    const t = setTimeout(() => { removeEventListener("message", on); fail(new Error("timeout")); }, 8_000);
    const on = (e: MessageEvent) => {
      if (e.origin !== OLD || e.source !== opener || e.data?.type !== "kibble-move" || !Array.isArray(e.data.sessions)) return;
      clearTimeout(t); removeEventListener("message", on);
      const fresh = importSessions(e.data.sessions);
      opener.postMessage({ type: "kibble-move-done" }, OLD);
      done({ added: fresh.map((s) => s.petName), total: e.data.sessions.length });
    };
    addEventListener("message", on);
    opener.postMessage({ type: "kibble-move-ready" }, OLD);
  });
}

type Cloud = { setItem: (k: string, v: string, cb?: (e: unknown, ok?: boolean) => void) => void; getItem: (k: string, cb: (e: unknown, v?: string) => void) => void; removeItem: (k: string, cb?: (e: unknown) => void) => void };
const CKEY = "kibble_move";
/** Inside Telegram: at the old address, leave the pets in Telegram's storage; at the new one, take them. */
export async function telegramCarry(cloud: Cloud | undefined): Promise<string[]> {
  if (!cloud) return [];
  if (atOld()) {
    const s = allSessions();
    if (s.length) await new Promise<void>((ok) => cloud.setItem(CKEY, JSON.stringify(s), () => ok()));
    return [];
  }
  const raw = await new Promise<string | undefined>((ok) => cloud.getItem(CKEY, (_e, v) => ok(v)));
  if (!raw) return [];
  let list: unknown[] = [];
  try { list = JSON.parse(raw) as unknown[]; } catch { /* broken: drop it */ }
  const fresh = importSessions(list);
  cloud.removeItem(CKEY);
  return fresh.map((x) => x.petName);
}
