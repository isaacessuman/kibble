/* The town's radio: a short playlist of original instrumentals (public/music), one after another from a random start.
   One audio element for the whole visit, because phones only let an element play after a tap, and that tap then counts
   for every later track. Quiet while the tab is hidden. A track that won't load is skipped, and if none will, it stops. */

export type Track = { title: string; src: string };

export const TRACKS: Track[] = [
  { title: "Harbour Sunshine", src: "/music/harbour-sunshine.mp3" },
  { title: "Golden Hour Pier", src: "/music/golden-hour-pier.mp3" },
  { title: "Parade on the Quay", src: "/music/parade-on-the-quay.mp3" },
];

const VOLUME = 0.42, FADE_MS = 600;

/** The track after `i`, going round. */
export const nextIndex = (i: number, count: number) => (i + 1) % count;

export function createMusic(onTrack: (t: Track | null) => void) {
  let el: HTMLAudioElement | null = null, index = Math.floor(Math.random() * TRACKS.length), on = false, blocked = false, failures = 0, fading: ReturnType<typeof setInterval> | null = null;

  const fadeTo = (target: number, then?: () => void) => {
    if (fading) clearInterval(fading);
    const a = el; if (!a) return;
    const step = (target - a.volume) / (FADE_MS / 40);
    if (Math.abs(step) < 0.0005) { a.volume = target; then?.(); return; }
    fading = setInterval(() => {
      const v = a.volume + step;
      if (step > 0 ? v >= target : v <= target) { a.volume = target; if (fading) clearInterval(fading); fading = null; then?.(); } else a.volume = v;
    }, 40);
  };
  const play = () => {
    const a = el; if (!a || !on) return;
    a.src = TRACKS[index].src; a.volume = 0;
    blocked = false;
    a.play().then(() => { failures = 0; onTrack(TRACKS[index]); fadeTo(VOLUME); }).catch((e: unknown) => { if ((e as { name?: string })?.name === "NotAllowedError") blocked = true; /* the browser wants a tap first: the next start() tries again; any other failure, the error event moves on */ });
  };
  const advance = () => { index = nextIndex(index, TRACKS.length); play(); };
  const ended = () => advance();
  const broken = () => { if (!on) return; if (++failures >= TRACKS.length) { on = false; onTrack(null); return; } advance(); };
  const visibility = () => {
    const a = el; if (!a || !on) return;
    if (document.hidden) a.pause(); else void a.play().catch(() => {});
  };

  return {
    start() {
      if (on && !blocked) return;
      if (on) { play(); return; } // blocked before: this call comes from a real tap, so try again
      on = true; failures = 0;
      if (!el) { el = new Audio(); el.preload = "auto"; el.addEventListener("ended", ended); el.addEventListener("error", broken); document.addEventListener("visibilitychange", visibility); }
      play();
    },
    stop() {
      if (!on) return;
      on = false; onTrack(null);
      fadeTo(0, () => { if (!on) el?.pause(); });
    },
    skip() {
      if (!on) return;
      fadeTo(0, advance);
    },
    /** The town is closing: silent now, and nothing left listening. */
    dispose() {
      on = false;
      if (fading) clearInterval(fading);
      document.removeEventListener("visibilitychange", visibility);
      if (el) { el.removeEventListener("ended", ended); el.removeEventListener("error", broken); el.pause(); el.removeAttribute("src"); el.load(); el = null; }
    },
  };
}
