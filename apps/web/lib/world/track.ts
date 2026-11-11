/* The race track on Kartwheel Cay: its shape, and where on it any spot in the world is. Plain numbers with nothing of
   three.js or the rest of the town in them, so the island can be laid out round the track (lib/world/layout.ts), the
   race can be run on it (lib/world/race.ts) and a test can prove the lap closes, never crosses itself and stays on
   dry land.
   The road is a closed curve through a ring of hand-placed points (a Catmull-Rom spline), cut into steps of about a
   metre. Every question the race asks ("how far round is this kart", "is it on the road", "which way does the road
   turn ahead") is answered from those steps. */

const hyp = (x: number, z: number) => Math.sqrt(x * x + z * z);

/** The island the track stands on: an ellipse like the others, flat, in the open water south of Orchard Downs. Its
    ferry pier is on the north-west shore, a short walk from the paddock beside the start line. */
export const CAY = { cx: 278, cz: 204, rx: 86, rz: 62 };
/** Half the road's width. Wide for the karts that use it: eight of them start side by side in pairs and pass each other in the bends. */
export const ROAD_HW = 6.5;
/** Past the road's edge there is this much packed sand before the grass. Sand slows a kart a little, grass a lot. */
export const VERGE = 4;
/** The island's ground reaches at least this far out from the road's centre line all the way round. */
export const APRON = ROAD_HW + 18;

// The ring of points the road runs through, east and south of the island's middle, in the order the race is run
// (clockwise as the map shows it: east along the north shore past the paddock, south down the east side, back west
// and up into the infield's hairpin, then round the west end and home).
const RING: Array<[number, number]> = [
  [6, -40], [36, -37], [58, -22], [65, 0], [56, 22], [36, 36], [15, 36],
  [4, 21], [3, 4], [-3, -9], [-14, -12], [-24, -5], [-27, 9], [-28, 21], [-34, 32], [-46, 36], [-58, 27], [-65, 8], [-61, -12], [-52, -29], [-40, -38], [-18, -40],
];

export type Step = { x: number; z: number; tx: number; tz: number; d: number; turn: number };
const build = () => {
  const P = RING.map(([u, v]) => ({ x: CAY.cx + u, z: CAY.cz + v })), n = P.length, raw: Array<{ x: number; z: number }> = [];
  // centripetal Catmull-Rom: no loops or cusps where the points stand close together
  const knot = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.sqrt(hyp(b.x - a.x, b.z - a.z));
  for (let i = 0; i < n; i++) {
    const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3), cuts = Math.max(8, Math.ceil(hyp(p2.x - p1.x, p2.z - p1.z) / 0.5));
    for (let c = 0; c < cuts; c++) {
      const t = t1 + ((t2 - t1) * c) / cuts, L = (a: { x: number; z: number }, b: { x: number; z: number }, ta: number, tb: number) => ({ x: (a.x * (tb - t) + b.x * (t - ta)) / (tb - ta), z: (a.z * (tb - t) + b.z * (t - ta)) / (tb - ta) });
      const a1 = L(p0, p1, t0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3), b1 = L(a1, a2, t0, t2), b2 = L(a2, a3, t1, t3);
      raw.push(L(b1, b2, t1, t2));
    }
  }
  // the same curve again in even steps of about a metre
  let total = 0; const acc = [0]; for (let i = 0; i < raw.length; i++) { const a = raw[i], b = raw[(i + 1) % raw.length]; total += hyp(b.x - a.x, b.z - a.z); acc.push(total); }
  const count = Math.round(total), gap = total / count, pts: Array<{ x: number; z: number }> = [];
  for (let k = 0, i = 0; k < count; k++) { const d = k * gap; while (acc[i + 1] < d) i++; const a = raw[i], b = raw[(i + 1) % raw.length], t = (d - acc[i]) / Math.max(1e-9, acc[i + 1] - acc[i]); pts.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }); }
  const steps: Step[] = pts.map((p, i) => {
    const a = pts[(i + count - 1) % count], b = pts[(i + 1) % count], l = hyp(b.x - a.x, b.z - a.z);
    return { x: p.x, z: p.z, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l, d: i * gap, turn: 0 };
  });
  // how sharply the road turns at each step (1 / radius; positive to the right as you drive), smoothed over a few metres
  const bend = steps.map((s, i) => { const a = steps[(i + count - 3) % count], b = steps[(i + 3) % count]; return Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz) / (6 * gap); });
  steps.forEach((s, i) => { let v = 0; for (let k = -2; k <= 2; k++) v += bend[(i + k + count) % count]; s.turn = v / 5; });
  return { steps, total, gap };
};
const T = build();
/** The road's centre line, a step about every metre, the first on the start line. */
export const TRACK: readonly Step[] = T.steps;
/** Once round, in metres. */
export const LAP = T.total;
const GAP = T.gap, N = TRACK.length;

