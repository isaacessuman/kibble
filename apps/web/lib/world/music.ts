/* The world's music, made as it plays: soft chords and a few plucked notes on a pentatonic scale, in WebAudio, so there are
   no audio files and it never loops the same way twice. Evening slows it down and drops it to the relative minor. */

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const DAY = [[60, 64, 67], [57, 60, 64], [65, 69, 72], [55, 59, 62]], DUSK = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [52, 55, 59]];
const SCALE = [72, 74, 76, 79, 81, 84];

export function createMusic(ctx: () => AudioContext) {
  let master: GainNode | null = null, filter: BiquadFilterNode | null = null, timer: ReturnType<typeof setTimeout> | null = null, at = 0, bar = 0, evening = false;
  const voice = (ac: AudioContext, f: number, t: number, len: number, vol: number, type: OscillatorType) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.5, len * 0.25)); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(filter!); o.start(t); o.stop(t + len + 0.05);
  };
  const schedule = () => {
    const ac = ctx();
    while (at < ac.currentTime + 0.6) {
      const beat = evening ? 0.86 : 0.68, chords = evening ? DUSK : DAY, c = chords[bar % 4], len = beat * 4;
      for (const n of c) voice(ac, midi(n), at, len * 1.05, 0.05, "triangle");
      voice(ac, midi(c[0] - 12), at, len, 0.06, "sine");
      for (let b = 0; b < 8; b++) if (Math.random() < (evening ? 0.22 : 0.34)) voice(ac, midi(SCALE[Math.floor(Math.random() * SCALE.length)] - (evening ? 12 : 0)), at + (b * beat) / 2, beat * 1.6, 0.05, "sine");
      at += len; bar++;
    }
    timer = setTimeout(schedule, 220);
  };
  return {
    start() {
      if (master) return;
      const ac = ctx(); void ac.resume();
      master = ac.createGain(); master.gain.value = 0.0001; master.gain.exponentialRampToValueAtTime(0.75, ac.currentTime + 2.4);
      filter = ac.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 1700;
      filter.connect(master).connect(ac.destination);
      at = ac.currentTime + 0.1; schedule();
    },
    stop() {
      if (!master) return;
      if (timer) clearTimeout(timer);
      timer = null;
      const ac = ctx(), m = master; m.gain.cancelScheduledValues(ac.currentTime); m.gain.setTargetAtTime(0.0001, ac.currentTime, 0.2);
      setTimeout(() => m.disconnect(), 1200);
      master = null; filter = null;
    },
    setEvening(on: boolean) { evening = on; },
  };
}
