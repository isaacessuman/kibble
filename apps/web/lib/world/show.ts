import * as THREE from "three";

/* The town's show for what happens on chain: fireworks over a place, and the arena's scoreboard, a big
   board above the colosseum that plays the duel on now (or the last one) from the duel's own live feed
   (/api/duel/ID/live). Everything here is drawn from real duels and real pets; the page decides what to show. */

export type ArenaShow = {
  id: number;
  /** on now; otherwise the board says it is the last duel, already settled */
  live: boolean;
  /** what the board's corner says instead of LIVE or LAST DUEL (a replay in the arena) */
  tag?: string;
  a: string; b: string;
  step: string; round: number;
  riddle: string | null;
  answers: { a: string | null; b: string | null };
  correct: { a: boolean; b: boolean } | null;
  verdict: { winner: "a" | "b" | "draw"; reason: string } | null;
};

export const PALETTES = {
  gold: [0xffc94a, 0xff8a1f, 0xfff4b8],
  pink: [0xff8fc8, 0xffc2e2, 0xb48cff],
  blue: [0x8fd6ff, 0x7cffb0, 0xffffff],
  mixed: [0xff7a5a, 0xffd27a, 0x7cffb0, 0x8fd6ff, 0xff8fc8],
} as const;
export type Palette = keyof typeof PALETTES;

type Burst = { pts: THREE.Points; vel: Float32Array; age: number; life: number; rise: number; from: THREE.Vector3; to: THREE.Vector3; popped: boolean; colors: number[] };
const N = 130, GRAVITY = 7, POOL = 8;

