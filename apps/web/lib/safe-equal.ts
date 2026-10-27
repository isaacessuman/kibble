import { timingSafeEqual } from "node:crypto";

/** Constant-time comparison of two secrets, by their bytes: a string of the same length in characters
    but not in bytes (non-ASCII) is simply unequal, never a crash (audit 27 Oct). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
