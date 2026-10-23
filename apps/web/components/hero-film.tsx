"use client";

import { useEffect, useRef, useState } from "react";

/* The Kibble film on the landing page. It loops silently with captions until the visitor asks for
   sound; then the full narrated cut plays from the start with controls, on the same element and
   inside the click, so browsers allow the sound. Reduced motion or data saver shows the poster
   and waits for a press. */

const HERO = "/film/kibble-hero.mp4";
const FILM = "/film/kibble-film.mp4";
const POSTER = "/film/kibble-poster.jpg";
const CAPTIONS = "/film/kibble-captions.json";
type Cue = { start: number; end: number; text: string };

export function HeroFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<"loop" | "film" | "still">("still");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // captions are real text over the video, timed from the film's own cue list, so they stay readable on a phone
  const [cues, setCues] = useState<Cue[]>([]);
  const [caption, setCaption] = useState("");
  useEffect(() => {
    fetch(CAPTIONS).then((r) => r.json()).then((d: { cues?: Cue[] }) => setCues(d.cues ?? [])).catch(() => undefined);
  }, []);
  const onTime = () => {
    const t = ref.current?.currentTime ?? 0;
    const c = cues.find((x) => t >= x.start && t <= x.end);
    setCaption((cur) => (c?.text ?? "") === cur ? cur : c?.text ?? "");
  };

  // start the silent loop after mount, unless motion or data is unwelcome
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const save = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (reduce || save) return;
    v.src = HERO;
    v.muted = true;
    v.loop = true;
    v.autoplay = true;
    setMode("loop");
    void v.play().catch(() => undefined);
    // the silent loop pauses when scrolled away and resumes on the way back
    const io = new IntersectionObserver(([e]) => {
      if (modeRef.current !== "loop") return;
      if (e.isIntersecting) void v.play().catch(() => undefined);
      else v.pause();
    }, { threshold: 0.2 });
    io.observe(v);
    return () => io.disconnect();
  }, []);

  const watch = () => {
    const v = ref.current;
    if (!v) return;
    v.src = FILM;
    v.loop = false;
    v.muted = false;
    v.controls = true;
    v.currentTime = 0;
    setMode("film");
    void v.play().catch(() => undefined);
  };

  const backToLoop = () => {
    const v = ref.current;
    if (!v) return;
    v.controls = false;
    v.src = HERO;
    v.muted = true;
    v.loop = true;
    setMode("loop");
    void v.play().catch(() => undefined);
  };

  return (
    <div className="kb-film">
      <video
        ref={ref}
        className="kb-film__video"
        poster={POSTER}
        muted
        playsInline
        preload="none"
        aria-label={mode === "film" ? "The Kibble film, narrated" : "The Kibble film, playing silently with captions"}
        onEnded={() => { if (modeRef.current === "film") backToLoop(); }}
        onTimeUpdate={onTime}
      />
      <span className={`kb-film__caption ${caption ? "kb-film__caption--on" : ""}`} aria-live="off">{caption}</span>
      {mode !== "film" && (
        <button type="button" className="kb-film__play" onClick={watch}>
          <span className="kb-film__icon" aria-hidden="true">▶</span>
          Watch with sound · 1½ min
        </button>
      )}
    </div>
  );
}