/** Fireworks: a rocket climbs, then bursts into sparks that fall and fade. `glow` is a soft round sprite. */
export function makeFireworks(scene: THREE.Scene, glow: THREE.Texture, phone: boolean) {
  const n = phone ? 70 : N, pool: Burst[] = [], queue: Array<{ x: number; y: number; z: number; colors: number[]; at: number }> = [];
  let clock = 0;
  const make = (): Burst => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const m = new THREE.PointsMaterial({ size: 1.1, map: glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.NormalBlending, fog: false, toneMapped: false });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.visible = false; scene.add(pts);
    return { pts, vel: new Float32Array(n * 3), age: 0, life: 0, rise: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), popped: false, colors: [] };
  };
  const c = new THREE.Color();
  const launch = (x: number, y: number, z: number, colors: number[]) => {
    const b = pool.find((p) => !p.pts.visible) ?? (pool.length < POOL ? (pool.push(make()), pool[pool.length - 1]) : null);
    if (!b) return;
    b.age = 0; b.rise = 0.9 + Math.random() * 0.4; b.life = b.rise + 2.4; b.popped = false; b.colors = colors;
    // round the place rather than over its middle, where a board or a roof would hide them
    const a = Math.random() * Math.PI * 2, r = 11 + Math.random() * 8;
    b.from.set(x + Math.cos(a) * r, y, z + Math.sin(a) * r); b.to.set(b.from.x + (Math.random() - 0.5) * 4, y + 12 + Math.random() * 9, b.from.z + (Math.random() - 0.5) * 4);
    const pos = b.pts.geometry.getAttribute("position") as THREE.BufferAttribute, col = b.pts.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) { pos.setXYZ(i, b.from.x, b.from.y, b.from.z); c.setHex(colors[0]).multiplyScalar(1.3); col.setXYZ(i, c.r, c.g, c.b); }
    pos.needsUpdate = col.needsUpdate = true;
    (b.pts.material as THREE.PointsMaterial).opacity = 1; (b.pts.material as THREE.PointsMaterial).size = 2.2; b.pts.visible = true;
  };
  return {
    /** `count` rockets over (x, z), from height y, a beat apart. */
    burst(x: number, y: number, z: number, palette: Palette, count = 4) {
      const colors = [...PALETTES[palette]];
      for (let i = 0; i < count; i++) queue.push({ x, y, z, colors: [colors[i % colors.length], ...colors], at: clock + i * 0.55 });
    },
    tick(dt: number) {
      clock += dt;
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].at <= clock) { const q = queue.splice(i, 1)[0]; launch(q.x, q.y, q.z, q.colors); }
      for (const b of pool) {
        if (!b.pts.visible) continue;
        b.age += dt;
        const pos = b.pts.geometry.getAttribute("position") as THREE.BufferAttribute, col = b.pts.geometry.getAttribute("color") as THREE.BufferAttribute, m = b.pts.material as THREE.PointsMaterial;
        if (!b.popped) {
          // the rocket: one bright spark climbing, easing off at the top
          const k = Math.min(1, b.age / b.rise), e = 1 - (1 - k) * (1 - k);
          // every spark rides in the rocket until it bursts, so none waits on the ground
          const rx = b.from.x + (b.to.x - b.from.x) * e, ry = b.from.y + (b.to.y - b.from.y) * e, rz = b.from.z + (b.to.z - b.from.z) * e;
          for (let i = 0; i < n; i++) pos.setXYZ(i, rx, ry, rz);
          pos.needsUpdate = true;
          if (k >= 1) {
            b.popped = true;
            for (let i = 0; i < n; i++) {
              // a shell: points on a sphere, a little uneven, two colours
              const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u), s = 7 + Math.random() * 2.5;
              b.vel[i * 3] = r * Math.cos(t) * s; b.vel[i * 3 + 1] = u * s + 2; b.vel[i * 3 + 2] = r * Math.sin(t) * s;
              pos.setXYZ(i, b.to.x, b.to.y, b.to.z); c.setHex(b.colors[1 + (i % (b.colors.length - 1))]).multiplyScalar(1); col.setXYZ(i, c.r, c.g, c.b);
            }
            pos.needsUpdate = col.needsUpdate = true; m.size = 2.1;
          }
          continue;
        }
        const t = b.age - b.rise, drag = Math.exp(-1.6 * dt);
        for (let i = 0; i < n; i++) {
          b.vel[i * 3] *= drag; b.vel[i * 3 + 2] *= drag; b.vel[i * 3 + 1] = b.vel[i * 3 + 1] * drag - GRAVITY * dt;
          pos.setXYZ(i, pos.getX(i) + b.vel[i * 3] * dt, pos.getY(i) + b.vel[i * 3 + 1] * dt, pos.getZ(i) + b.vel[i * 3 + 2] * dt);
        }
        pos.needsUpdate = true;
        // a twinkle at the end, then gone
        m.opacity = Math.max(0, 1 - t / (b.life - b.rise)) * (t > 1.4 ? 0.7 + 0.3 * Math.sin(b.age * 40) : 1);
        if (b.age >= b.life) b.pts.visible = false;
      }
    },
    dispose() { for (const b of pool) { scene.remove(b.pts); b.pts.geometry.dispose(); (b.pts.material as THREE.Material).dispose(); } pool.length = 0; },
  };
}