// which steps are near each 12 m square of the island, so "where on the track is this" looks at a handful, not all
// (plain arrays and whole numbers: this is asked for every kart every frame, and for every spot of ground when the
// island is laid out, and must leave nothing behind for the browser to clear up)
const CELL = 12, GX0 = Math.floor((CAY.cx - CAY.rx - 30) / CELL), GZ0 = Math.floor((CAY.cz - CAY.rz - 30) / CELL), GW = Math.ceil((CAY.rx * 2 + 60) / CELL) + 1, GH = Math.ceil((CAY.rz * 2 + 60) / CELL) + 1;
const grid: number[][] = Array.from({ length: GW * GH }, () => []);
for (let i = 0; i < N; i++) { const s = TRACK[i], cx = Math.floor(s.x / CELL) - GX0, cz = Math.floor(s.z / CELL) - GZ0; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const gx = cx + a, gz = cz + b; if (gx >= 0 && gz >= 0 && gx < GW && gz < GH) grid[gx + gz * GW].push(i); } }
const cellAt = (x: number, z: number) => { const gx = Math.floor(x / CELL) - GX0, gz = Math.floor(z / CELL) - GZ0; return gx >= 0 && gz >= 0 && gx < GW && gz < GH ? grid[gx + gz * GW] : null; };

export type Place = { /** metres round from the start line */ d: number; /** metres off the centre line, to the right of the way the race runs */ off: number; /** the nearest step */ i: number };
/** Where on the track a spot is: the nearest point of the centre line. `near` (a step, usually where it was last
    frame) keeps a kart on its own stretch where two stretches run close; without it, the nearest of all. Null when
    the spot is nowhere near the track. */
export function placeOn(x: number, z: number, near = -1): Place | null {
  let best = -1, bd = Infinity;
  if (near >= 0) { for (let k = -14; k <= 14; k++) { const i = (near + k + N) % N, s = TRACK[i], q = (s.x - x) ** 2 + (s.z - z) ** 2; if (q < bd) { bd = q; best = i; } } if (bd > 30 * 30) best = -1; }
  if (best < 0) { const cell = cellAt(x, z); if (!cell) return null; bd = Infinity; for (let k = 0; k < cell.length; k++) { const i = cell[k], s = TRACK[i], q = (s.x - x) ** 2 + (s.z - z) ** 2; if (q < bd) { bd = q; best = i; } } }
  if (best < 0) return null;
  const s = TRACK[best], dx = x - s.x, dz = z - s.z, on = dx * s.tx + dz * s.tz;
  return { d: (((s.d + on) % LAP) + LAP) % LAP, off: dx * -s.tz + dz * s.tx, i: best };
}
/** How far a spot is from the road's centre line (a big number when nowhere near: more than about 36 m). */
export function trackDist(x: number, z: number) {
  const cell = cellAt(x, z); if (!cell) return 1e9;
  let bd = 1e18; for (let k = 0; k < cell.length; k++) { const s = TRACK[cell[k]], q = (s.x - x) ** 2 + (s.z - z) ** 2; if (q < bd) bd = q; }
  return bd > 1e17 ? 1e9 : Math.sqrt(bd);
}
/** The centre line `d` metres round from the start, which way it runs there and how sharply it turns. */
export function trackAt(d: number): Step {
  const u = (((d % LAP) + LAP) % LAP) / GAP, i = Math.floor(u) % N, t = u - Math.floor(u), a = TRACK[i], b = TRACK[(i + 1) % N];
  const tx = a.tx + (b.tx - a.tx) * t, tz = a.tz + (b.tz - a.tz) * t, l = hyp(tx, tz) || 1;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: tx / l, tz: tz / l, d: u * GAP, turn: a.turn + (b.turn - a.turn) * t };
}
/** A spot beside the centre line: `off` metres to the right of the way the race runs. */
export const besideTrack = (d: number, off: number) => { const s = trackAt(d); return { x: s.x - s.tz * off, z: s.z + s.tx * off, h: Math.atan2(s.tx, s.tz) }; };
/** The paddock: open ground inside the circuit, behind the grandstand on the run down to the first bend, where a
    race is called. (The strip between the straight and the north shore is too narrow for it, and widening the island
    there would close the channel the ferries use.) */
export const PADDOCK = { x: CAY.cx + 30, z: CAY.cz - 3 };
/** The grandstand: the middle of its front row, and how long it is. It faces north, across the road to the sea. */
export const STAND = { x: CAY.cx + 28, z: CAY.cz - 21.5, len: 18 };
