import { sha256 } from "viem";

/* Upgrade 14 in the browser (the verify card): the same tree and draw as lib/riddle-pool-math.ts and
   contracts/odds/src/draw.rs, with no Node APIs. */
export type PoolRiddle = { id: string; text: string; answer: string; accepted: string[]; salt: string };
const enc = new TextEncoder();
const sha = async (b: Uint8Array) => sha256(b, "bytes");
const cat = (...xs: Uint8Array[]) => { const o = new Uint8Array(xs.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of xs) { o.set(x, k); k += x.length; } return o; };
const lp = (x: string) => `${enc.encode(x).length}:${x}`;
const pre3 = (r: PoolRiddle) => `riddle3:${lp(r.id)}${lp(r.text)}${lp(r.answer)}${r.accepted.length}:${r.accepted.map(lp).join("")}${lp(r.salt)}`;
const toHex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
export async function poolRoot(list: PoolRiddle[]): Promise<string> {
  let level = await Promise.all(list.map((r) => sha(cat(new Uint8Array([0]), enc.encode(pre3(r))))));
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? await sha(cat(new Uint8Array([1]), level[i], level[i + 1])) : level[i]);
    level = next;
  }
  return level[0] ? toHex(level[0]) : "";
}
export async function drawPicks(seedHex: string, sizes: number[], plan: number[]): Promise<number[]> {
  const seed = new Uint8Array(seedHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const out: number[] = [];
  for (let k = 0; k < plan.length; k++) {
    const size = sizes[plan[k]];
    const used = plan.slice(0, k).map((q, j) => (q === plan[k] ? out[j] : -1)).filter((x) => x >= 0);
    for (let j = 0; ; j++) {
      const b = new Uint8Array(seed.length + 8);
      b.set(seed);
      const dv = new DataView(b.buffer);
      dv.setUint32(seed.length, k);
      dv.setUint32(seed.length + 4, j);
      const h = await sha(b);
      const cand = Number(new DataView(h.buffer).getBigUint64(0) % BigInt(size));
      if (!used.includes(cand) || used.length >= size) { out.push(cand); break; }
    }
  }
  return out;
}

