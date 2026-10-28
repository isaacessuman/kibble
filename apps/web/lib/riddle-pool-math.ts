import { createHash } from "node:crypto";

export type RiddleReveal = { id: string; text: string; answer: string; accepted: string[]; salt: string };
/** The riddle3 preimage (`preimage_v3` in contracts/odds/src/referee.rs; also riddlePreimage3 in lib/odds.ts). */
const lp = (x: string) => `${Buffer.byteLength(x, "utf8")}:${x}`;
const preimage3 = (r: RiddleReveal) => `riddle3:${lp(r.id)}${lp(r.text)}${lp(r.answer)}${r.accepted.length}:${r.accepted.map(lp).join("")}${lp(r.salt)}`;

/* Upgrade 14's riddle pools, the app's half of contracts/odds/src/draw.rs: leaves are
   sha256(0x00 ‖ riddle3 preimage) and nodes sha256(0x01 ‖ left ‖ right); a level with an odd count
   carries its last node up unpaired. A proof lists the siblings bottom-up, skipping a level where the
   node stands alone. */

const sha = (b: Buffer) => createHash("sha256").update(b).digest();
export const leaf = (r: RiddleReveal) => sha(Buffer.concat([Buffer.from([0]), Buffer.from(preimage3(r), "utf8")]));
const node = (l: Buffer, r: Buffer) => sha(Buffer.concat([Buffer.from([1]), l, r]));

export function merkleRoot(leaves: Buffer[]): string {
  let level = leaves;
  while (level.length > 1) {
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? node(level[i], level[i + 1]) : level[i]);
    level = next;
  }
  return (level[0] ?? Buffer.alloc(32)).toString("hex");
}

export function merkleProof(leaves: Buffer[], index: number): string[] {
  const out: string[] = [];
  let level = leaves, i = index;
  while (level.length > 1) {
    if (!(i === level.length - 1 && level.length % 2 === 1)) out.push(level[i ^ 1].toString("hex"));
    const next: Buffer[] = [];
    for (let k = 0; k < level.length; k += 2) next.push(k + 1 < level.length ? node(level[k], level[k + 1]) : level[k]);
    level = next;
    i = Math.floor(i / 2);
  }
  return out;
}

export function merkleVerify(r: RiddleReveal, index: number, size: number, proof: string[], root: string): boolean {
  if (index >= size) return false;
  let h = leaf(r), i = index, n = size, k = 0;
  while (n > 1) {
    if (!(i === n - 1 && n % 2 === 1)) {
      const s = proof[k++];
      if (!s || !/^[0-9a-f]{64}$/.test(s)) return false;
      h = i % 2 === 0 ? node(h, Buffer.from(s, "hex")) : node(Buffer.from(s, "hex"), h);
    }
    i = Math.floor(i / 2);
    n = Math.ceil(n / 2);
  }
  return k === proof.length && h.toString("hex") === root;
}

export type PoolCommit = { roots: string[]; sizes: number[]; plan: number[] };

/** Each slot's pick from the draw's seed: `draw::picks`, so anyone can recompute the contract's. */
export function poolPicks(seedHex: string, p: PoolCommit): number[] {
  const seed = Buffer.from(seedHex, "hex");
  const out: number[] = [];
  p.plan.forEach((pool, k) => {
    const size = p.sizes[pool];
    const used = p.plan.slice(0, k).map((q, j) => (q === pool ? out[j] : -1)).filter((x) => x >= 0);
    for (let j = 0; ; j++) {
      const b = Buffer.alloc(seed.length + 8);
      seed.copy(b);
      b.writeUInt32BE(k, seed.length);
      b.writeUInt32BE(j, seed.length + 4);
      const cand = Number(sha(b).readBigUInt64BE(0) % BigInt(size));
      if (!used.includes(cand) || used.length >= size) { out.push(cand); break; }
    }
  });
  return out;
}
