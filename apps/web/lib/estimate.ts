/* The estimate round (arena rule 7, 7 Nov): when a moods duel's three rounds end level, both pets answer one
   question with a number for its answer (content/estimates.json, the arena's fourth pool) and the closer guess
   wins, like a pub quiz's tie-breaker. No judge: the contract reads each signed answer's number. These are its
   rules byte for byte (contracts/arena/src/signed.rs guess_of, closest, estimate_line), so the app shows what
   the chain decides; lib/estimate.test.ts holds the contract's test table. */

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
    if (!digit(text[i]) || (i > 0 && (letter(text[i - 1]) || text[i - 1] === "_"))) { i++; continue; }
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
    let k = j;
    while (text[k] === " ") k++;
    let word = "";
    while (letter(text[k])) word += text[k++].toLowerCase();
    const v = (whole * 1000n + milli) * (SCALES[word] ?? 1n);
    found.push(over || v > MAX_GUESS ? null : v);
    i = Math.max(j, i + 1);
  }
  return found;
}

/** A pet's guess in thousandths: the first number after its last "Answer:" line, else the last number in
    the reply (`signed::guess_of`). Null when there is none. */
export function guessOf(text: string): bigint | null {
  // ASCII lower-casing only, as the contract does, so positions stay the same
  const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const at = lower.lastIndexOf("answer:");
  if (at >= 0) return numbersIn(text.slice(at + "answer:".length))[0] ?? null;
  const all = numbersIn(text);
  return all.length ? all[all.length - 1] : null;
}

/** A guess in plain words: "150", "1.5", "2,400,000" (`signed::guess_words`). */
export function guessWords(milli: bigint): string {
  const whole = (milli / 1000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = milli % 1000n;
  return frac > 0n ? `${whole}.${frac.toString().padStart(3, "0").replace(/0+$/, "")}` : whole;
}

const dist = (x: bigint, y: bigint) => (x > y ? x - y : y - x);

/** Who the estimate goes to (`signed::closest`): the closer guess; a guess against none; else the round
    seed's tie bit. */
export function closest(truth: bigint, a: bigint | null, b: bigint | null, tieToB: boolean): { winner: "a" | "b"; by: "closer" | "only_guess" | "seed" } {
  const seed = tieToB ? "b" : "a";
  if (a !== null && b !== null) {
    const da = dist(a, truth), db = dist(b, truth);
    return da < db ? { winner: "a", by: "closer" } : db < da ? { winner: "b", by: "closer" } : { winner: seed, by: "seed" };
  }
  if (a !== null) return { winner: "a", by: "only_guess" };
  if (b !== null) return { winner: "b", by: "only_guess" };
  return { winner: seed, by: "seed" };
}

/** The estimate's line in the duel's reason (`signed::estimate_line`). */
export function estimateLine(winner: "a" | "b", by: "closer" | "only_guess" | "seed", names: { a: string; b: string }, guesses: { a: bigint | null; b: bigint | null }, truth: bigint): string {
  const said = (g: bigint | null) => (g === null ? "no number" : guessWords(g));
  const who = winner === "b" ? names.b : names.a;
  const tail = by === "seed" ? (guesses.a !== null ? `an exact tie, so the draw picked ${who}.` : `neither gave a number, so the draw picked ${who}.`) : `${who} wins.`;
  return `Tied in all 3 rounds; closest guess: ${names.a} said ${said(guesses.a)}, ${names.b} said ${said(guesses.b)}, the answer is ${guessWords(truth)}; ${tail}`;
}
