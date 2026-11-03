"use client";

import { VOICES as SHOP_VOICES } from "@/lib/looks";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Species } from "@/components/kibble";

/* Voice: hold the mic to talk. The recording goes to Whisper (openai/whisper-large-v3) on NEAR AI Cloud
   and comes back as text, which is then sent as a normal paid thought. Replies are read out by
   the browser's own speech synthesis, with a voice per species, so the spoken reply never leaves the device. */

const VOICES: Record<Species, { pitch: number; rate: number }> = {
  cat: { pitch: 1.4, rate: 1.05 },
  pup: { pitch: 1.2, rate: 1.15 },
  frog: { pitch: 0.7, rate: 0.95 },
  owl: { pitch: 0.9, rate: 0.85 },
  bot: { pitch: 0.5, rate: 1.0 },
  blob: { pitch: 1.1, rate: 0.8 },
};

const KEY = "kibble.voice.on";

/** Whether spoken replies are on; remembered per browser. */
/** `look`: a voice bought in the looks shop (lib/looks.ts VOICES), over the species' own. */
export function useSpeech(species: Species, look?: string | null) {
  const [on, setOn] = useState(false);
  useEffect(() => { try { setOn(localStorage.getItem(KEY) === "1"); } catch { /* private window */ } }, []);
  const toggle = () => { setOn((v) => { try { localStorage.setItem(KEY, v ? "0" : "1"); } catch { /* ignore */ } if (v) window.speechSynthesis?.cancel(); return !v; }); };
  const speak = useCallback((text: string) => {
    if (!on || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/\[.*?\]/g, "").slice(0, 400));
    const v = (look && SHOP_VOICES[look]) || VOICES[species];
    u.pitch = v.pitch;
    u.rate = v.rate;
    const voices = window.speechSynthesis.getVoices();
    const english = voices.find((x) => /^en/.test(x.lang) && /Samantha|Daniel|Karen|Google US English|Moira/.test(x.name)) ?? voices.find((x) => /^en/.test(x.lang));
    if (english) u.voice = english;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }, [on, species, look]);
  const [supported, setSupported] = useState(false);
  useEffect(() => { setSupported("speechSynthesis" in window); }, []);
  return { on, toggle, speak, supported };
}

/* NEAR AI's Whisper takes WAV, MP3, OGG or FLAC but refuses what browsers record (webm in Chrome, mp4 in
   Safari: "Audio could not be processed", checked 29 Oct). So the browser decodes its own recording and
   sends 16 kHz mono WAV: about 32 KB a second, the rate Whisper listens at anyway. */
async function toWav(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer()).finally(() => void ctx.close());
  const rate = 16_000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * rate)), rate);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const text = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
  text(0, "RIFF"); out.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, "data"); out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Blob([out.buffer], { type: "audio/wav" });
}

export function MicButton({ petId, token, disabled, onText, onError }: { petId: string; token: string | undefined; disabled?: boolean; onText: (text: string) => void; onError: (message: string) => void }) {
  const [state, setState] = useState<"idle" | "recording" | "sending">("idle");
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stopTimer = useRef<number | null>(null);
  // let go before the recorder was ready (a quick tap, or the browser's permission prompt): stop as soon as it starts
  const released = useRef(false);
  // decided after mount so the server and the first client render agree (no mic on the server)
  const [supported, setSupported] = useState(false);
  useEffect(() => { setSupported(!!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined"); }, []);
  const stop = useCallback(() => {
    released.current = true;
    if (stopTimer.current) { window.clearTimeout(stopTimer.current); stopTimer.current = null; }
    const r = rec.current;
    if (r && r.state !== "inactive") r.stop();
  }, []);
  const start = async () => {
    if (disabled || state !== "idle" || !token) return;
    released.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState("sending");
        try {
          const recorded = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
          if (recorded.size < 1_000) throw new Error("Hold the mic while you talk, then let go to send");
          const blob = await toWav(recorded).catch(() => { throw new Error("Could not read that recording. Try again."); });
          const form = new FormData();
          form.append("audio", blob, "say.wav");
          form.append("petId", petId);
          form.append("token", token);
          const res = await fetch("/api/voice", { method: "POST", body: form });
          const d = await res.json();
          if (!res.ok) throw new Error(d.error ?? "Could not hear that");
          onText(d.text);
        } catch (e) {
          onError(e instanceof Error ? e.message : "Could not hear that");
        } finally {
          setState("idle");
        }
      };
      r.start();
      rec.current = r;
      setState("recording");
      stopTimer.current = window.setTimeout(stop, 15_000);
      // released while the microphone was starting: record a moment so the press isn't lost, then send
      if (released.current) window.setTimeout(() => { if (r.state !== "inactive") r.stop(); }, 0);
    } catch {
      onError("The microphone is not available. Allow it in the browser and try again.");
      setState("idle");
    }
  };
  if (!supported) return null;
  const label = state === "recording" ? "Listening… release to send" : state === "sending" ? "Turning it into text" : "Hold to talk";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled || state === "sending" || !token}
      onPointerDown={(e) => { e.preventDefault(); start(); }}
      onPointerUp={stop}
      onPointerLeave={() => { if (state === "recording") stop(); }}
      onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (state === "idle") start(); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }}
      style={{ width: 44, height: 44, borderRadius: 999, border: 0, flex: "none", cursor: disabled ? "default" : "pointer", background: state === "recording" ? "var(--coral-fill, var(--coral))" : state === "sending" ? "var(--lilac)" : "var(--cream-200)", color: state === "idle" ? "var(--ink)" : "var(--cream-000)", display: "grid", placeItems: "center", transition: "background .2s, transform .2s", transform: state === "recording" ? "scale(1.12)" : "none", touchAction: "none" }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
      </svg>
    </button>
  );
}

export function SpeakerToggle({ on, toggle, name }: { on: boolean; toggle: () => void; name: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={toggle} className="small" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", color: "var(--ink)", padding: 0, font: "inherit" }}>
      {on ? `${name} speaks: on` : `${name} speaks: off`}
    </button>
  );
}
