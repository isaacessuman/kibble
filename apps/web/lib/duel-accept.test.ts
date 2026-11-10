import { describe, expect, it } from "vitest";
import { ACCEPT_GRACE_MS, confirmAccept, mergeStatus } from "./duel-accept";
import { decodeLock, decodeLocks, freeFood, mapKey, SPONSORED_KEY } from "./stakeable";

/* Duel #111, 10 Nov: Judge challenged Paa Kofi (#14) two seconds after its free adoption. Isaac accepted twice;
   both transactions succeeded, but the pets contract wouldn't lock the stake (all 0.2 NEAR of the bowl was
   sponsored food), so the arena logged "accept failed: stake not locked" and put the duel back to open. The
   duel page had set "accepting" and kept it for ever, since a status there never moved backwards. */

const T = 1_794_347_223_452; // the first accept, ms

describe("the duel page's status after an accept that didn't lock (duel #111)", () => {
  it("used to stay on accepting for ever while the chain said open; now goes back to open after the grace", () => {
    // every read of the live feed for a minute after the accept says "open"
    let s = "accepting";
    for (let at = T; at < T + 60_000; at += 1500) s = mergeStatus(s, "open", T, at);
    expect(s).toBe("open");
  });
  it("still ignores a stale open just after the accept, and any backwards read without an accept from here", () => {
    expect(mergeStatus("accepting", "open", T, T + ACCEPT_GRACE_MS - 1)).toBe("accepting");
    expect(mergeStatus("accepting", "open", null, T + 600_000)).toBe("accepting");
    expect(mergeStatus("accepted", "open", T, T + 600_000)).toBe("accepted");
    expect(mergeStatus("settled", "accepted", T, T + 600_000)).toBe("settled");
  });
  it("moves forward as before", () => {
    expect(mergeStatus("accepting", "accepted", T, T + 1)).toBe("accepted");
    expect(mergeStatus("open", "accepting", null, T)).toBe("accepting");
    expect(mergeStatus("accepted", "settled", null, T)).toBe("settled");
  });
});

describe("confirmAccept", () => {
  const sleep = async () => undefined;
  const reads = (xs: Array<string | null>) => { let i = 0; return async () => xs[Math.min(i++, xs.length - 1)]; };
  it("reports open when the chain puts the duel back (duel #111's reads)", async () => {
    expect(await confirmAccept(reads(["open", "open"]), { sleep })).toBe("open");
  });
  it("waits out accepting and a lagging node, then reports accepted", async () => {
    expect(await confirmAccept(reads(["open", "accepting", "accepting", "accepted"]), { sleep })).toBe("accepted");
    expect(await confirmAccept(reads([null, "settled"]), { sleep })).toBe("accepted");
  });
  it("says unknown rather than guessing when the chain never answers", async () => {
    expect(await confirmAccept(reads([null]), { sleep, tries: 4 })).toBe("unknown");
  });
});

describe("stakeable food (why #111's accepts couldn't lock)", () => {
  // pets.kibble.near storage on 10 Nov, key Sponsored/"14": 0.2 NEAR locked until 10 Dec
  const raw = Uint8Array.from(Buffer.from("000000ed95c28f055a2a0000000000009b81d465a102f018", "hex"));
  const now = 1_794_347_223_452_000_000n;
  it("decodes Paa Kofi's sponsored lock and finds nothing it can stake", () => {
    const lock = decodeLock(raw);
    expect(lock).toEqual([200_000_000_000_000_000_000_000n, 1_796_939_143_542_243_739n]);
    expect(freeFood(200_000_000_000_000_000_000_000n, [lock], now)).toBe(0n);
  });
  it("frees food once its lock has passed, and counts only the locked part", () => {
    const lock = decodeLock(raw);
    expect(freeFood(200_000_000_000_000_000_000_000n, [lock], lock[1])).toBe(200_000_000_000_000_000_000_000n);
    expect(freeFood(250_000_000_000_000_000_000_000n, [lock], now)).toBe(50_000_000_000_000_000_000_000n);
    expect(freeFood(1n, [[5n, now + 1n]], now)).toBe(0n);
  });
  it("builds the contract's storage key and reads a gift list", () => {
    expect(Buffer.from(mapKey(SPONSORED_KEY, "14")).toString("hex")).toBe("1d020000003134");
    const two = new Uint8Array(4 + 48);
    new DataView(two.buffer).setUint32(0, 2, true);
    two.set(raw, 4); two.set(raw, 28);
    expect(decodeLocks(two)).toHaveLength(2);
  });
});
