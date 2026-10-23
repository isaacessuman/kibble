"use client";

import { useEffect, useRef, useState } from "react";

/* The Kibble film on the landing page. It waits on its poster with a big play button and never
   starts by itself; a press plays the narrated cut from the start with sound and controls, on the
   same element and inside the click, so browsers allow the sound. Captions are drawn as page text
   from the film's own cue list while it plays. */

const FILM = "/film/kibble-film.mp4";
const POSTER = "/film/kibble-poster.jpg";
const CAPTIONS = "/film/kibble-captions.json";
type Cue = { start: number; end: number; text: string };

export function HeroFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [cues, setCues] = useState<Cue[]>([]);
  const [caption, setCaption] = useState("");

  useEffect(() => {
    fetch(CAPTIONS).then((r) => r.json()).then((d: { cues?: Cue[] }) => setCues(d.cues ?? [])).catch(() => undefined);
  }, []);

  const onTime = () => {
    const t = ref.current?.currentTime ?? 0;
    const c = cues.find((x) => t >= x.start && t <= x.end);
    setCaption((cur) => ((c?.text ?? "") === cur ? cur : c?.text ?? ""));
  };

  const play = () => {
    const v = ref.current;
    if (!v) return;
    if (!v.src) v.src = FILM;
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
        poster={POSTER}
        playsInline
        preload="none"
        aria-label="The Kibble film, narrated"
        onEnded={ended}
        onTimeUpdate={onTime}
      />
      <span className={`kb-film__caption ${playing && caption ? "kb-film__caption--on" : ""}`} aria-live="off">{caption}</span>
      {!playing && (
        <button type="button" className="kb-film__big" onClick={play} aria-label="Play the Kibble film with sound, one and a half minutes">
          <span className="kb-film__disc" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="44" height="44"><path d="M7 4.5l13 7.5-13 7.5z" fill="currentColor" /></svg>
          </span>
          <span className="kb-film__len">Watch with sound · 1½ min</span>
        </button>
      )}
    </div>
  );
}
