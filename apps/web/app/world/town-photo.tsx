"use client";

import { useEffect, useState, type RefObject } from "react";
import type { WorldApi } from "@/lib/world/engine";

/* Photo mode: the camera comes loose, the buttons go, and the shot can be framed as a postcard from Kibble Town
   (the picture itself, drawn by the game, with the pet's name and the day on it), then saved or shared. */

const load = (blob: Blob) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(blob); });

/** The shot on a cream postcard: a border, and a strip along the bottom with the town, the pet and the date. */
export async function postcard(shot: Blob, pet: string | null): Promise<Blob | null> {
  const img = await load(shot);
  // a tall phone shot gets a taller strip and bigger letters for its width, so the card still reads
  const w = img.width, tall = img.height > w, pad = Math.round(w * 0.025), strip = Math.round(w * (tall ? 0.13 : 0.085)), cv = document.createElement("canvas");
  cv.width = w + pad * 2; cv.height = img.height + pad * 2 + strip;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#fbf3e4"; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(img, pad, pad);
  g.strokeStyle = "rgba(31,26,46,.12)"; g.lineWidth = Math.max(2, w / 600); g.strokeRect(pad, pad, w, img.height);
  URL.revokeObjectURL(img.src);
  await document.fonts?.ready;
  const y = pad + img.height + strip / 2, f = (px: number) => Math.round(px * (w / (tall ? 1050 : 1600)));
  g.textBaseline = "middle"; g.textAlign = "left"; g.fillStyle = "#1f1a2e";
  g.font = `600 ${f(58)}px 'Fredoka', 'Baloo 2', system-ui, sans-serif`;
  g.fillText("Greetings from Kibble Town", pad + f(8), y - f(12));
  g.font = `400 ${f(30)}px 'Baloo 2', system-ui, sans-serif`; g.fillStyle = "#5b5470";
  const day = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  g.fillText(`${pet ? `${pet} · ` : ""}${day}`, pad + f(10), y + f(34));
  g.textAlign = "right"; g.font = `700 ${f(30)}px 'Baloo 2', system-ui, sans-serif`; g.fillStyle = "#c4560a";
  g.fillText("playkibble.com", cv.width - pad - f(8), y + f(4));
  return new Promise((res) => cv.toBlob((b) => res(b), "image/jpeg", 0.9));
}

export function PhotoMode({ api, pet, phone, onClose }: { api: RefObject<WorldApi | null>; pet: string | null; phone: boolean; onClose: () => void }) {
  const [framed, setFramed] = useState(true), [busy, setBusy] = useState(false), [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null), [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.code === "Escape") { e.preventDefault(); if (shot) setShot(null); else onClose(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [shot, onClose]);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  const take = async () => {
    const a = api.current; if (!a || busy) return;
    setBusy(true); setNote(null);
    try {
      const raw = await a.snap();
      const blob = raw && framed ? await postcard(raw, pet) : raw;
      if (!blob) throw new Error("The picture didn't come out. Try again.");
      setShot({ blob, url: URL.createObjectURL(blob) });
    } catch (e) { setNote(e instanceof Error ? e.message : "The picture didn't come out."); }
    finally { setBusy(false); }
  };
  const name = `kibble-town-${new Date().toISOString().slice(0, 10)}.jpg`;
  const file = shot ? new File([shot.blob], name, { type: "image/jpeg" }) : null;
  const canShare = !!file && typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] });
  const share = async () => {
    if (!file) return;
    try { await navigator.share({ files: [file], title: "Kibble Town", text: `${pet ? `${pet} in ` : ""}Kibble Town, where AI pets live on NEAR · playkibble.com` }); }
    catch (e) { if ((e as Error).name !== "AbortError") setNote("Sharing didn't work here. Save it instead."); }
  };
  const tweet = `https://x.com/intent/post?text=${encodeURIComponent(`${pet ? `${pet} in ` : "A postcard from "}Kibble Town, where AI pets live on NEAR 📸`)}&url=${encodeURIComponent("https://playkibble.com/town")}`;

  if (shot) return (
    <div className="wd-photo-view" role="dialog" aria-label="Your photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture made here, from a blob */}
      <img src={shot.url} alt={`A photo of Kibble Town${pet ? ` with ${pet}` : ""}`} />
      <div className="wd-row">
        <a className="wd-btn" href={shot.url} download={name}>Save</a>
        {canShare && <button className="wd-btn" onClick={() => void share()}>Share</button>}
        <a className="wd-btn wd-btn--2" href={tweet} target="_blank" rel="noreferrer">Post on X</a>
        <button className="wd-btn wd-btn--2" onClick={() => setShot(null)}>Take another</button>
      </div>
      {!canShare && <p className="wd-small">Save it first, then add it to your post.</p>}
      {note && <p className="wd-small">{note}</p>}
    </div>
  );
  return (
    <div className="wd-photo-bar" role="toolbar" aria-label="Photo mode">
      <span className="wd-photo-hint">{phone ? "Drag to turn · the stick moves · + and − zoom" : "Drag to turn · scroll to zoom · WASD to move"}</span>
      <div className="wd-photo-row">
        <button className="wd-chip wd-chip--btn" onClick={() => api.current?.photoZoom(1.25)} aria-label="Zoom out">−</button>
        <button className="wd-photo-shutter" onClick={() => void take()} disabled={busy} aria-label="Take the photo"><span /></button>
        <button className="wd-chip wd-chip--btn" onClick={() => api.current?.photoZoom(0.8)} aria-label="Zoom in">+</button>
      </div>
      <div className="wd-photo-row">
        <button className={`wd-chip wd-chip--btn${framed ? " on" : ""}`} aria-pressed={framed} onClick={() => setFramed((f) => !f)}>✉︎ Postcard</button>
        <button className="wd-chip wd-chip--btn" onClick={onClose}>Done</button>
      </div>
      {note && <span className="wd-photo-hint">{note}</span>}
    </div>
  );
}
