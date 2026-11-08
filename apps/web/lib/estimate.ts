/* The estimate round (arena rule 7, 7 Nov): when a moods duel's three rounds end level, each pet answers its
   own question with a number for its answer (content/estimates.json, the arena's fourth pool: straight-line
   distances), both drawn by the round's seed, and the smaller proportional error wins. One shared question
   doesn't do it: two pets of one brain gave the same number 72% of the time (content/estimates-probe.json).
   No judge: the contract reads each signed answer's number. These are its rules byte for byte
   (contracts/arena/src/signed.rs guess_of, closer_of, estimate_line; draw.rs estimate_picks), so the app shows
   what the chain decides; lib/estimate.test.ts holds the contract's test table. */
import { createHash } from "node:crypto";
import { duelPick, roundPick } from "./duel-pools";

/** The round an estimate is played in: after the three tied rounds. */
export const ESTIMATE_ROUND = 4;
/** The arena's estimate pool, after easy, medium and hard. */
export const ESTIMATE_POOL = 3;
/** A guess is read in thousandths, up to a quadrillion. */
const MAX_GUESS = 1_000_000_000_000_000_000n;
const SCALES: Record<string, bigint> = { thousand: 1_000n, million: 1_000_000n, billion: 1_000_000_000n };
const digit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const letter = (c: string | undefined) => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));

/** Every number in `text` in order, in thousandths (null for one over the cap). */
function numbersIn(text: string): Array<bigint | null> {
  const found: Array<bigint | null> = [];
  let i = 0;
  while (i < text.length) {
    if (!digit(text[i])) { i++; continue; }
    // digits glued to a word ("R2D2", "x12") are part of it, not a number: skip the whole run
    if (i > 0 && (letter(text[i - 1]) || text[i - 1] === "_")) { while (digit(text[i])) i++; continue; }
    let whole = 0n, over = false, j = i;
    for (;;) {
      while (digit(text[j])) { whole = whole * 10n + BigInt(text.charCodeAt(j) - 48); if (whole > MAX_GUESS) over = true; j++; }
      const group = text[j] === "," && digit(text[j + 1]) && digit(text[j + 2]) && digit(text[j + 3]) && !digit(text[j + 4]);
      if (group) j++; else break;
    }
    let milli = 0n;
    if (text[j] === "." && digit(text[j + 1])) {
      j++;
      let places = 0;
      while (digit(text[j])) { if (places < 3) { milli = milli * 10n + BigInt(text.charCodeAt(j) - 48); places++; } j++; }
      while (places < 3) { milli *= 10n; places++; }
    }
    // a word after it scales it ("1.2 million", "2 thousands"); a "k" glued to it too ("5k", "~3K")
    let g = j, glued = "";
    while (letter(text[g])) glued += text[g++].toLowerCase();
    let k = j;
    while (text[k] === " ") k++;
    let word = "";
    while (letter(text[k])) word += text[k++].toLowerCase();
    const v = (whole * 1000n + milli) * (SCALES[word.replace(/s+$/, "")] ?? (glued === "k" ? 1000n : 1n));
    found.push(over || v > MAX_GUESS ? null : v);
    i = Math.max(j, i + 1);
  }
  return found;
}

/** A pet's guess in thousandths: the first number after the last "Answer:" that has one, else (no "Answer:"
    at all) the last number in the reply (`signed::guess_of`). Null when there is none. */
export function guessOf(text: string): bigint | null {
  // ASCII lower-casing only, as the contract does, so positions stay the same
  const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  // from the last "answer:" back, the first with a number after it (8 Nov: a later "answer:" with none no
  // longer throws away the number before it); with no "answer:" at all, the last number in the reply
  let at = lower.lastIndexOf("answer:");
  if (at >= 0) {
    for (; at >= 0; at = at === 0 ? -1 : lower.lastIndexOf("answer:", at - 1)) {
      const found = numbersIn(text.slice(at + "answer:".length));
      if (found.length) return found[0];
    }
    return null;
  }
  const all = numbersIn(text);
  return all.length ? all[all.length - 1] : null;
}

/** A guess in plain words: "150", "1.5", "2,400,000" (`signed::guess_words`). */
export function guessWords(milli: bigint): string {
  const whole = (milli / 1000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = milli % 1000n;
  return frac > 0n ? `${whole}.${frac.toString().padStart(3, "0").replace(/0+$/, "")}` : whole;
}

/** The round's two questions (`draw::estimate_picks`): pet A's the seed's pick, pet B's from sha256(seed ‖ "b"),
    never A's while the pool has another. */
export function estimatePicks(seedHex: string, size: number): { a: number; b: number } {
  const a = duelPick(seedHex, size);
  const bSeed = createHash("sha256").update(Buffer.concat([Buffer.from(seedHex, "hex"), Buffer.from("b")])).digest("hex");
  return { a, b: roundPick(bSeed, size, [a]) };
}

/** A guess's error as a ratio (larger, smaller), or null for none, or a 0 (as far off as it gets). */
const ratio = (truth: bigint, guess: bigint | null): [bigint, bigint] | null => (guess === null || guess === 0n || truth === 0n ? null : guess > truth ? [guess, truth] : [truth, guess]);

/** Who the estimate goes to (`signed::closer_of`), each pet on its own question: the smaller proportional
    error; a guess against none; else a draw. */
export function closerOf(a: { truth: bigint; guess: bigint | null }, b: { truth: bigint; guess: bigint | null }): { winner: "a" | "b" | "draw"; by: "closer" | "only_guess" | "tie" } {
  const ra = ratio(a.truth, a.guess), rb = ratio(b.truth, b.guess);
  if (ra && rb) {
    const x = ra[0] * rb[1], y = rb[0] * ra[1];
    return x < y ? { winner: "a", by: "closer" } : y < x ? { winner: "b", by: "closer" } : { winner: "draw", by: "tie" };
  }
  if (ra) return { winner: "a", by: "only_guess" };
  if (rb) return { winner: "b", by: "only_guess" };
  return { winner: "draw", by: "tie" };
}

/** The estimate's line in the duel's reason (`signed::estimate_line`). */
export function estimateLine(winner: "a" | "b" | "draw", names: { a: string; b: string }, a: { truth: bigint; guess: bigint | null }, b: { truth: bigint; guess: bigint | null }): string {
  const said = (g: bigint | null) => (g === null ? "no number" : guessWords(g));
  const tail = winner === "draw" ? "just as close; a draw, stakes back." : `${names[winner]} was closer.`;
  return `Tied in all 3 rounds; own estimates: ${names.a} said ${said(a.guess)} (it is ${guessWords(a.truth)}), ${names.b} said ${said(b.guess)} (it is ${guessWords(b.truth)}); ${tail}`;
}
