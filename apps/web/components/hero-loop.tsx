"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motionWelcome } from "@/components/kibble";

/* The landing hero's family photo, alive. A seamless loop of the picture (the pets blink, breathe
   and wiggle) plays over the still and fades in once it is playing; it pauses when scrolled away.
   Each pet is also a hotspot: point at one (or tap it, or tab to it) and that pet notices you. Its
   own reaction clip, rendered from the same photo, plays over the loop with a speech bubble and
   hearts, then fades back. Reduced motion or data saver keeps the still and just shows the bubble. */

type PetKey = "owl" | "pup" | "cat" | "frog" | "bot" | "blob";
const PETS: Array<{ k: PetKey; name: string; line: string; box: [number, number, number, number] }> = [
  { k: "owl", name: "Owl", line: "Hoo goes there? Hello!", box: [2, 23, 44, 91] },
  { k: "pup", name: "Pup", line: "Pick me! Pick me!", box: [19, 39, 40, 90] },
  { k: "cat", name: "Cat", line: "Purr... you may pet me.", box: [38, 59, 37, 90] },
  { k: "frog", name: "Frog", line: "Ribbit! Hi, friend!", box: [56, 75, 41, 90] },
  { k: "bot", name: "Bot", line: "Beep boop. Human spotted!", box: [70, 86, 38, 80] },
  { k: "blob", name: "Blob", line: "Blorp! Hello, you!", box: [81, 99, 57, 92] },
];
const reactSrc = (k: PetKey) => `/brand/react/${k}.mp4`;

export function HeroLoop({ children }: { children: React.ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const rx = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [motion, setMotion] = useState(false);
  const [active, setActive] = useState<PetKey | null>(null);
  const [showing, setShowing] = useState(false);
  const warmed = useRef(false);

  useEffect(() => {
    if (!motionWelcome()) return;
    setMotion(true);
    // pick by the pixels the hero actually fills: phones 720p, laptops and desktops 1440p, and only
    // very large or very dense screens (over 2600 device pixels wide) the 4K loop
    const px = window.innerWidth * (window.devicePixelRatio || 1);
    setSrc(window.innerWidth < 760 ? "/brand/family-hero-loop-sm.mp4" : px > 2600 ? "/brand/family-hero-loop-4k.mp4" : "/brand/family-hero-loop.mp4");
  }, []);

  useEffect(() => {
    const v = vid.current, w = wrap.current;
    if (!src || !v || !w) return;
    void v.play().catch(() => undefined);
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) void v.play().catch(() => undefined);
      else v.pause();
    }, { threshold: 0.05 });
    io.observe(w);
    return () => io.disconnect();
  }, [src]);

  // the first time a pointer comes near the pets, fetch the six reaction clips so a hover answers at once
  const warm = useCallback(() => {
    if (warmed.current || !motion) return;
    warmed.current = true;
    for (const p of PETS) void fetch(reactSrc(p.k), { priority: "low" } as RequestInit).catch(() => undefined);
  }, [motion]);

  const react = useCallback((k: PetKey) => {
    setActive(k);
    const r = rx.current;
    if (!motion || !r) return;
    setShowing(false);
    r.src = reactSrc(k);
    r.currentTime = 0;
    void r.play().catch(() => undefined);
  }, [motion]);

  const calm = useCallback(() => {
    setActive(null);
    setShowing(false);
  }, []);

  return (
    <div ref={wrap} className={`kb-home-hero__photo${live ? " kb-home-hero__photo--live" : ""}`} onPointerEnter={warm}>
      {children}
      {src && <video ref={vid} className="kb-home-hero__loop" src={src} muted loop autoPlay playsInline preload="auto" aria-hidden="true" onPlaying={() => setLive(true)} />}
      {motion && (
        <video
          ref={rx}
          className={`kb-home-hero__react${showing && active ? " kb-home-hero__react--on" : ""}`}
          muted
          playsInline
          preload="none"
          aria-hidden="true"
          onPlaying={() => setShowing(true)}
          onEnded={calm}
        />
      )}
      <div className="kb-petspots">
        {PETS.map((p) => (
          <button
            key={p.k}
            type="button"
            className={`kb-petspot${active === p.k ? " kb-petspot--on" : ""}`}
            style={{ left: `${p.box[0]}%`, top: `${p.box[2]}%`, width: `${p.box[1] - p.box[0]}%`, height: `${p.box[3] - p.box[2]}%` }}
            aria-label={`Say hi to the ${p.name.toLowerCase()}`}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") react(p.k); }}
            onPointerLeave={(e) => { if (e.pointerType === "mouse" && active === p.k) calm(); }}
            onFocus={() => react(p.k)}
            onBlur={() => { if (active === p.k) calm(); }}
            onClick={() => (active === p.k ? calm() : react(p.k))}
          >
            <span className="kb-petspot__ring" aria-hidden="true" />
            {[0, 1, 2].map((i) => (
              <svg key={i} className={`kb-petspot__heart kb-petspot__heart--${i}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.5-9.2C1 8.2 3.3 5 6.6 5c2 0 3.5 1.1 4.4 2.6C11.9 6.1 13.4 5 15.4 5 18.7 5 21 8.2 19.5 11.8 17.5 16.4 12 21 12 21z" /></svg>
            ))}
            <span className="kb-petspot__bubble" role="status"><b>{p.name}</b>{p.line}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