const wrap = (g: CanvasRenderingContext2D, text: string, width: number, max: number) => {
  const words = text.split(/\s+/), lines: string[] = []; let line = "";
  for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > width && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  if (lines.length > max) { lines.length = max; lines[max - 1] = `${lines[max - 1].replace(/\s+\S*$/, "")}…`; }
  return lines;
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const STEP: Record<string, string> = {
  waiting: "Waiting for the bell", locking: "Locking the stakes on NEAR", drawing: "Drawing the riddle on NEAR", answering: "The pets are thinking",
  judging: "The judges are ruling", settling: "Settling on NEAR", settled: "Settled on NEAR", over: "Settled on NEAR",
};

/** The scoreboard over the arena: a board on a mast, always turned to the camera, drawn on a canvas. */
export function makeBoard() {
  const W = 1024, H = 640, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!, tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, color: 0xd8d8d8 }));
  sprite.scale.set(19, 19 * (H / W), 1); sprite.visible = false; sprite.renderOrder = 5;
  let key = "";
  const draw = (s: ArenaShow) => {
    const k = JSON.stringify(s); if (k === key) return; key = k;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "rgba(20,24,44,.9)"; g.beginPath(); g.roundRect(8, 8, W - 16, H - 16, 44); g.fill();
    g.strokeStyle = "rgba(255,210,122,.9)"; g.lineWidth = 6; g.stroke();
    g.textBaseline = "middle";
    // the tag: live or the last one
    g.font = "800 34px 'Baloo 2', system-ui, sans-serif";
    const tag = s.tag ?? (s.live ? "● LIVE" : "LAST DUEL"), tw = g.measureText(tag).width + 40;
    g.fillStyle = s.live ? "#ff5a5a" : "rgba(255,255,255,.18)"; g.beginPath(); g.roundRect(48, 40, tw, 56, 28); g.fill();
    g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(tag, 68, 69);
    g.fillStyle = "rgba(255,255,255,.7)"; g.textAlign = "right"; g.fillText(`Duel #${s.id}${s.round > 1 ? ` · round ${s.round}` : ""}`, W - 48, 69);
    // who
    g.font = "800 64px 'Baloo 2', system-ui, sans-serif"; g.textAlign = "center"; g.fillStyle = "#fff";
    g.fillText(`${clip(s.a, 14)}  vs  ${clip(s.b, 14)}`, W / 2, 152, W - 96);
    // the riddle
    g.font = "600 36px 'Baloo 2', system-ui, sans-serif"; g.fillStyle = "#ffe7b0";
    const lines = s.riddle ? wrap(g, `“${s.riddle}”`, W - 120, 3) : [STEP[s.step] ?? "Waiting for the bell"];
    lines.forEach((l, i) => g.fillText(l, W / 2, 232 + i * 44, W - 96));
    // the answers, each with the judges' ruling once it's in
    const y0 = 232 + lines.length * 44 + 26;
    g.font = "700 32px 'Baloo 2', system-ui, sans-serif";
    (["a", "b"] as const).forEach((side, i) => {
      const y = y0 + i * 58, name = side === "a" ? s.a : s.b, ans = s.answers[side], ok = s.correct?.[side];
      g.fillStyle = "rgba(255,255,255,.08)"; g.beginPath(); g.roundRect(56, y - 25, W - 112, 50, 18); g.fill();
      g.textAlign = "left"; g.fillStyle = "#9fb2ff"; g.fillText(clip(name, 12), 76, y);
      g.fillStyle = "#fff"; g.fillText(ans ? clip(ans, 34) : s.step === "answering" ? "thinking…" : "—", 300, y, W - 420);
      if (ok !== undefined) { g.textAlign = "right"; g.fillStyle = ok ? "#7cffb0" : "#ff8f8f"; g.fillText(ok ? "✓ right" : "✗ wrong", W - 76, y); }
    });
    // the verdict, or where the duel is
    g.textAlign = "center"; g.font = "800 44px 'Baloo 2', system-ui, sans-serif";
    const vy = Math.min(H - 52, y0 + 2 * 58 + 34);
    if (s.verdict) { g.fillStyle = "#ffd27a"; g.fillText(s.verdict.winner === "draw" ? "A draw: both stakes go home" : `${clip(s.verdict.winner === "a" ? s.a : s.b, 16)} wins!`, W / 2, vy, W - 96); }
    else { g.fillStyle = "rgba(255,255,255,.75)"; g.font = "600 32px 'Baloo 2', system-ui, sans-serif"; g.fillText(STEP[s.step] ?? "", W / 2, vy, W - 96); }
    tex.needsUpdate = true;
  };
  return {
    sprite,
    set(s: ArenaShow | null) { sprite.visible = !!s; if (s) draw(s); },
    dispose() { tex.dispose(); sprite.material.dispose(); },
  };
}
