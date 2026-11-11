import { describe, expect, it } from "vitest";
import { createRace, stepRace, type Input, type Race } from "./race";
import { decodeGp, encodeGp, gpIn, gpOut, idHash, netIn, netOut, packKarts, unpackKarts, type GpMsg } from "./race-net";
import { LAP, besideTrack, placeOn, trackAt } from "./track";

const DT = 1 / 60;
/** A simple hand on the wheel: steer for a spot up the road, drift the tight bends, use whatever is picked up. */
const hands = (R: Race, slack = 1): Input => {
  const r = R.racers.find((q) => q.you)!, look = 6 + r.v * 0.45, a = besideTrack(r.d + look, 0), err = Math.atan2(Math.sin(r.h - Math.atan2(a.x - r.x, a.z - r.z)), Math.cos(r.h - Math.atan2(a.x - r.x, a.z - r.z))), bend = trackAt(r.d + 4).turn;
  return { steer: Math.max(-1, Math.min(1, err * 2.6)), gas: R.t > -0.5 && r.v < 22 * slack, brake: false, drift: Math.abs(bend) > 1 / 22 && Math.sign(bend) === Math.sign(err) && r.v > 12, use: !!r.item };
};

describe("what a live race says between machines", () => {
  it("round-trips a kart's state in twelve bytes", () => {
    const s = { x: 301.26, z: 187.4, h: -2.4131, v: 21.75, drift: -1, stage: 2, boost: true, spin: false, bubble: true, rescue: false, lap: 1, d: 222.37 }, u = packKarts([{ slot: 3, s }, { slot: 0, s: { ...s, drift: 1, stage: 0, boost: false, spin: true, bubble: false, rescue: true, lap: -1, v: -3 } }]);
    expect(u.byteLength).toBe(24); const back = unpackKarts(u)!;
    expect(back[0].slot).toBe(3); expect(back[0].s.x).toBeCloseTo(s.x, 1); expect(back[0].s.z).toBeCloseTo(s.z, 1); expect(back[0].s.h).toBeCloseTo(s.h, 3); expect(back[0].s.v).toBeCloseTo(s.v, 1); expect(back[0].s.d).toBeCloseTo(s.d, 1);
    expect(back[0].s).toMatchObject({ drift: -1, stage: 2, boost: true, spin: false, bubble: true, rescue: false, lap: 1 }); expect(back[1].s).toMatchObject({ drift: 1, stage: 0, boost: false, spin: true, bubble: false, rescue: true, lap: -1, v: -3 });
  });
  it("drops kart states that are malformed or off the map", () => {
    expect(unpackKarts(new Uint8Array(0))).toBeNull(); expect(unpackKarts(new Uint8Array(11))).toBeNull(); expect(unpackKarts(new Uint8Array(9 * 12))).toBeNull();
    const ok = { x: 300, z: 190, h: 0, v: 10, drift: 0, stage: 0, boost: false, spin: false, bubble: false, rescue: false, lap: 0, d: 10 };
    expect(unpackKarts(packKarts([{ slot: 9, s: ok }]))).toBeNull(); expect(unpackKarts(packKarts([{ slot: 1, s: { ...ok, x: 600 } }]))).toBeNull();
    const bad = packKarts([{ slot: 1, s: ok }]); bad[8] = 3; expect(unpackKarts(bad)).toBeNull(); // both drift bits
  });
  it("round-trips the grid, the road's litter, a finish, the result and a goodbye, and drops nonsense", () => {
    const all: GpMsg[] = [
      { k: "start", nonce: 4_000_000_001, laps: 3, level: 2, seed: 123456789, grid: [{ kind: "house", ref: 2 }, { kind: "player", ref: idHash("a.near") }, { kind: "proxy", ref: idHash("b.near") }, { kind: "house", ref: 0 }] },
      { k: "haz", nonce: 7, id: 3004, kind: "yarn", d: 222.56, off: -3.4, by: 3 }, { k: "hazgone", nonce: 7, id: 3004, who: 1, by: 3 }, { k: "fin", nonce: 7, slot: 1, time: 58.321 }, { k: "over", nonce: 7, times: [61.2, 58.321, null, 70] }, { k: "left", nonce: 7, slot: 2 },
    ];
    for (const m of all) { const back = decodeGp(encodeGp(m))!; expect(back.k).toBe(m.k); expect(JSON.stringify(back, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v))).toBe(JSON.stringify(m, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v))); }
    expect(decodeGp(new Uint8Array(3))).toBeNull(); expect(decodeGp(new Uint8Array(70))).toBeNull(); expect(decodeGp(Uint8Array.of(9, 0, 0, 0, 1, 0))).toBeNull();
    expect(decodeGp(encodeGp({ k: "start", nonce: 1, laps: 5 as 3, level: 0, seed: 1, grid: [{ kind: "house", ref: 0 }, { kind: "house", ref: 1 }] }))).toBeNull(); // five laps isn't a race here
    expect(decodeGp(encodeGp({ k: "haz", nonce: 1, id: 2001, kind: "puddle", d: 10, off: 0, by: 5 }))).toBeNull(); // a number that isn't its maker's
    expect(decodeGp(encodeGp({ k: "fin", nonce: 1, slot: 1, time: 2 }))).toBeNull(); // nobody is home in two seconds
    expect(idHash("a.near")).not.toBe(idHash("b.near"));
  });
});

