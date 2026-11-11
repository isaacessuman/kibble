import { PATHS, SPAWN, hyp, pushOut, walkable } from "./layout";

/* The way from where a pet stands to where it is going, along the town's own paths and bridges. A straight line to a
   landmark on another island points across the water; this follows the road round to the bridge, so a trail drawn
   from it can be walked (or driven) without thinking.
   The paths are a list of straight pieces. They are cut into steps of a few metres, steps that land close together
   are taken to be the same spot (which is what joins a street to the street it crosses), and the result is a web of
   about a thousand spots. For one destination the distance from every spot is worked out once (`routeTo`); after
   that the way from anywhere is a matter of walking downhill (`routeFrom`). */

const STEP = 4, JOIN = 3;
const xs: number[] = [], zs: number[] = [], links: number[][] = [], costs: number[][] = [];
let built = false;
/** Built the first time a way is asked for, not when the page loads. */
function web() {
  if (built) return; built = true;
  const cells = new Map<string, number[]>();
  const spot = (x: number, z: number) => {
    const cx = Math.floor(x / JOIN), cz = Math.floor(z / JOIN);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of cells.get(`${cx + i},${cz + j}`) ?? []) if (hyp(xs[n] - x, zs[n] - z) < JOIN) return n;
    const n = xs.length; xs.push(x); zs.push(z); links.push([]); costs.push([]);
    const k = `${cx},${cz}`; (cells.get(k) ?? cells.set(k, []).get(k)!).push(n);
    return n;
  };
  const link = (a: number, b: number) => { if (a === b || links[a].includes(b)) return; const d = hyp(xs[a] - xs[b], zs[a] - zs[b]); links[a].push(b); costs[a].push(d); links[b].push(a); costs[b].push(d); };
  // A path can run under something solid (the lawn's paths meet at the fountain): a step that lands inside a wall, a
  // tree or the fountain is moved out to its edge, with room for a kart, so the way goes round it as a pet has to.
  for (const p of PATHS) {
    const len = hyp(p.b.x - p.a.x, p.b.z - p.a.z), n = Math.max(1, Math.ceil(len / STEP)); let prev = -1;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = p.a.x + (p.b.x - p.a.x) * t, z = p.a.z + (p.b.z - p.a.z) * t, q = pushOut(x, z, 1.3), id = walkable(q.x, q.z) ? spot(q.x, q.z) : spot(x, z);
      if (prev >= 0) link(prev, id); prev = id;
    }
  }
  // A pier, or a trail's far end, can stand a short walk over open ground from the nearest path. Each such loose piece
  // is tied to the rest by the shortest walk between them that stays on dry land.
  const group = new Int32Array(xs.length).fill(-1);
  const flood = (from: number, g: number) => { const q = [from]; group[from] = g; while (q.length) { const u = q.pop()!; for (const v of links[u]) if (group[v] < 0) { group[v] = g; q.push(v); } } };
  let groups = 0; flood(nearest(SPAWN.x, SPAWN.z), groups++); for (let i = 0; i < xs.length; i++) if (group[i] < 0) flood(i, groups++);
  const dry = (a: number, b: number) => { const d = hyp(xs[a] - xs[b], zs[a] - zs[b]), n = Math.ceil(d / 1.5); for (let k = 1; k < n; k++) { const t = k / n; if (!walkable(xs[a] + (xs[b] - xs[a]) * t, zs[a] + (zs[b] - zs[a]) * t)) return false; } return true; };
  for (let again = true; again;) {
    again = false;
    for (let g = 1; g < groups; g++) {
      const pairs: Array<[number, number, number]> = [];
      for (let i = 0; i < xs.length; i++) if (group[i] === g) for (let j = 0; j < xs.length; j++) if (group[j] === 0) { const d = hyp(xs[i] - xs[j], zs[i] - zs[j]); if (d < 120) pairs.push([d, i, j]); }
      pairs.sort((a, b) => a[0] - b[0]);
      const hit = pairs.slice(0, 60).find(([, i, j]) => dry(i, j));
      if (hit) { link(hit[1], hit[2]); for (let i = 0; i < xs.length; i++) if (group[i] === g) group[i] = 0; again = true; }
    }
  }
}
/** How many spots the web has (for the tests). */
export const routeSpots = () => { web(); return xs.length; };

const nearest = (x: number, z: number) => { let best = 0, d = Infinity; for (let i = 0; i < xs.length; i++) { const q = (xs[i] - x) ** 2 + (zs[i] - z) ** 2; if (q < d) { d = q; best = i; } } return best; };

export type Route = { x: number; z: number; from: Float32Array; next: Int32Array; end: number };
/** Everything needed to find the way to (x, z) from anywhere: worked out once per destination. */
export function routeTo(x: number, z: number): Route {
  web();
  const n = xs.length, from = new Float32Array(n).fill(Infinity), next = new Int32Array(n).fill(-1), done = new Uint8Array(n), end = nearest(x, z);
  from[end] = hyp(xs[end] - x, zs[end] - z);
  for (;;) {
    let u = -1, best = Infinity; for (let i = 0; i < n; i++) if (!done[i] && from[i] < best) { best = from[i]; u = i; }
    if (u < 0) break; done[u] = 1;
    const l = links[u], c = costs[u]; for (let k = 0; k < l.length; k++) { const v = l[k], d = best + c[k]; if (d < from[v]) { from[v] = d; next[v] = u; } }
  }
  return { x, z, from, next, end };
}
/** The way from (x, z): the points to pass through, how far it is in all, and whether the paths really join up (if
    they don't, a straight line, and `joined` is false: an island reached only by boat or plane). */
export function routeFrom(r: Route, x: number, z: number): { pts: Array<{ x: number; z: number }>; total: number; joined: boolean } {
  const direct = hyp(r.x - x, r.z - z);
  // already closer than any path would bring it: straight there
  let start = -1, best = Infinity;
  for (let i = 0; i < xs.length; i++) { const d = hyp(xs[i] - x, zs[i] - z); if (d < 9 && d + r.from[i] < best) { best = d + r.from[i]; start = i; } }
  if (start < 0) { start = nearest(x, z); best = hyp(xs[start] - x, zs[start] - z) + r.from[start]; }
  if (!Number.isFinite(best)) return { pts: [{ x, z }, { x: r.x, z: r.z }], total: direct, joined: false };
  if (direct < 14 || direct <= hyp(xs[start] - x, zs[start] - z)) return { pts: [{ x, z }, { x: r.x, z: r.z }], total: direct, joined: true };
  const pts = [{ x, z }];
  for (let i = start, guard = 0; i >= 0 && guard < 4000; i = r.next[i], guard++) pts.push({ x: xs[i], z: zs[i] });
  pts.push({ x: r.x, z: r.z });
  return { pts, total: best, joined: true };
}
/** The point `d` metres along a line of points, and which way the line runs there. */
export function alongRoute(pts: Array<{ x: number; z: number }>, d: number): { x: number; z: number; h: number; end: boolean } {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = hyp(b.x - a.x, b.z - a.z);
    if (d <= l || i === pts.length - 1) { const t = l > 1e-6 ? Math.min(1, d / l) : 1; return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, h: Math.atan2(b.x - a.x, b.z - a.z), end: d > l }; }
    d -= l;
  }
  const p = pts[pts.length - 1] ?? { x: 0, z: 0 }; return { x: p.x, z: p.z, h: 0, end: true };
}
