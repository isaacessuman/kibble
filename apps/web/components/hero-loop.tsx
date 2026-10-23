"use client";

import { useEffect, useRef, useState } from "react";
import { motionWelcome } from "@/components/kibble";

/* The landing hero's family photo, alive: a seamless six-second loop of the same picture (the pets
   blink, breathe and wiggle) plays over the still and fades in only once it is actually playing, so
   the photo never flickers. It pauses when scrolled away. Reduced motion or data saver keeps the still. */
export function HeroLoop({ children }: { children: React.ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!motionWelcome()) return;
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

  return (
    <div ref={wrap} className={`kb-home-hero__photo${live ? " kb-home-hero__photo--live" : ""}`}>
      {children}
      {src && <video ref={vid} className="kb-home-hero__loop" src={src} muted loop autoPlay playsInline preload="auto" aria-hidden="true" onPlaying={() => setLive(true)} />}
    </div>
  );
}
