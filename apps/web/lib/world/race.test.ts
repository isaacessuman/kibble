import { describe, expect, it } from "vitest";
import { BOX_ROWS, PADS, STAGES, TOP, WALLS, WALL_OFF, createRace, gridSpot, rollItem, stepRace, type Input, type Level, type Race, type RaceEvent } from "./race";
import { LAP, ROAD_HW, VERGE, besideTrack, placeOn, trackAt } from "./track";

const NONE: Input = { steer: 0, gas: false, brake: false, drift: false, use: false }, DT = 1 / 60;
const field = (n: number) => [...Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Pet ${i}` })), { id: "me", name: "Me", you: true }];
/** Runs a race with nobody at the player's wheel (or `hands` deciding), and gives back everything that happened. */
function run(o: { rivals: number; level: Level; laps?: number; seed?: number; hands?: (R: Race) => Input; until?: (R: Race) => boolean }) {
  const R = createRace({ entrants: field(o.rivals), laps: o.laps ?? 3, level: o.level, assist: false, seed: o.seed ?? 5 }), events: RaceEvent[] = [];
  for (let k = 0; k < 60 * 240 && R.state !== "done" && !o.until?.(R); k++) { stepRace(R, DT, o.hands ? o.hands(R) : NONE); events.push(...R.events); R.events.length = 0; }
  return { R, events };
}

describe("the Kibble Grand Prix", () => {
  it("lines the grid up on the road behind the line, the player in the middle of it", () => {
    for (let k = 0; k < 8; k++) { const g = gridSpot(k), p = placeOn(g.x, g.z)!; expect(Math.abs(p.off)).toBeLessThan(ROAD_HW - 1.5); expect(p.d).toBeGreaterThan(LAP - 30); }
    const R = createRace({ entrants: field(6), laps: 3, level: 1, assist: false, seed: 1 }); expect(R.racers.findIndex((r) => r.you)).toBe(3); expect(R.racers.every((r) => r.lap === -1)).toBe(true);
  });
  it("is finished cleanly by every house pet at every pace: no leaving the road, no being lifted back", () => {
    const mean: number[] = [];
    for (const level of [0, 1, 2] as const) {
      const times: number[] = [];
      for (const rivals of [1, 4, 7]) {
        const { R, events } = run({ rivals, level, seed: 11 + level * 7 + rivals });
        for (const r of R.racers.filter((q) => !q.you)) { expect(r.time, `level ${level}, ${rivals} rivals, ${r.id}`).not.toBeNull(); expect(r.time!).toBeLessThan(95); times.push(r.time!); }
        expect(events.filter((e) => e.k === "rescue")).toHaveLength(0);
      }
      mean.push(times.reduce((a, b) => a + b, 0) / times.length);
    }
    // a race is about a minute, and each pace is quicker than the one before
    expect(mean[0]).toBeGreaterThan(mean[1] + 2); expect(mean[1]).toBeGreaterThan(mean[2] + 2); expect(mean[2]).toBeGreaterThan(45); expect(mean[0]).toBeLessThan(85);
  }, 120_000);
  it("gives everyone a different place, the finishers in the order they came home", () => {
    const { R } = run({ rivals: 7, level: 1 }), order = [...R.racers].sort((a, b) => a.place - b.place);
    expect(order.map((r) => r.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (let i = 1; i < order.length; i++) expect(order[i].time!).toBeGreaterThanOrEqual(order[i - 1].time!);
  }, 60_000);
  it("ends even if the player never moves, half a minute after the winner", () => {
    const { R, events } = run({ rivals: 3, level: 2 }), me = R.racers.find((r) => r.you)!, first = Math.min(...R.racers.filter((r) => !r.you).map((r) => r.time!));
    expect(R.state).toBe("done"); expect(R.t).toBeLessThan(first + 31); expect(me.place).toBe(4); expect(me.time).not.toBeNull(); expect(events.at(-1)).toEqual({ k: "over" });
  }, 60_000);
  it("rewards a flying start and stalls a kart held on the gas from too early", () => {
    const gasFrom = (t: number) => { const R = createRace({ entrants: field(1), laps: 2, level: 0, assist: false, seed: 3 }), ev: RaceEvent[] = []; while (R.state === "count") { stepRace(R, DT, { ...NONE, gas: R.t >= t }); ev.push(...R.events); R.events.length = 0; } return { me: R.racers.find((r) => r.you)!, ev }; };
    const fly = gasFrom(-0.6), early = gasFrom(-3.5), late = gasFrom(-0.05);
    expect(fly.me.boost).toBeGreaterThan(0.8); expect(fly.ev).toContainEqual({ k: "start", who: "me", ok: true });
    expect(early.me.spin).toBeGreaterThan(0.2); expect(early.me.boost).toBe(0); expect(late.me.boost).toBe(0); expect(late.me.spin).toBe(0);
  });
  it("charges a drift in three stages and pays it out as a boost when the button is let go", () => {
    // on the hairpin, already at speed, steering into it with the drift held
    const R = createRace({ entrants: field(0), laps: 3, level: 1, assist: false, seed: 2 }); while (R.state === "count") stepRace(R, DT, NONE); R.events.length = 0;
    const me = R.racers[0]; let d = 0, sharp = 0; for (let k = 0; k < LAP; k += 2) { const t = Math.abs(trackAt(k).turn); if (t > sharp) { sharp = t; d = k; } }
    const sign = Math.sign(trackAt(d).turn), at = besideTrack(d - 14, 0); me.x = at.x; me.z = at.z; me.h = at.h; me.v = 17; me.i = placeOn(at.x, at.z)!.i; me.d = d - 14;
    const reached: number[] = [];
    for (let k = 0; k < 60 * 1.3; k++) { stepRace(R, DT, { ...NONE, gas: true, steer: sign, drift: true }); reached.push(me.stage); }
    expect(me.drift).toBe(sign); expect(Math.max(...reached)).toBeGreaterThanOrEqual(1); expect(reached.indexOf(1)).toBeGreaterThan(STAGES[0] * 60 - 4);
    const stage = me.stage; stepRace(R, DT, { ...NONE, gas: true, steer: sign });
    expect(me.drift).toBe(0); expect(me.boost).toBeGreaterThan(0.5); expect(R.events).toContainEqual({ k: "boost", who: "me", stage });
    // with steering help on, the last stage is out of reach
    const A = createRace({ entrants: field(0), laps: 3, level: 1, assist: true, seed: 2 }); while (A.state === "count") stepRace(A, DT, NONE);
    const a = A.racers[0]; a.drift = 1; a.v = 17; a.charge = STAGES[2] + 1; a.off = 0; stepRace(A, DT, { ...NONE, gas: true, steer: 1, drift: true }); expect(a.stage).toBeLessThanOrEqual(2);
  });
  it("keeps a kart that runs wide on a bend against the tyre wall, still moving", () => {
    const R = createRace({ entrants: field(0), laps: 3, level: 1, assist: false, seed: 2 }); while (R.state === "count") stepRace(R, DT, NONE);
    const me = R.racers[0], i = WALLS.findIndex((w, k) => (w === 1 || w === 2) && WALLS[(k + 20) % WALLS.length] === w), side = WALLS[i] === 1 ? 1 : -1, at = besideTrack(i * (LAP / WALLS.length), side * (ROAD_HW + 2));
    me.x = at.x; me.z = at.z; me.i = i; me.h = at.h + side * -0.9; me.v = 16; // pointed out at the wall
    let far = 0, scraped = false; for (let k = 0; k < 90; k++) { stepRace(R, DT, { ...NONE, gas: true }); far = Math.max(far, Math.abs(me.off)); scraped ||= me.scrape; }
    expect(scraped).toBe(true); expect(far).toBeLessThan(WALL_OFF); expect(me.v).toBeGreaterThan(5); expect(me.rescue).toBe(0);
  });
  it("counts no lap for a short cut across the infield: the kart is set back where it left the road", () => {
    const { R, events } = run({ rivals: 0, level: 0, hands: () => ({ ...NONE, gas: true }), until: (R) => R.t > 1 });
    const me = R.racers[0], before = me.total, lap = me.lap, far = besideTrack(LAP / 2, 0); me.x = far.x; me.z = far.z; // lifted to the far side of the island
    for (let k = 0; k < 120; k++) { stepRace(R, DT, NONE); events.push(...R.events); R.events.length = 0; }
    expect(events.some((e) => e.k === "rescue")).toBe(true); expect(Math.abs(me.total - before)).toBeLessThan(15); expect(me.lap).toBe(lap);
  });
  it("spins a kart that drives through a puddle, once, and lets a bubble take the hit instead", () => {
    const setUp = (bubble: boolean) => { const R = createRace({ entrants: field(1), laps: 3, level: 0, assist: false, seed: 9 }); while (R.state === "count") stepRace(R, DT, NONE); R.events.length = 0; const me = R.racers.find((r) => r.you)!; me.v = 12; me.bubble = bubble ? 5 : 0; R.hazards.push({ id: 1, kind: "puddle", x: me.x, z: me.z, d: me.d, off: me.off, life: 20, by: "p0" }); stepRace(R, DT, NONE); return { R, me }; };
    const wet = setUp(false); expect(wet.me.spin).toBeGreaterThan(0.5); expect(wet.R.events).toContainEqual({ k: "hit", who: "me", by: "p0", with: "puddle" }); expect(wet.R.hazards).toHaveLength(0);
    wet.R.hazards.push({ id: 1, kind: "puddle", x: wet.me.x, z: wet.me.z, d: wet.me.d, off: wet.me.off, life: 20, by: "p0" }); const spin = wet.me.spin; stepRace(wet.R, DT, NONE); expect(wet.me.spin).toBeLessThan(spin); expect(wet.R.events.filter((e) => e.k === "hit")).toHaveLength(1);
    const dry = setUp(true); expect(dry.me.spin).toBe(0); expect(dry.me.bubble).toBe(0); expect(dry.R.events).toContainEqual({ k: "pop", who: "me" });
  });
  it("hands the leader things to defend with and the back of the field speed", () => {
    const draw = (back: number) => { const got: Record<string, number> = {}; for (let i = 0; i < 1000; i++) { const it = rollItem(back, (i + 0.5) / 1000); got[it] = (got[it] ?? 0) + 1; } return got; };
    const lead = draw(0), last = draw(1), mid = draw(0.5);
    expect(lead.rocket ?? 0).toBe(0); expect((lead.puddle ?? 0) + (lead.bubble ?? 0)).toBeGreaterThan(650); expect(lead.zoomies ?? 0).toBeLessThan(120);
    expect(last.puddle ?? 0).toBe(0); expect((last.zoomies ?? 0) + (last.rocket ?? 0)).toBeGreaterThan(800); expect(mid.yarn).toBeGreaterThan(250);
  });
  it("says so when a kart is driven the wrong way, and counts no lap for rolling back over the line and forward again", () => {
    const R = createRace({ entrants: field(0), laps: 3, level: 0, assist: false, seed: 4 }); while (R.state === "count") stepRace(R, DT, NONE);
    const me = R.racers[0], at = besideTrack(120, 0); me.x = at.x; me.z = at.z; me.i = placeOn(at.x, at.z)!.i; me.d = 120; me.h = at.h + Math.PI; me.v = 10;
    for (let k = 0; k < 80; k++) stepRace(R, DT, { ...NONE, gas: true }); expect(me.wrong).toBeGreaterThan(1);
    // over the line the right way (lap 1 begins), back over it, and forward again: still lap 1, and no lap timed
    const line = (d: number, h = 0) => { const q = besideTrack(d, 0); me.x = q.x; me.z = q.z; me.h = q.h + h; me.v = 0; me.wrong = 0; stepRace(R, DT, NONE); };
    me.i = placeOn(besideTrack(LAP - 3, 0).x, besideTrack(LAP - 3, 0).z)!.i; me.d = LAP - 3; me.lap = -1; me.high = -1; R.events.length = 0;
    line(LAP - 2); line(2); expect(me.lap).toBe(0); line(LAP - 2); expect(me.lap).toBe(-1); line(2); expect(me.lap).toBe(0); line(LAP - 2); line(2); expect(me.lap).toBe(0);
    expect(R.events.filter((e) => e.k === "lap")).toHaveLength(0);
  });
  it("keeps a bigger boost when a smaller one is added, and lets a kart that is home roll on", () => {
    const R = createRace({ entrants: field(0), laps: 2, level: 0, assist: false, seed: 4 }); while (R.state === "count") stepRace(R, DT, NONE);
    const me = R.racers[0]; me.boost = 3; me.boostK = 1.42; me.drift = 1; me.stage = 1; me.charge = 1; me.v = 15; stepRace(R, DT, { ...NONE, gas: true, steer: 1 });
    expect(me.drift).toBe(0); expect(me.boostK).toBeCloseTo(1.42, 5); expect(me.boost).toBeGreaterThan(2.9);
    me.time = 30; me.v = 0; for (let k = 0; k < 240; k++) stepRace(R, DT, NONE); expect(me.v).toBeGreaterThan(TOP * 0.3);
  });
  it("puts its boxes and pads on the road", () => { for (const b of [...BOX_ROWS, ...PADS]) { expect(Math.abs(b.off)).toBeLessThan(ROAD_HW - 1); expect(b.d).toBeGreaterThan(30); expect(b.d).toBeLessThan(LAP - 20); } expect(TOP).toBeGreaterThan(15); expect(VERGE).toBeGreaterThan(2); });
});
