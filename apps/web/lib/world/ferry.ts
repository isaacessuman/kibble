import { BRIDGES, FERRY_PIERS, PIERS, WORLD_BOUNDS as B, islandName, landSd, type Span } from "./layout";

/* The ferry (11 Nov): a boat waits at the end of a pier on every island, and a pet who steps aboard is sailed to any
   other pier it can reach by water, round the coasts and never under a bridge. No three.js here, so a test can prove
   every route stays at sea. */

export type Dock = {
  id: string; name: string;
  /** where a pet stands on the pier to board, and where it steps off on arrival */
  stand: { x: number; z: number };
  /** where the boat waits, just off the pier's tip, and which way it lies */
  berth: { x: number; z: number; ry: number };
  /** out at sea in front of the pier: every route starts and ends here */
  out: { x: number; z: number };
  pier: Span;
};

const CELL = 3, X0 = B.x0 + 6, Z0 = B.z0 + 6, NX = Math.floor((B.x1 - 6 - X0) / CELL), NZ = Math.floor((B.z1 - 6 - Z0) / CELL);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const spanDist = (s: Span, x: number, z: number) => {
  const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, t = clamp01(((x - s.a.x) * dx + (z - s.a.z) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - (s.a.x + dx * t), z - (s.a.z + dz * t));
};

// the harbour's north pier stays for the moored boats: the bay it faces is closed off by bridges
const allPiers: Span[] = [...PIERS.slice(1), ...FERRY_PIERS];
const dockOf = (p: Span, i: number): Dock => {
  const dx = p.b.x - p.a.x, dz = p.b.z - p.a.z, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
  const name = islandName(p.a.x, p.a.z);
  return {
    id: `dock-${i}`, name, pier: p,
    stand: { x: p.b.x - ux * 1.6, z: p.b.z - uz * 1.6 },
    berth: { x: p.b.x + ux * 3.4, z: p.b.z + uz * 3.4, ry: Math.atan2(ux, uz) + Math.PI / 2 },
    out: { x: p.b.x + ux * 13, z: p.b.z + uz * 13 },
  };
};
export const DOCKS: Dock[] = allPiers.map(dockOf);

/** Open water a boat can sail through: well off every coast and clear of every bridge and pier. */
export function sailable(x: number, z: number) {
  if (x < X0 || z < Z0 || x > X0 + NX * CELL || z > Z0 + NZ * CELL) return false;
  if (landSd(x, z) < 6) return false;
  for (const s of BRIDGES) if (spanDist(s, x, z) < s.hw + 5) return false;
  return true;
}

let grid: Uint8Array | null = null, comp: Int32Array | null = null;
const cellOf = (x: number, z: number) => { const i = Math.round((x - X0) / CELL), j = Math.round((z - Z0) / CELL); return i < 0 || j < 0 || i > NX || j > NZ ? -1 : i + j * (NX + 1); };
const ctr = (c: number) => { const i = c % (NX + 1), j = (c - i) / (NX + 1); return { x: X0 + i * CELL, z: Z0 + j * CELL }; };
function build() {
  if (grid) return;
  const n = (NX + 1) * (NZ + 1); grid = new Uint8Array(n); comp = new Int32Array(n).fill(-1);
  for (let c = 0; c < n; c++) { const p = ctr(c); grid[c] = sailable(p.x, p.z) ? 1 : 0; }
  let id = 0;
  for (let c = 0; c < n; c++) {
    if (!grid[c] || comp[c] >= 0) continue;
    const q = [c]; comp[c] = id;
    for (let h = 0; h < q.length; h++) for (const nb of around(q[h])) if (grid[nb] && comp[nb] < 0) { comp[nb] = id; q.push(nb); }
    id++;
  }
}
function around(c: number) {
  const i = c % (NX + 1), j = (c - i) / (NX + 1), out: number[] = [];
  for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a <= NX && b <= NZ) out.push(a + b * (NX + 1)); }
  return out;
}
/** The open-water cell nearest a point, for a dock whose `out` sits just short of a grid cell. */
function nearestOpen(x: number, z: number) {
  build();
  let best = -1, bd = Infinity;
  for (let r = 0; r <= 4 && best < 0; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    const c = cellOf(x + di * CELL, z + dj * CELL); if (c < 0 || !grid![c]) continue;
    const p = ctr(c), d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = c; }
  }
  return best;
}

/** The docks a boat leaving this one can reach. */
export function destinations(from: Dock) {
  build();
  const c = nearestOpen(from.out.x, from.out.z); if (c < 0) return [];
  return DOCKS.filter((d) => d.id !== from.id && (() => { const e = nearestOpen(d.out.x, d.out.z); return e >= 0 && comp![e] === comp![c]; })());
}