describe("two players in one race, each on their own machine", () => {
  // the grid as both machines line it up: a house pet, the host, the guest, a house pet
  const make = (who: "host" | "guest") => createRace({
    entrants: [{ id: "race:0", name: "House A", remote: who === "guest" }, who === "host" ? { id: "me", name: "Host", you: true } : { id: "race:1", name: "Host", remote: true }, who === "guest" ? { id: "me", name: "Guest", you: true } : { id: "race:2", name: "Guest", remote: true }, { id: "race:3", name: "House B", remote: who === "guest" }],
    laps: 2, level: 1, assist: false, seed: 77, grid: true, guest: who === "guest",
  });
  const mayHost = (s: number) => s === 0 || s === 1 || s === 3, mayGuest = (s: number) => s === 2;
  /** Runs both machines side by side, everything said between them going through the wire format a tenth of a second late, one kart word in ten lost. */
  function play(o: { guestSlack?: number; guestLeavesAt?: number; frames?: number } = {}) {
    const H = make("host"), G = make("guest"), wire: Array<{ at: number; to: "H" | "G"; kart?: Uint8Array; gp?: Uint8Array }> = []; let gap = 0, n = 0, seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), late = 6, log = { seenOnGuest: 0, goneOnHost: 0, gapSum: 0, gapN: 0, guestDoneBeforeHost: false, guestLeft: false };
    for (let f = 0; f < (o.frames ?? 60 * 200) && !(H.state === "done" && G.state === "done"); f++) {
      const left = o.guestLeavesAt !== undefined && H.t > o.guestLeavesAt;
      stepRace(H, DT, hands(H)); if (!left) stepRace(G, DT, hands(G, o.guestSlack ?? 1));
      if (left && !log.guestLeft) { log.guestLeft = true; wire.push({ at: f + late, to: "H", gp: encodeGp({ k: "left", nonce: 5, slot: 2 }) }); }
      for (const [R, to] of [[H, "G"], [G, "H"]] as const) {
        if (to === "H" && left) continue;
        for (const e of R.events) { const m = gpOut(R, 5, e); if (m) wire.push({ at: f + late, to, gp: encodeGp(m) }); } R.events.length = 0;
        if (f % 5 === 0) { const u = netOut(R); if (u && rnd() > 0.1) wire.push({ at: f + late, to, kart: u }); }
      }
      for (let i = wire.length - 1; i >= 0; i--) {
        const w = wire[i]; if (w.at > f) continue; wire.splice(i, 1); const R = w.to === "H" ? H : G, may = w.to === "H" ? mayGuest : mayHost;
        if (w.kart) netIn(R, w.kart, may); if (w.gp) { const m = decodeGp(w.gp)!; expect(m).not.toBeNull(); gpIn(R, m, may, w.to === "G"); }
      }
      if (G.hazards.some((h) => Math.floor(h.id / 1000) !== 2)) log.seenOnGuest++;
      if (G.state === "done" && H.state !== "done") log.guestDoneBeforeHost = true;
      // how far the guest's picture of the host's kart is from where the host's machine has it
      if (H.state === "run" && !left && H.racers[1].time === null && f % 7 === 0) { gap = Math.hypot(G.racers[1].x - H.racers[1].x, G.racers[1].z - H.racers[1].z); log.gapSum += gap; log.gapN++; n = Math.max(n, gap); }
    }
    return { H, G, log, worst: n };
  }
  it("shows each the other's kart within a couple of metres of where it really is, a tenth of a second behind", () => {
    const { log, worst } = play({ frames: 60 * 30 });
    expect(log.gapN).toBeGreaterThan(100); expect(log.gapSum / log.gapN).toBeLessThan(2.2); expect(worst).toBeLessThan(9);
  }, 60_000);
  it("brings everyone home, ends when the host says so, and gives both machines the same result", () => {
    const { H, G, log } = play();
    expect(H.state).toBe("done"); expect(G.state).toBe("done"); expect(log.guestDoneBeforeHost).toBe(false);
    for (let s = 0; s < 4; s++) { expect(G.racers[s].time).not.toBeNull(); expect(G.racers[s].time!).toBeCloseTo(H.racers[s].time!, 2); expect(G.racers[s].place).toBe(H.racers[s].place); }
    // each machine drove only its own: the house pets were never moved by the guest's, and a kart is on the road it says it is
    expect(placeOn(G.racers[0].x, G.racers[0].z)).not.toBeNull(); expect(H.racers[2].remote).toBe(true); expect(G.racers[2].remote).toBe(false);
  }, 120_000);
  it("carries what one machine's karts leave on the road to the other", () => { const { log } = play(); expect(log.seenOnGuest).toBeGreaterThan(0); }, 120_000);
  it("doesn't wait for a player who goes away, and gives them no time", () => {
    const { H } = play({ guestLeavesAt: 6, frames: 60 * 160 });
    expect(H.state).toBe("done"); expect(H.racers[2].left).toBe(true); expect(H.racers[2].time).toBeNull(); expect(H.racers[1].time).not.toBeNull(); expect(H.racers[2].place).toBe(4);
  }, 120_000);
  it("lets nobody move a kart that isn't theirs, or end a race they didn't call", () => {
    const H = make("host"), G = make("guest"); for (let i = 0; i < 300; i++) { stepRace(H, DT, hands(H)); stepRace(G, DT, hands(G)); }
    const before = { x: H.racers[0].x, z: H.racers[0].z }, lie = packKarts([{ slot: 0, s: { x: 300, z: 190, h: 0, v: 0, drift: 0, stage: 0, boost: false, spin: false, bubble: false, rescue: false, lap: 2, d: 5 } }]);
    netIn(H, lie, mayGuest); stepRace(H, DT, hands(H)); expect(Math.hypot(H.racers[0].x - before.x, H.racers[0].z - before.z)).toBeLessThan(1); expect(H.racers[0].lap).toBeLessThan(2);
    gpIn(H, { k: "over", nonce: 5, times: [1, 1, 1, 1] }, mayGuest, false); expect(H.state).toBe("run");
    gpIn(G, { k: "over", nonce: 5, times: [20, 21, 22, 23] }, mayGuest, false); expect(G.state).toBe("run"); // not from the host
    gpIn(H, { k: "fin", nonce: 5, slot: 1, time: 30 }, mayGuest, false); expect(H.racers[1].time).toBeNull(); // the guest can't say the host is home
  });
  it("doesn't take a player's word that they are home when their kart isn't, nor a time their clock can't have", () => {
    const H = make("host"), G = make("guest"), link = () => { const u = netOut(G); if (u) netIn(H, u, mayGuest); };
    // in the countdown, and a few seconds in: the guest says it has finished in ten seconds
    gpIn(H, { k: "fin", nonce: 5, slot: 2, time: 10 }, mayGuest, false); expect(H.racers[2].time).toBeNull(); expect(H.first).toBeNull();
    for (let i = 0; i < 60 * 14; i++) { stepRace(H, DT, hands(H)); stepRace(G, DT, hands(G)); if (i % 5 === 0) link(); }
    gpIn(H, { k: "fin", nonce: 5, slot: 2, time: 10.001 }, mayGuest, false); expect(H.racers[2].time).toBeNull(); expect(H.first).toBeNull(); expect(H.state).toBe("run");
    // really home (as the host sees it too), but with a clock that stopped for ten seconds on the way: the host's own clock is used
    const g = G.racers[2], end = besideTrack(LAP - 2, 0); g.lap = 1; g.high = 1; g.x = end.x; g.z = end.z; g.h = end.h; g.i = placeOn(end.x, end.z)!.i; g.d = LAP - 2; g.v = 18;
    for (let i = 0; i < 30 && g.time === null; i++) { stepRace(G, DT, { steer: 0, gas: true, brake: false, drift: false, use: false }); stepRace(H, DT, hands(H)); link(); }
    expect(g.time).not.toBeNull(); gpIn(H, { k: "fin", nonce: 5, slot: 2, time: g.time! - 10 }, mayGuest, false);
    expect(H.racers[2].time).not.toBeNull(); expect(Math.abs(H.racers[2].time! - H.t)).toBeLessThan(0.01);
  });
  it("believes something left on the road only where its maker's kart is, and not too often; and something used up only by a kart that is there", () => {
    const H = make("host"), G = make("guest"), link = () => { const u = netOut(G); if (u) netIn(H, u, mayGuest); };
    for (let i = 0; i < 60 * 12; i++) { stepRace(H, DT, hands(H)); stepRace(G, DT, hands(G)); if (i % 5 === 0) link(); }
    const g = H.racers[2], host = H.racers[1], n0 = H.hazards.length, put = (id: number, d: number, off = g.off) => gpIn(H, { k: "haz", nonce: 5, id, kind: "puddle", d, off, by: 2 }, mayGuest, false);
    put(2002, (g.d + LAP / 2) % LAP); expect(H.hazards.filter((h) => h.id === 2002)).toHaveLength(0); // the far side of the island
    put(2005, (g.d + 40) % LAP, host.off); expect(H.hazards.length).toBe(n0); // forty metres up the road, where a rival might be
    put(2003, (g.d - 3 + LAP) % LAP); expect(H.hazards.filter((h) => h.id === 2003)).toHaveLength(1); // just behind itself: a real puddle
    put(2004, (g.d - 3 + LAP) % LAP); expect(H.hazards.filter((h) => h.id === 2004)).toHaveLength(0); // and another in the same breath: no
    for (let i = 0; i < 70; i++) { stepRace(H, DT, hands(H)); stepRace(G, DT, hands(G)); if (i % 5 === 0) link(); }
    put(2003, (g.d - 3 + LAP) % LAP); expect(H.hazards.filter((h) => h.id === 2003).length).toBeLessThanOrEqual(1); // a number already used
    // a house pet's puddle a long way from the guest can't be wished away by it
    const far = besideTrack((g.d + LAP / 2) % LAP, 0); H.hazards.push({ id: 7, kind: "puddle", x: far.x, z: far.z, d: (g.d + LAP / 2) % LAP, off: 0, life: 20, by: "race:0" });
    gpIn(H, { k: "hazgone", nonce: 5, id: 7, who: 2, by: 0 }, mayGuest, false); expect(H.hazards.some((h) => h.id === 7)).toBe(true);
    const near = besideTrack(g.d, g.off); H.hazards.push({ id: 8, kind: "puddle", x: near.x, z: near.z, d: g.d, off: g.off, life: 20, by: "race:0" });
    gpIn(H, { k: "hazgone", nonce: 5, id: 8, who: 2, by: 0 }, mayGuest, false); expect(H.hazards.some((h) => h.id === 8)).toBe(false);
  });
  it("makes the host's table the result on every machine, a late finisher's own row included, and shows a kart that is home still rolling", () => {
    const H = make("host"), G = make("guest"); for (let i = 0; i < 60 * 10; i++) { stepRace(H, DT, hands(H)); stepRace(G, DT, hands(G)); }
    G.racers[2].time = 60.5; gpIn(G, { k: "over", nonce: 5, times: [58, 59, 61.2, 62] }, mayHost, true);
    expect(G.state).toBe("done"); expect(G.racers[2].time).toBe(61.2); expect(G.racers.map((r) => r.place)).toEqual([1, 2, 3, 4]);
    const A = make("host"); for (let i = 0; i < 60 * 6; i++) stepRace(A, DT, hands(A)); A.racers[1].time = 40; expect(unpackKarts(netOut(A)!)!.some((k) => k.slot === 1)).toBe(true);
  });
});
