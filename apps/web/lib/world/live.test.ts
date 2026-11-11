import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ getDoc: async () => null, putDoc: async () => undefined }));
import { HEAR_FAR, decodePose, decodeRaceMsg, encodePose, encodeRaceMsg, petFromMeta, volumeAt, wantVoice } from "./live";
import { adminClaims, playerClaims, signJwt } from "./live-token";
import { REPORTS_TO_BAN, addReport, isBanned } from "./live-server";

describe("positions between players", () => {
  it("round-trips a position", () => {
    const p = decodePose(encodePose({ x: -123.4, z: 88.2, heading: 2.5, moving: true }))!;
    expect(p).toEqual({ x: -123.4, z: 88.2, heading: 2.5, moving: true, air: null, kart: false });
  });
  it("drops anything malformed or off the map", () => {
    expect(decodePose(new Uint8Array(6))).toBe(null);
    expect(decodePose(new Uint8Array(8))).toBe(null);
    const spun = decodePose(encodePose({ x: 1, z: 2, heading: 40 + Math.PI / 2, moving: true }))!; // a pet that has turned round many times
    expect(spun).not.toBe(null); expect(Math.cos(spun.heading)).toBeCloseTo(Math.cos(40 + Math.PI / 2), 2); expect(Math.sin(spun.heading)).toBeCloseTo(Math.sin(40 + Math.PI / 2), 2);
    const up = decodePose(encodePose({ x: 10, z: -20, heading: 1, moving: true, air: 46.3 }))!;
    expect(up.air).toBeCloseTo(46.3, 1); expect(up.moving).toBe(true); expect(encodePose({ x: 0, z: 0, heading: 0, moving: false, air: 5 }).byteLength).toBe(9);
    const odd = encodePose({ x: 0, z: 0, heading: 0, moving: false }); odd[6] = 2; expect(decodePose(odd)).toBe(null); // says flying but has no height
    // a go-kart rides in the heading: the same 7 bytes, the same direction to a page that knows nothing of karts
    for (const h of [-3.1, -1.2, 0, 2.2, 3.1]) {
      const k = encodePose({ x: 5, z: 6, heading: h, moving: false, kart: true }), back = decodePose(k)!;
      expect(k.byteLength).toBe(7); expect(back.kart).toBe(true); expect(back.heading).toBeCloseTo(h, 2); expect(decodePose(encodePose({ x: 5, z: 6, heading: h, moving: false }))!.kart).toBe(false);
      const raw = new DataView(k.buffer).getInt16(4) / 1000; expect(Math.abs(raw)).toBeLessThan(20); expect(Math.cos(raw)).toBeCloseTo(Math.cos(h), 2); expect(Math.sin(raw)).toBeCloseTo(Math.sin(h), 2);
    }
    expect(decodePose(encodePose({ x: 1, z: 1, heading: 1, moving: true, air: 30, kart: true }))!.kart).toBe(false); // nobody drives a kart in the air
    expect(decodePose(encodePose({ x: 3000, z: 0, heading: 0, moving: false }))).toBe(null);
    const bad = encodePose({ x: 0, z: 0, heading: 0, moving: false }); bad[6] = 9;
    expect(decodePose(bad)).toBe(null);
  });
  it("reads a pet only from well-formed metadata", () => {
    expect(petFromMeta('{"id":"7","name":"Mo","species":"cat"}')?.name).toBe("Mo");
    expect(petFromMeta("not json")).toBe(null);
    expect(petFromMeta('{"id":7}')).toBe(null);
    expect(petFromMeta(undefined)).toBe(null);
  });
});

describe("asking to race another player's pet", () => {
  it("round-trips a question, an answer and a result in seven bytes with no text", () => {
    for (const m of [{ kind: "ask", nonce: 4_000_000_123, a: 0, b: 0 }, { kind: "yes", nonce: 7, a: 0, b: 0 }, { kind: "no", nonce: 0, a: 0, b: 0 }, { kind: "result", nonce: 99, a: 2, b: 6 }, { kind: "yes", nonce: 8, a: 1, b: 0 }, { kind: "call", nonce: 8, a: 0, b: 0 }, { kind: "ready", nonce: 8, a: 0, b: 0 }, { kind: "busy", nonce: 8, a: 0, b: 0 }] as const) { const u = encodeRaceMsg(m); expect(u.byteLength).toBe(7); expect(decodeRaceMsg(u)).toEqual(m); }
  });
  it("drops anything malformed", () => {
    expect(decodeRaceMsg(new Uint8Array(6))).toBeNull(); expect(decodeRaceMsg(new Uint8Array(8))).toBeNull(); expect(decodeRaceMsg(new Uint8Array(7))).toBeNull(); // kind 0
    expect(decodeRaceMsg(Uint8Array.of(9, 0, 0, 0, 1, 0, 0))).toBeNull();
    expect(decodeRaceMsg(encodeRaceMsg({ kind: "result", nonce: 1, a: 9, b: 8 }))).toBeNull(); expect(decodeRaceMsg(encodeRaceMsg({ kind: "result", nonce: 1, a: 1, b: 40 }))).toBeNull();
  });
});

describe("hearing someone", () => {
  it("fades with distance and is silent at the far edge", () => {
    expect(volumeAt(3)).toBe(1); expect(volumeAt(HEAR_FAR)).toBe(0); expect(volumeAt(200)).toBe(0);
    expect(volumeAt(20)).toBeLessThan(1); expect(volumeAt(20)).toBeGreaterThan(volumeAt(30));
  });
  it("doesn't flicker at the edge of range", () => {
    expect(wantVoice(47, false)).toBe(false); expect(wantVoice(47, true)).toBe(true); expect(wantVoice(60, true)).toBe(false);
  });
});

describe("a join token", () => {
  it("lets a player send a microphone and nothing else, for one room", () => {
    const c = playerClaims("key", "a.near", "Mo", "{}", 1000);
    expect(c.video.canPublishSources).toEqual(["microphone"]);
    expect(c.video.canUpdateOwnMetadata).toBe(false);
    expect(c.video).not.toHaveProperty("roomAdmin");
    expect(c.exp).toBeGreaterThan(c.nbf);
    expect(adminClaims("key", 1000).exp - 1000).toBeLessThanOrEqual(60);
  });
  it("is a correctly signed HS256 JWT", () => {
    const [h, b, s] = signJwt({ sub: "x" }, "secret").split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT" });
    expect(s).toBe(createHmac("sha256", "secret").update(`${h}.${b}`).digest("base64url"));
  });
});

describe("reports", () => {
  it("takes someone off voice only after three different people report them", () => {
    let r = addReport(null, "a", 1000); r = addReport(r, "a", 1001);
    expect(r.by).toEqual(["a"]);
    for (let i = 1; i < REPORTS_TO_BAN; i++) { expect(isBanned(r, 1002)).toBe(false); r = addReport(r, `p${i}`, 1002); }
    expect(isBanned(r, 1003)).toBe(true);
  });
  it("lets a ban run out and old reports lapse", () => {
    const r = { by: [], at: 0, bannedUntil: 5000 };
    expect(isBanned(r, 4000)).toBe(true); expect(isBanned(r, 6000)).toBe(false);
    expect(addReport({ by: ["a", "b"], at: 0 }, "c", 200_000_000).by).toEqual(["c"]);
  });
});
