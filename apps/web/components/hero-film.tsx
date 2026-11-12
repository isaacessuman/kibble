"use client";

import { useEffect, useRef, useState } from "react";

/* The Kibble film on the landing page. It waits on its poster with a big play button and never
   starts by itself; a press plays the narrated cut from the start with sound and controls, on the
   same element and inside the click, so browsers allow the sound. Captions are drawn as page text
   from the film's own cue list while it plays. Full screen shows only the video, so there the same
   cues come from a native caption track, switched on only while the film is full screen. */

const FILM = "/film/kibble-film.mp4";
const POSTER = "/film/kibble-poster.jpg";
const CAPTIONS = "/film/kibble-captions.json";
const CAPTIONS_VTT = "/film/kibble-captions.vtt";
type Cue = { start: number; end: number; text: string };

/** A narrated line can run 170 characters over 16 seconds: on screen that was a big blob over the picture
    (12 Nov, Isaac). Each cue is cut at its sentences and commas into pieces of a line or two (about 60
    characters), and each piece gets its share of the cue's time by length, so it keeps pace with the voice. */
export function shortCues(cues: Cue[], max = 60): Cue[] {
  const out: Cue[] = [];
  for (const c of cues) {
    const parts = c.text.split(/(?<=[.:;!?,])\s+/).flatMap((p) => {
      if (p.length <= max) return [p];
      const words = p.split(/\s+/), lines: string[] = [];
      let cur = "";
      for (const w of words) { if (cur && (cur + " " + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; }
      if (cur) lines.push(cur);
      return lines;
    });
    const chunks: string[] = [];
    for (const p of parts) {
      const last = chunks[chunks.length - 1];
      if (last !== undefined && (last + " " + p).length <= max) chunks[chunks.length - 1] = last + " " + p; else chunks.push(p);
    }
    const total = chunks.reduce((a, x) => a + x.length, 0) || 1;
    let t = c.start;
    for (const ch of chunks) { const d = ((c.end - c.start) * ch.length) / total; out.push({ start: t, end: t + d, text: ch }); t += d; }
  }
  return out;
}

/** The landing film by default; other films (Judge's tour on How it works) pass their own files and label. */
export function HeroFilm({ film = FILM, poster = POSTER, captions = CAPTIONS, captionsVtt = CAPTIONS_VTT, label = "Watch with sound · 2 min", ariaLabel = "Play the Kibble film with sound, two minutes", title = "The Kibble film, narrated" }: { film?: string; poster?: string; captions?: string; captionsVtt?: string; label?: string; ariaLabel?: string; title?: string } = {}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [cues, setCues] = useState<Cue[]>([]);
  const [caption, setCaption] = useState("");

  // native captions only while the video itself is full screen (desktop browsers, and iPhone's own player)
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const show = (on: boolean) => { const t = v.textTracks[0]; if (t) t.mode = on ? "showing" : "hidden"; };
    const onChange = () => show(document.fullscreenElement === v || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement === v);
    const onBegin = () => show(true), onEnd = () => show(false);
    show(false);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    v.addEventListener("webkitbeginfullscreen", onBegin);
    v.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      v.removeEventListener("webkitbeginfullscreen", onBegin);
      v.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, []);

  useEffect(() => {
    fetch(captions).then((r) => r.json()).then((d: { cues?: Cue[] }) => setCues(shortCues(d.cues ?? []))).catch(() => undefined);
  }, [captions]);

  const onTime = () => {
    const t = ref.current?.currentTime ?? 0;
    const c = cues.find((x) => t >= x.start && t <= x.end);
    setCaption((cur) => ((c?.text ?? "") === cur ? cur : c?.text ?? ""));
  };

  const play = () => {
    const v = ref.current;
    if (!v) return;
    // phones get the 720p cut (public/film/*-sm.mp4), about half the size or less
    if (!v.src) v.src = window.innerWidth < 760 ? film.replace(/\.mp4$/, "-sm.mp4") : film;
    v.muted = false;
    v.controls = true;
    setPlaying(true);
    void v.play().catch(() => undefined);
  };

  const ended = () => {
    const v = ref.current;
    if (!v) return;
    v.controls = false;
    v.currentTime = 0;
    v.load(); // back to the poster
    setCaption("");
    setPlaying(false);
  };

  return (
    <div className="kb-film">
      <video
        ref={ref}
        className="kb-film__video"
        poster={poster}
        playsInline
        preload="none"
        aria-label={title}
        onEnded={ended}
        onTimeUpdate={onTime}
      >
        <track kind="captions" src={captionsVtt} srcLang="en" label="English" />
      </video>
      <span className={`kb-film__caption ${playing && caption ? "kb-film__caption--on" : ""}`} aria-live="off">{caption}</span>
      {!playing && (
        <button type="button" className="kb-film__big" onClick={play} aria-label={ariaLabel}>
          <span className="kb-film__disc" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="44" height="44"><path d="M7 4.5l13 7.5-13 7.5z" fill="currentColor" /></svg>
          </span>
          <span className="kb-film__len">{label}</span>
        </button>
      )}
    </div>
  );
}