/** A straight line a boat can follow without touching land or a bridge. */
function clearLine(a: { x: number; z: number }, b: { x: number; z: number }) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.5);
  for (let k = 1; k < n; k++) { const t = k / n; if (!sailable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false; }
  return true;
}

/** The way from one dock to another: berth, out to sea, round the coasts (A* on a 3-unit grid, then pulled tight), in to the berth. */
export function route(from: Dock, to: Dock): Array<{ x: number; z: number }> | null {
  build();
  const s = nearestOpen(from.out.x, from.out.z), e = nearestOpen(to.out.x, to.out.z);
  if (s < 0 || e < 0 || comp![s] !== comp![e]) return null;
  const g = new Float64Array(grid!.length).fill(Infinity), prev = new Int32Array(grid!.length).fill(-1), done = new Uint8Array(grid!.length);
  const goal = ctr(e), hcost = (c: number) => { const p = ctr(c); return Math.hypot(p.x - goal.x, p.z - goal.z); };
  // a small binary heap keyed on g + h
  const heap: Array<[number, number]> = [];
  const push = (f: number, c: number) => { heap.push([f, c]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  g[s] = 0; push(hcost(s), s);
  while (heap.length) {
    const [, c] = pop(); if (done[c]) continue; done[c] = 1; if (c === e) break;
    const pc = ctr(c);
    for (const nb of around(c)) {
      if (!grid![nb] || done[nb]) continue;
      const pn = ctr(nb), coast = landSd(pn.x, pn.z), step = Math.hypot(pn.x - pc.x, pn.z - pc.z) * (coast < 12 ? 1.25 : 1); // keep a little off the coast
      if (g[c] + step < g[nb]) { g[nb] = g[c] + step; prev[nb] = c; push(g[nb] + hcost(nb), nb); }
    }
  }
  if (!done[e]) return null;
  const cells: Array<{ x: number; z: number }> = [];
  for (let c = e; c >= 0; c = prev[c]) cells.push(ctr(c));
  cells.reverse();
  // pulled tight: from each point, jump to the furthest one still in a clear line
  const tight = [cells[0]];
  for (let i = 0; i < cells.length - 1;) { let j = cells.length - 1; while (j > i + 1 && !clearLine(cells[i], cells[j])) j--; tight.push(cells[j]); i = j; }
  return [{ x: from.berth.x, z: from.berth.z }, from.out, ...tight, to.out, { x: to.berth.x, z: to.berth.z }];
}

/** A route as a smooth path: points every `step` units, each with the heading a boat would have there. */
export function smooth(pts: Array<{ x: number; z: number }>, step = 1, ok: (x: number, z: number) => boolean = sailable) {
  // corners rounded with a quadratic through each turn's midpoints
  const mid = (a: { x: number; z: number }, b: { x: number; z: number }) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  const out: Array<{ x: number; z: number }> = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = i === 1 ? pts[0] : mid(pts[i - 1], pts[i]), b = pts[i], c = i === pts.length - 2 ? pts[i + 1] : mid(pts[i], pts[i + 1]);
    const n = Math.max(2, Math.ceil((Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z)) / step)), curve: Array<{ x: number; z: number }> = [];
    for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; curve.push({ x: u * u * a.x + 2 * u * t * b.x + t * t * c.x, z: u * u * a.z + 2 * u * t * b.z + t * t * c.z }); }
    // a corner that would clip a coast or a pier when rounded is taken sharp; the ends of the route stay as given
    const inner = i > 1 && i < pts.length - 2;
    if (inner && curve.some((q) => !ok(q.x, q.z))) out.push(b, c); else out.push(...curve);
  }
  if (pts.length === 2) out.push(pts[1]);
  const len: number[] = [0];
  for (let i = 1; i < out.length; i++) len.push(len[i - 1] + Math.hypot(out[i].x - out[i - 1].x, out[i].z - out[i - 1].z));
  return { pts: out, len, total: len[len.length - 1] };
}

/** Where along a smoothed route a boat is after `d` units, and which way it faces. */
export function along(r: ReturnType<typeof smooth>, d: number) {
  const { pts, len } = r; d = Math.max(0, Math.min(r.total, d));
  let lo = 0, hi = len.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (len[m] <= d) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], t = len[hi] > len[lo] ? (d - len[lo]) / (len[hi] - len[lo]) : 0;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, ry: Math.atan2(b.x - a.x, b.z - a.z) };
}
